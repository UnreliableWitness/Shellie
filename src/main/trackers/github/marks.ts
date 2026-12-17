import {
  BOT_TAGS,
  hasTag,
  isClaimMark,
  KEEPER_TAGS,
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
import { notYet } from './notYet';

/** How many items a bot looks at in one go, as on Azure DevOps. */
const BOT_LOOK = 20;
/** How many marked items the week view reads, as on Azure DevOps. */
const MARKED_MAX = 50;
/** How long a claim waits before its read-back: well over a round trip to GitHub (`MarksPart.claimSettleMs`). */
export const CLAIM_SETTLE_MS = 3000;
/** Search pages the keeper reads in one look: GitHub allows 30 searches a minute, shared by every bot. */
const KEEPER_PAGES = 3;

const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/**
 * The marks part for GitHub. Item marks are labels named as the Azure DevOps tags; candidates and stale claims come
 * from GitHub search across the project's repositories, with the filters the Azure DevOps queries use. The pull
 * request lock and the ref marks come later.
 */
export function githubMarks(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
): MarksPart {
  const { owner } = scope;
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
     * labels are replaced whole at once, so the window between the test and the write is one read. Two computers
     * whose reads both land in it both get `ok`: the item lock waits `claimSettleMs` before its read-back, so by then
     * the later write has landed and only its computer finds its own claim mark.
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
      let now = await read();
      if (typeof now === 'string') return now;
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
      // A claim mark is made for one claim: once it is off the issue, it comes off the repository too.
      for (const name of now.has.filter(
        (l) => isClaimMark(l) && !hasTag(tags, l),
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

    prMarks: notYet<MarksPart['prMarks']>('Bots'),
    prClaim: notYet<MarksPart['prClaim']>('Bots'),
    prRelease: notYet<MarksPart['prRelease']>('Bots'),
    prMark: notYet<MarksPart['prMark']>('Bots'),
    prForgive: notYet<MarksPart['prForgive']>('Bots'),
    createRef: notYet<MarksPart['createRef']>('Bots'),
    deleteRef: notYet<MarksPart['deleteRef']>('Bots'),
    refsUnder: notYet<MarksPart['refsUnder']>('Bots'),
    refsWithCreator: notYet<MarksPart['refsWithCreator']>('Bots'),
  };
}
