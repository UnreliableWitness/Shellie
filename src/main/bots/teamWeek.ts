import { blocksOf, type BotPage } from '../../shared/bots';
import { PR_GENRE } from '../../shared/botPr';
import { BOT_TAGS, customTags, KEEPER_TAGS } from '../../shared/botTags';
import type { BotTeamDid, BotTeamWeek } from '../../shared/botView';
import type { BotPr } from '../services/AdoClient';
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
 *   the statuses of at most `PRS_READ` of them (each 1): the reviewer's `checked` marks, and whose computer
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
  pulls: Pick<PullsPart, 'openPullRequests' | 'closedPullRequests'>;
  marks: Pick<MarksPart, 'prStatuses' | 'refsWithCreator' | 'markedItems'>;
  repos: Pick<ReposPart, 'repositories'>;
  builds: Pick<BuildsPart, 'buildsByIds'>;
};

/** "checked · Anna Peeters’s computer" gives "Anna Peeters". */
const personOf = (description: string): string | null => {
  const m = /·\s*(.+?)[’']s computer\s*$/.exec(description);
  return m ? m[1].trim() : null;
};

const MARK = /^shellie\/bots\/([a-z][a-z0-9-]*)\/build-(\d+)$/;
/** The branch an opened fix is pushed to names its build (`fixBranch`). */
const FIX_BRANCH = /^bot\/ci-fix-(\d+)$/;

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
    adoProject: string;
    bots: BotPage[];
    now: number;
    itemUrl: (id: number) => string | null;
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
      t.pulls.openPullRequests(o.adoProject),
      t.pulls.closedPullRequests(o.adoProject, since),
    ]);
    const seen = new Set<number>();
    prs = [...closed, ...open]
      .filter((p) => !seen.has(p.id) && (seen.add(p.id), true))
      .sort((a, b) =>
        (b.closedAt ?? b.createdAt).localeCompare(a.closedAt ?? a.createdAt),
      );
    for (const p of prs)
      if (FIX_BRANCH.test(p.source) && p.createdAt >= since)
        did.push({
          at: p.createdAt,
          botId: null,
          kind: 'fix-opened',
          what: `pull request ${p.id}: ${p.title}`,
          by: p.author || null,
          url: p.url,
        });
    const reviewed = o.bots.some((b) => blocksOf(b).starts === 'pull-request');
    if (!reviewed) return;
    const statuses = await inTurns(prs.slice(0, PRS_READ), async (p) => ({
      p,
      s: await t.marks.prStatuses(o.adoProject, p.repoId, p.id),
    }));
    for (const { p, s } of statuses)
      for (const x of s)
        if (
          x.genre === PR_GENRE &&
          x.description.startsWith('checked') &&
          x.createdAt >= since
        )
          did.push({
            at: x.createdAt,
            botId: x.name,
            kind: 'reviewed',
            what: `pull request ${p.id}${x.version !== null ? `, version ${x.version}` : ''}: ${p.title}`,
            by: personOf(x.description),
            url: p.url,
          });
  });

  // Failed builds a bot took: its mark in the build's repository, with who made it.
  if (o.bots.some((b) => blocksOf(b).starts === 'failed-build'))
    await part('failed builds', async () => {
      const repos = (await t.repos.repositories(o.adoProject)).slice(
        0,
        REPOS_READ,
      );
      const marks = (
        await inTurns(repos, (r) =>
          t.marks.refsWithCreator(o.adoProject, r.id, 'shellie/bots/'),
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
            o.adoProject,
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
      const items = await t.marks.markedItems(
        o.adoProject,
        [...tags.keys()],
        since,
      );
      for (const i of items)
        for (const tag of i.tags) {
          const botId = tags.get(tag.toLowerCase());
          if (botId)
            did.push({
              at: i.changedDate,
              botId,
              kind: 'item-checked',
              what: `#${i.id}: ${i.title}`,
              // Who changed the item last: not always the computer that marked it, so it is not said.
              by: null,
              url: o.itemUrl(i.id),
            });
        }
    });

  if (parts > 0 && failedParts === parts)
    throw new Error('Azure DevOps could not be asked what the bots did');
  return {
    // A mark of a bot no longer in the brain is still the team's: kept, under its id.
    did: did.sort((a, b) => b.at.localeCompare(a.at)),
    unread,
    readAt: new Date(o.now).toISOString(),
  };
}
