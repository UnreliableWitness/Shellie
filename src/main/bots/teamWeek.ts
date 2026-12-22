import {
  BOT_MARKS_PREFIX,
  buildKey,
  buildOfFixBranch,
  parseBuildMark,
} from '../../shared/botFix';
import { prKey } from '../../shared/botPr';
import { blocksOf, type BotPage } from '../../shared/bots';
import {
  BOT_TAGS,
  customTags,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_TAGS,
  KEEPER_TAGS,
} from '../../shared/botTags';
import type { BotTeamDid, BotTeamWeek } from '../../shared/botView';
import { parseMergedMark } from '../../shared/botWiki';
import { jobKey, type BotPr } from '../../shared/botTracker';
import type { BotRun } from './BotStore';
import { mapLimit } from '../async';
import type {
  BuildsPart,
  MarksPart,
  PullsPart,
  ReposPart,
} from '../trackers/Tracker';

/**
 * What the bots did on every computer in the last week, read from Azure DevOps so every computer shows the same.
 * Only when a person opens the view, never on a timer, and kept for a few minutes. The requests are bounded:
 *
 *   open pull requests (1) and pull requests closed this week (1)
 *   the bots' marks on at most `PRS_READ` of them (each 1): the reviewer's `checked` marks, and whose computer
 *   the bots' marks on this week's merged pull requests, in at most `REPOS_READ` of their repositories (each 1)
 *   the project's repositories (1), and the bots' build marks in at most `REPOS_READ` of them (each 1)
 *   the marked builds (1): their pipeline, number and date
 *   the work items the work item bots marked this week: one query and one read (2)
 *
 * That is at most 2 + 25 + 10 + 1 + 10 + 1 + 2 = 51 requests; on GitHub, whose computer made a mark is one more for
 * each mark shown. A fix a colleague pushed to a pull request's branch is not
 * marked in Azure DevOps, and a fix kept on a computer never leaves it: only an opened fix pull request shows.
 */
export const TEAM_WEEK_MS = 7 * 24 * 60 * 60_000;
export const PRS_READ = 25;
export const REPOS_READ = 10;
/** The most merged pull requests whose marks are read, newest first. */
export const MERGED_READ = 50;
/** The most marked builds read, newest first. */
export const BUILDS_READ = 100;
/** How long a read is kept before the view reads again. */
export const TEAM_WEEK_KEEP_MS = 5 * 60_000;

type Reads = {
  pulls: Pick<PullsPart, 'open' | 'closed'>;
  marks: Pick<MarksPart, 'prMarks' | 'refsWithCreator' | 'markedItems'>;
  repos: Pick<ReposPart, 'list'>;
  builds: Pick<BuildsPart, 'buildsByIds'>;
};

/** One thing as it is read: with what it was about as a run keeps it; not there for an opened fix. */
type ReadDid = BotTeamDid & {
  target?: { itemId: number; repo: string | null; version?: number | null };
};
export type ReadWeek = Omit<BotTeamWeek, 'did'> & { did: ReadDid[] };

/** Whether one of this computer's runs did it. `runs`: every run it keeps, as a list on a screen has only the newest. */
export function isOwnDid(
  d: Pick<ReadDid, 'botId' | 'kind' | 'target'>,
  runs: readonly BotRun[],
): boolean {
  const target = d.target;
  if (!target) return false;
  // Its mark is there as soon as a run takes it, whatever comes of the run.
  const marked = d.kind === 'merged-read' || d.kind === 'build-read';
  const key = jobKey(target);
  return runs.some(
    (r) =>
      r.botId === d.botId &&
      (marked ? r.outcome !== 'tried' : r.outcome === 'posted') &&
      jobKey({ itemId: r.itemId, repo: r.repo ?? null }) === key &&
      (target.version == null || r.pr?.version === target.version),
  );
}

/** A pull request by its number, with its repository where numbers count per repository (GitHub). */
const prName = (p: BotPr): string =>
  p.keyRepo === null ? String(p.id) : `${p.keyRepo}#${p.id}`;

/** Of a repository's refs under the bots' folder, the build marks, newest build first, at most `BUILDS_READ`. */
export const newestMarks = (names: string[]): string[] =>
  names
    .flatMap((n) => {
      const x = parseBuildMark(n);
      return x ? [{ n, build: x.buildId }] : [];
    })
    .sort((a, b) => b.build - a.build)
    .slice(0, BUILDS_READ)
    .map((m) => m.n);

