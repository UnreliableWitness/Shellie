import { blocksOf, type BotPage } from '../../shared/bots';
import { BOT_TAGS, customTags, KEEPER_TAGS } from '../../shared/botTags';
import type { BotTeamDid, BotTeamWeek } from '../../shared/botView';
import type { BotPr } from '../../shared/botTracker';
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
 *   the project's repositories (1), and the bots' build marks in at most `REPOS_READ` of them (each 1)
 *   the marked builds (1): their pipeline, number and date
 *   the work items the work item bots marked this week: one query and one read (2)
 *
 * That is at most 2 + 25 + 1 + 10 + 1 + 2 = 41 requests. A fix a colleague pushed to a pull request's branch is not
 * marked in Azure DevOps, and a fix kept on a computer never leaves it: only an opened fix pull request shows.
 */
export const TEAM_WEEK_MS = 7 * 24 * 60 * 60_000;
export const PRS_READ = 25;
export const REPOS_READ = 10;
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

const MARK = /^shellie\/bots\/([a-z][a-z0-9-]*)\/build-(\d+)$/;
/** The branch an opened fix is pushed to names its build (`fixBranch`). */
const FIX_BRANCH = /^bot\/ci-fix-(\d+)$/;

/** A pull request by its number, with its repository where numbers count per repository (GitHub). */
const prName = (p: BotPr): string =>
  p.keyRepo === null ? String(p.id) : `${p.keyRepo}#${p.id}`;

/** Of a repository's refs under the bots' folder, the build marks, newest build first, at most `BUILDS_READ`. */
export const newestMarks = (names: string[]): string[] =>
  names
    .flatMap((n) => {
      const x = MARK.exec(n);
      return x ? [{ n, build: Number(x[2]) }] : [];
    })
    .sort((a, b) => b.build - a.build)
    .slice(0, BUILDS_READ)
    .map((m) => m.n);

/** Runs `fn` over `list`, a few at a time: a burst of requests at Azure DevOps helps nobody. */
async function inTurns<T, R>(
  list: T[],
  fn: (x: T) => Promise<R>,
  at = 5,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += at)
    out.push(...(await Promise.all(list.slice(i, i + at).map(fn))));
  return out;
}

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
): Promise<BotTeamWeek> {
  const since = new Date(o.now - TEAM_WEEK_MS).toISOString();
  const did: BotTeamDid[] = [];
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
    for (const p of prs)
      if (FIX_BRANCH.test(p.source) && p.createdAt >= since)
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
    const marks = await inTurns(prs.slice(0, PRS_READ), async (p) => ({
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
          });
  });

  // Failed builds a bot took: its mark in the build's repository, with who made it.
  if (o.bots.some((b) => blocksOf(b).starts === 'failed-build'))
    await part('failed builds', async () => {
      const repos = (await t.repos.list(o.place)).slice(0, REPOS_READ);
      // Only the build marks, the newest of each repository: on GitHub each one named costs a read of its tag, and
      // the pull request lock's claims live under the same folder.
      const marks = (
        await inTurns(repos, (r) =>
          t.marks.refsWithCreator(o.place, r.id, 'shellie/bots/', newestMarks),
        )
      ).flat();
      // Build ids only grow: the newest marks first, so the week's are the ones kept when there are more than 100.
      const taken = marks
        .flatMap((m) => {
          const x = MARK.exec(m.name);
          return x ? [{ botId: x[1], build: Number(x[2]), by: m.creator }] : [];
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
        });
      }
      // An opened fix names its build in its branch: the bot is the one whose mark the build has.
      const markOf = new Map(taken.map((m) => [m.build, m.botId]));
      for (const f of did) {
        if (f.kind !== 'fix-opened') continue;
        const source = prs.find((p) => p.url === f.url)?.source ?? '';
        const build = FIX_BRANCH.exec(source)?.[1];
        f.botId = (build && markOf.get(Number(build))) || null;
      }
    });

  // Work items the work item bots marked as done this week.
  const itemBots = o.bots.filter((b) => {
    const s = blocksOf(b).starts;
    return s === 'new-work-item' || s === 'closed-work-item';
  });
  if (itemBots.length > 0)
    await part('work items', async () => {
      const doneOf = (b: BotPage) =>
        b.kind === 'triage'
          ? BOT_TAGS.done
          : b.kind === 'keeper'
            ? KEEPER_TAGS.done
            : customTags(b.id).done;
      const tags = new Map(
        itemBots.map((b) => [doneOf(b).toLowerCase(), b.id]),
      );
      const items = await t.marks.markedItems(o.place, [...tags.keys()], since);
      for (const i of items)
        for (const tag of i.tags) {
          const botId = tags.get(tag.toLowerCase());
          if (botId)
            did.push({
              at: i.changedDate,
              botId,
              kind: 'item-checked',
              what: `${i.repo ?? ''}#${i.id}: ${i.title}`,
              // Who changed the item last: not always the computer that marked it, so it is not said.
              by: null,
              url: o.itemUrl(i.id, i.repo ?? null),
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
