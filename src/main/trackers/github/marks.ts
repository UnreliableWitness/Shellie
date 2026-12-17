import { BOT_TAGS, hasTag, KEEPER_TAGS } from '../../../shared/botTags';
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
     * Read, compare, replace: `moved` when the issue's `updated_at` is no longer `rev`. Two computers between the read
     * and the write both get `ok`; the label set is replaced whole, so the read-back after a claim finds one winner.
     */
    async updateItemTags(id, rev, tags, repo) {
      if (repo === null) return 'gone';
      const read = await readIssue(client, owner, repo, id);
      if (!read || read.repo.toLowerCase() !== repo.toLowerCase())
        return 'gone';
      if (Date.parse(read.issue.updated_at ?? '') !== rev) return 'moved';
      const has = (read.issue.labels ?? []).map((l) =>
        typeof l === 'string' ? l : (l.name ?? ''),
      );
      const path = repoPath(owner, read.repo);
      for (const name of tags.filter((t) => !hasTag(has, t))) {
        try {
          await client.rest('POST', `${path}/labels`, { name });
        } catch (e) {
          // 422 already_exists: someone made it, any casing.
          if (!(e instanceof TrackerError && e.kind === 'conflict')) throw e;
        }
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
      return 'ok';
    },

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