export async function readTeamWeek(
  t: Reads,
  o: {
    place: string;
    /** The tracker's name (`trackerName`), for what is said when nothing could be read. */
    trackerName: string;
    bots: BotPage[];
    now: number;
    /** An item's address; `repo` is the repository its number counts in (null on Azure DevOps). */
    itemUrl: (id: number, repo: string | null) => string | null;
  },
): Promise<ReadWeek> {
  const since = new Date(o.now - TEAM_WEEK_MS).toISOString();
  const did: ReadDid[] = [];
  const unread: string[] = [];
  let parts = 0;
  let failedParts = 0;
  const part = async (name: string, fn: () => Promise<void>) => {
    parts += 1;
    try {
      await fn();
    } catch {
      failedParts += 1;
      unread.push(name);
    }
  };

  // Pull requests: the reviewer's marks, and the fixes opened as pull requests.
  let prs: BotPr[] = [];
  /** The list itself was read, whatever became of the reviewer's marks. */
  let listed = false;
  await part('pull requests', async () => {
    const [open, closed] = await Promise.all([
      t.pulls.open(o.place),
      t.pulls.closed(o.place, since),
    ]);
    // A pull request is its number in its repository: `#3` of two GitHub repositories are two.
    const seen = new Set<string>();
    const keyOf = (p: BotPr) => `${p.repoId}#${p.id}`;
    prs = [...closed, ...open]
      .filter((p) => !seen.has(keyOf(p)) && (seen.add(keyOf(p)), true))
      .sort((a, b) =>
        (b.closedAt ?? b.createdAt).localeCompare(a.closedAt ?? a.createdAt),
      );
    listed = true;
    for (const p of prs)
      // The branch an opened fix is pushed to names its build.
      if (buildOfFixBranch(p.source) !== null && p.createdAt >= since)
        did.push({
          at: p.createdAt,
          botId: null,
          kind: 'fix-opened',
          what: `pull request ${prName(p)}: ${p.title}`,
          by: p.author || null,
          url: p.url,
        });
    const reviewed = o.bots.some((b) => blocksOf(b).starts === 'pull-request');
    if (!reviewed) return;
    const marks = await mapLimit(prs.slice(0, PRS_READ), 5, async (p) => ({
      p,
      m: await t.marks.prMarks(o.place, p.repoId, p.id, null),
    }));
    for (const { p, m } of marks)
      for (const x of m)
        if (x.state === 'checked' && x.at >= since)
          did.push({
            at: x.at,
            botId: x.botId,
            kind: 'reviewed',
            what: `pull request ${prName(p)}${x.version !== null ? `, version ${x.version}` : ''}: ${p.title}`,
            by: x.person,
            url: p.url,
            target: {
              itemId: prKey(p.id),
              repo: p.keyRepo,
              version: x.version,
            },
          });
  });

  // Merged pull requests a bot read: its mark in the pull request's repository, with who made it. As for a build, the
  // mark says no time, so it stands at the merge; a run that is still going, or failed, has its mark too.
  if (o.bots.some((b) => blocksOf(b).starts === 'merged-pull-request'))
    await part('merged pull requests', async () => {
      if (!listed) throw new Error('The pull requests were not read');
      const byRepo = new Map<string, Map<number, BotPr>>();
      for (const p of prs
        .filter((x) => x.merged && (x.closedAt ?? '') >= since)
        .slice(0, MERGED_READ)) {
        const mine = byRepo.get(p.repoId) ?? new Map<number, BotPr>();
        byRepo.set(p.repoId, mine.set(p.id, p));
      }
      await mapLimit(
        [...byRepo].slice(0, REPOS_READ),
        5,
        async ([repoId, mine]) => {
          const prOf = (name: string) => {
            const x = parseMergedMark(name);
            const p = x && mine.get(x.prId);
            return p ? { botId: x.botId, p } : null;
          };
          const marks = await t.marks.refsWithCreator(
            o.place,
            repoId,
            BOT_MARKS_PREFIX,
            (names) => names.filter((n) => prOf(n) !== null),
          );
          for (const m of marks) {
            const x = prOf(m.name);
            if (x)
              did.push({
                at: x.p.closedAt ?? x.p.createdAt,
                botId: x.botId,
                kind: 'merged-read',
                what: `pull request ${prName(x.p)}: ${x.p.title}`,
                by: m.creator,
                url: x.p.url,
                target: { itemId: prKey(x.p.id), repo: x.p.keyRepo },
              });
          }
        },
      );
    });

  // Failed builds a bot took: its mark in the build's repository, with who made it.
  if (o.bots.some((b) => blocksOf(b).starts === 'failed-build'))
    await part('failed builds', async () => {
      const repos = (await t.repos.list(o.place)).slice(0, REPOS_READ);
      // Only the build marks, the newest of each repository: on GitHub each one named costs a read of its tag, and
      // the pull request lock's claims live under the same folder.
      const marks = (
        await mapLimit(repos, 5, (r) =>
          t.marks.refsWithCreator(o.place, r.id, BOT_MARKS_PREFIX, newestMarks),
        )
      ).flat();
      // Build ids only grow: the newest marks first, so the week's are the ones kept when there are more than 100.
      const taken = marks
        .flatMap((m) => {
          const x = parseBuildMark(m.name);
          return x ? [{ botId: x.botId, build: x.buildId, by: m.creator }] : [];
        })
        .sort((a, b) => b.build - a.build)
        .slice(0, BUILDS_READ);
      if (taken.length === 0) return;
      const builds = new Map(
        (
          await t.builds.buildsByIds(
            o.place,
            taken.map((m) => m.build),
          )
        ).map((b) => [b.id, b]),
      );
      for (const m of taken) {
        const b = builds.get(m.build);
        if (!b || b.finishedAt < since) continue;
        did.push({
          at: b.finishedAt,
          botId: m.botId,
          kind: 'build-read',
          what: `${b.pipeline} ${b.number}`.trim(),
          by: m.by,
          url: b.url,
          target: { itemId: buildKey(m.build), repo: null },
        });
      }
      // An opened fix names its build in its branch: the bot is the one whose mark the build has.
      const markOf = new Map(taken.map((m) => [m.build, m.botId]));
      for (const f of did) {
        if (f.kind !== 'fix-opened') continue;
        const source = prs.find((p) => p.url === f.url)?.source ?? '';
        const build = buildOfFixBranch(source);
        f.botId = (build !== null && markOf.get(build)) || null;
      }
    });

  // Work items the work item bots marked this week.
  const itemBots = o.bots.filter((b) => {
    const s = blocksOf(b).starts;
    return (
      s === 'new-work-item' ||
      s === 'closed-work-item' ||
      s === 'triaged-work-item'
    );
  });
  if (itemBots.length > 0)
    await part('work items', async () => {
      const doneOf = (b: BotPage): string[] =>
        b.kind === 'triage'
          ? [BOT_TAGS.done]
          : b.kind === 'keeper'
            ? [KEEPER_TAGS.done]
            : b.kind === 'implementer'
              ? // Each is what one of its checks came to.
                [
                  IMPLEMENTER_TAGS.done,
                  IMPLEMENTER_MARKS.clear,
                  IMPLEMENTER_MARKS.asked,
                  IMPLEMENTER_TAGS.failed,
                ]
              : [customTags(b.id).done];
      const tags = new Map(
        itemBots.flatMap((b) =>
          doneOf(b).map((tag) => [tag.toLowerCase(), b.id] as const),
        ),
      );
      const items = await t.marks.markedItems(o.place, [...tags.keys()], since);
      for (const i of items) {
        // Once per bot: an item may carry two of the Implementer's.
        const marked = new Set(
          i.tags.flatMap((tag) => tags.get(tag.toLowerCase()) ?? []),
        );
        for (const botId of marked)
          did.push({
            at: i.changedDate,
            botId,
            kind: 'item-checked',
            what: `${i.repo ?? ''}#${i.id}: ${i.title}`,
            // Who changed the item last: not always the computer that marked it, so it is not said.
            by: null,
            url: o.itemUrl(i.id, i.repo ?? null),
            target: { itemId: i.id, repo: i.repo ?? null },
          });
      }
    });

  if (parts > 0 && failedParts === parts)
    throw new Error(`${o.trackerName} could not be asked what the bots did`);
  return {
    // A mark of a bot no longer in the brain is still the team's: kept, under its id.
    did: did.sort((a, b) => b.at.localeCompare(a.at)),
    unread,
    readAt: new Date(o.now).toISOString(),
  };
}
