import {
  BOT_TAGS,
  hasTag,
  isClaimMark,
  KEEPER_TAGS,
  KIND_CLAIMS,
} from '../../../shared/botTags';
import { jobKey, type BotItem } from '../../../shared/botTracker';
import type { MarksPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import {
  labelTerm,
  readIssue,
  searchBotItems,
  searchTime,
  type GitHubScope,
} from './items';
import { githubPrLock } from './prLock';
import {
  createTaggedRef,
  deleteRefAt,
  refsStartingWith,
  taggerOf,
} from './refs';

/** How many items a bot looks at in one go, as on Azure DevOps. */
const BOT_LOOK = 20;
/** How many marked items the week view reads, as on Azure DevOps. */
const MARKED_MAX = 50;
/** How many items with given labels one look gives, as on Azure DevOps. */
const TAGGED_MAX = 100;
/** How long a claim waits before its read-back: well over a round trip to GitHub (`MarksPart.claimSettleMs`). */
export const CLAIM_SETTLE_MS = 3000;
/** Search pages the keeper reads in one look: GitHub allows 30 searches a minute, shared by every bot. */
const KEEPER_PAGES = 3;

const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/**
 * The marks part for GitHub. Item marks are labels named as the Azure DevOps tags; candidates and stale claims come
 * from GitHub search across the project's repositories, with the filters the Azure DevOps queries use. The pull
 * request lock is refs and commit statuses (`prLock.ts`). Ref marks (failed builds, merged pull requests) are refs at
 * a tag object on the commit, whose tagger is who made the mark (`refs.ts`). `who` is the signed-in login.
 */
export function githubMarks(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
  who: () => Promise<string> = async () =>
    (await client.rest<{ login: string }>('GET', '/user')).login,
): MarksPart {
  const { owner } = scope;
  const full = (name: string) =>
    name.startsWith('refs/') ? name : `refs/${name}`;
  const untouched = (t: { done: string; claim: string; failed: string }) =>
    [t.done, t.claim, t.failed].map((x) => `-label:${labelTerm(x)}`);
  const noTags =
    (t: { done: string; claim: string; failed: string }) => (i: BotItem) =>
      !hasTag(i.tags, t.done) &&
      !hasTag(i.tags, t.claim) &&
      !hasTag(i.tags, t.failed);
  const notSkipped = (skip: string[] | undefined) => {
    const left = new Set(skip ?? []);
    return (i: BotItem) => !left.has(jobKey({ repo: i.repo, itemId: i.id }));
  };
  const both =
    (a: (i: BotItem) => boolean, b: (i: BotItem) => boolean) => (i: BotItem) =>
      a(i) && b(i);
  const staleBy = (claim: string, olderThanIso: string) => {
    // The time was checked as the query was made.
    const mark = Date.parse(olderThanIso);
    return (i: BotItem) =>
      hasTag(i.tags, claim) && Date.parse(i.changedDate) < mark;
  };

  return {
    /**
     * Labels the tags need are made first; then the issue is read and, while its `updated_at` is still `rev`, its
     * labels are replaced whole at once, so the window between the test and the write is one read. A claim is not
     * written beside another computer's live claim already on the issue. Two computers whose reads both land in the
     * window both get `ok`, and GitHub was seen to merge their two label sets (both marks on the issue, 9 rounds in
     * 10 on the test repo): the item lock waits `claimSettleMs` before its read-back, and there the smallest mark
     * wins (`claimIs`); the other computer takes its own mark off.
     */
    async updateItemTags(id, rev, tags, repo) {
      if (repo === null) return 'gone';
      const read = async (): Promise<
        'gone' | 'moved' | { repo: string; has: string[] }
      > => {
        const r = await readIssue(client, owner, repo, id);
        if (!r || r.repo.toLowerCase() !== repo.toLowerCase()) return 'gone';
        if (Date.parse(r.issue.updated_at ?? '') !== rev) return 'moved';
        return {
          repo: r.repo,
          has: (r.issue.labels ?? []).map((l) =>
            typeof l === 'string' ? l : (l.name ?? ''),
          ),
        };
      };
      // A claim this write puts on: a mark in `tags` with its claim tag beside it, not on the issue yet.
      const adding = tags.flatMap((l) => {
        const m = /^(.+)-[0-9a-f]{6}$/i.exec(l.trim());
        return m && hasTag(tags, m[1]) ? [{ claim: m[1], mark: l }] : [];
      });
      // Another computer's live claim (its claim tag and its mark) is on the issue already: ours does not go beside
      // it. Same revision or not, GitHub may show the issue as it was before that write.
      const rival = (has: string[]) =>
        adding.some(
          (a) =>
            !hasTag(has, a.mark) &&
            hasTag(has, a.claim) &&
            has.some((l) => isClaimMark(l, [a.claim]) && !hasTag(tags, l)),
        );
      let now = await read();
      if (typeof now === 'string') return now;
      if (rival(now.has)) return 'moved';
      const path = repoPath(owner, now.repo);
      const has = now.has;
      const missing = tags.filter((t) => !hasTag(has, t));
      for (const name of missing) {
        try {
          await client.rest('POST', `${path}/labels`, { name });
        } catch (e) {
          // 422 already_exists: someone made it, any casing.
          if (!(e instanceof TrackerError && e.kind === 'conflict')) throw e;
        }
      }
      // Making labels took round trips: test the revision again right before the write.
      if (missing.length > 0) {
        now = await read();
        if (typeof now === 'string') return now;
        if (rival(now.has)) return 'moved';
      }
      try {
        await client.rest('PUT', `${path}/issues/${id}/labels`, {
          labels: tags,
        });
      } catch (e) {
        if (
          e instanceof TrackerError &&
          (e.kind === 'not-found' || e.status === 410)
        )
          return 'gone';
        throw e;
      }
      // A claim mark is made for one claim: once it is off the issue, it comes off the repository too. A custom
      // bot's claim tag (`<id>-checking`) is known by being on the issue with its mark, before or after the write:
      // a claim puts both on and its end takes both off. A label of a person's that looks alike stays.
      const claims = [
        ...KIND_CLAIMS,
        ...[...now.has, ...tags].filter((l) => /-checking$/i.test(l.trim())),
      ];
      for (const name of now.has.filter(
        (l) => isClaimMark(l, claims) && !hasTag(tags, l),
      )) {
        try {
          await client.rest(
            'DELETE',
            `${path}/labels/${encodeURIComponent(name)}`,
          );
        } catch {
          /* left behind; it is on no issue */
        }
      }
      return 'ok';
    },

    claimSettleMs: CLAIM_SETTLE_MS,

    async botCandidates(_place, sinceIso, skip, tags = BOT_TAGS) {
      return searchBotItems(client, scope, {
        terms: [
          'is:open',
          `created:>=${searchTime(sinceIso)}`,
          ...untouched(tags),
        ],
        sort: 'created',
        order: 'asc',
        // The search and the labels are two moments; a label may have landed in between.
        keep: both(noTags(tags), notSkipped(skip)),
        want: BOT_LOOK,
      });
    },

    async staleBotClaims(_place, sinceIso, olderThanIso, tags = BOT_TAGS) {
      return searchBotItems(client, scope, {
        terms: [
          'is:open',
          `created:>=${searchTime(sinceIso)}`,
          `label:${labelTerm(tags.claim)}`,
          `updated:<${searchTime(olderThanIso)}`,
        ],
        sort: 'updated',
        order: 'asc',
        keep: staleBy(tags.claim, olderThanIso),
        want: BOT_LOOK,
      });
    },

    // Closed as completed: one closed as not planned or a duplicate was not done, as Removed is not on Azure DevOps.
    // Search cannot sort by closing time, so every match is read and the oldest closed come first.
    async keeperCandidates(_place, sinceIso, skip, tags = KEEPER_TAGS) {
      return searchBotItems(client, scope, {
        terms: [
          'is:closed',
          'reason:completed',
          `closed:>=${searchTime(sinceIso)}`,
          ...untouched(tags),
        ],
        sort: 'created',
        order: 'asc',
        by: (i) => i.closedDate ?? '',
        keep: both(
          (i) => i.closedDate !== null,
          both(noTags(tags), notSkipped(skip)),
        ),
        want: Number.POSITIVE_INFINITY,
        pages: KEEPER_PAGES,
      }).then((all) => all.slice(0, BOT_LOOK));
    },

    async staleKeeperClaims(
      _place,
      sinceIso,
      olderThanIso,
      tags = KEEPER_TAGS,
    ) {
      return searchBotItems(client, scope, {
        terms: [
          'is:closed',
          `closed:>=${searchTime(sinceIso)}`,
          `label:${labelTerm(tags.claim)}`,
          `updated:<${searchTime(olderThanIso)}`,
        ],
        sort: 'updated',
        order: 'asc',
        keep: staleBy(tags.claim, olderThanIso),
        want: BOT_LOOK,
      });
    },

    async markedItems(_place, tags, since) {
      if (tags.length === 0) return [];
      return searchBotItems(client, scope, {
        // Labels after one `label:`, comma separated, match any of them.
        terms: [
          `updated:>=${searchTime(since)}`,
          `label:${tags.map(labelTerm).join(',')}`,
        ],
        sort: 'updated',
        order: 'desc',
        want: MARKED_MAX,
      });
    },

    async taggedItems(_place, o, skip) {
      return searchBotItems(client, scope, {
        terms: [
          'is:open',
          `created:>=${searchTime(o.createdSince)}`,
          // One `label:` each, so that all of them must be there: a comma between them would take any.
          ...o.all.map((t) => `label:${labelTerm(t)}`),
          ...o.none.map((t) => `-label:${labelTerm(t)}`),
        ],
        sort: 'created',
        order: 'asc',
        // The search and the labels are two moments; a label may have landed or gone in between.
        keep: both(
          (i) =>
            o.all.every((t) => hasTag(i.tags, t)) &&
            !o.none.some((t) => hasTag(i.tags, t)),
          notSkipped(skip),
        ),
        want: TAGGED_MAX,
      });
    },

    ...githubPrLock(client, owner),

    /** Of several computers at once, one makes it: GitHub's ref create is atomic. */
    async createRef(_place, repositoryId, name, commit) {
      const made = await createTaggedRef(client, owner, repositoryId, {
        ref: full(name),
        commit,
        who: await who(),
        message: 'A Shellie bot’s mark.',
      });
      return made !== null;
    },

    /**
     * While the ref still marks `commit` (its tag's commit, or the commit itself for a ref made without a tag), and
     * still at the tag that was read: a mark made again since is left alone.
     */
    async deleteRef(_place, repositoryId, name, commit) {
      const ref = full(name);
      const [now] = (
        await refsStartingWith(client, owner, repositoryId, ref)
      ).filter((r) => r.ref === ref);
      if (!now) return false;
      let marks = now.sha;
      if (now.type === 'tag') {
        const tag = await client
          .rest<{ object?: { sha?: string } }>(
            'GET',
            `${repoPath(owner, repositoryId)}/git/tags/${encodeURIComponent(now.sha)}`,
          )
          .catch((e: unknown) => {
            if (e instanceof TrackerError && e.kind === 'not-found')
              return null;
            throw e;
          });
        marks = tag?.object?.sha ?? '';
      }
      if (marks !== commit) return false;
      return deleteRefAt(client, owner, repositoryId, ref, now.sha);
    },

    async refsUnder(_place, repositoryId, prefix) {
      return (await refsStartingWith(client, owner, repositoryId, prefix)).map(
        (r) => r.ref.replace(/^refs\//, ''),
      );
    },

    /** Who made each is its tag's tagger; a ref at a bare commit names nobody. */
    async refsWithCreator(_place, repositoryId, prefix, pick) {
      const all = await refsStartingWith(client, owner, repositoryId, prefix);
      const name = (r: { ref: string }) => r.ref.replace(/^refs\//, '');
      // Each tagger is a read of its own: only the refs `pick` keeps are read.
      const kept = pick ? new Set(pick(all.map(name))) : null;
      const refs = kept ? all.filter((r) => kept.has(name(r))) : all;
      const out: { name: string; creator: string | null }[] = [];
      for (const r of refs)
        out.push({
          name: r.ref.replace(/^refs\//, ''),
          creator:
            r.type === 'tag'
              ? ((await taggerOf(client, owner, repositoryId, r.sha))?.name ??
                null)
              : null,
        });
      return out;
    },
  };
}
