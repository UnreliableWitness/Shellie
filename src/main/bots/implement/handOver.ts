import { holdsLane, isOpenBuild, type Build } from '../../../shared/botBuild';
import {
  CHECK_MARKS,
  hasTag,
  IMPLEMENTER_MARKS,
  withoutWorking,
  WORKING_OPS,
} from '../../../shared/botTags';
import { jobKey, type BotItem } from '../../../shared/botTracker';
import { botAgentOf, type BotPage } from '../../../shared/bots';
import type { MarksPart } from '../../trackers/Tracker';
import type { BotRun, BotStore } from '../BotStore';
import type { BotJob, BotResult } from '../run/driver';
import { writeTags } from '../run/itemLock';
import type { BuildStore } from './BuildStore';
import type { ImplementDeps } from './clear';
import {
  dropMark,
  giveBack,
  letGo,
  markOf,
  opened,
  stuck,
  take,
  takenOver,
  type ItemDeps,
} from './item';
import { isAsChecked, lookBlocked, readTarget } from './look';

/**
 * From a check that came to clear to a build:
 *
 *   save    the build, running, at its first step: from here on it holds the lane
 *   take    the item, in one write that also takes this computer's claim off
 *   begin   the lane is told; it must not begin with a build it only sees in the store
 *
 * A build whose item could not be taken is removed again. What a crash leaves between the two is put right at the
 * next start (`putRight`).
 */
export type Builder = {
  /** Whether a build could start on this computer now: the lane, the limits, the day's one practice build. */
  free: (o: {
    project: string;
    bot: BotPage;
    /** Left out by the look, which knows none. */
    model?: string;
    practising: boolean;
  }) => boolean;
  builds: Pick<BuildStore, 'save' | 'remove' | 'all' | 'unreadable'>;
  /** The build is saved and its item is taken. */
  begin: (build: Build) => void;
  /** The task made for the build (`taskOfBuild`), and whom its start assigned to the item. */
  taskOf: (buildId: string) => { assigned: string | null } | null;
};

/** The build of an item that `run` found clear. */
export function buildOf(
  d: Pick<ImplementDeps, 'newId' | 'now' | 'workItemUrl'>,
  item: BotItem,
  o: {
    run: Pick<BotRun, 'id' | 'implement'>;
    job: Pick<BotJob, 'project' | 'bot' | 'model'>;
    practising?: boolean;
  },
): Build {
  const { run, job } = o;
  const said = run.implement;
  if (said?.result !== 'clear') throw new Error('This item is not clear.');
  return {
    id: d.newId(),
    project: job.project,
    bot: job.bot.id,
    runId: run.id,
    item: {
      repo: item.repo,
      itemId: item.id,
      type: item.type,
      title: item.title,
      url: d.workItemUrl(item.id, item.repo),
    },
    agent: botAgentOf(job.model),
    model: job.model,
    practising: o.practising === true,
    taskId: null,
    step: 'task',
    state: 'running',
    waitsFor: null,
    reason: null,
    assignedTo: said.given?.assignedTo ?? null,
    marks: CHECK_MARKS.filter((tag) => hasTag(item.tags, tag)),
    setUp: false,
    started: false,
    fullLimits: 0,
    failures: null,
    criteria: said.criteria,
    repositories: said.repositories,
    approach: said.approach,
    baseline: [],
    before: [],
    rounds: [],
    roundsBefore: 0,
    replies: [],
    stuck: null,
    pulls: [],
    startedAt: new Date(d.now()).toISOString(),
    endedAt: null,
  };
}

/**
 * Saves the build and takes its item, if `may` agrees with the item right before the write. `waits`: another build
 * got the lane first, so the item stays clear. `lost`: the item is not this computer's to take, and is left alone.
 */
export async function handOver(
  d: Pick<ImplementDeps, 'tracker'> & { builder: Builder },
  place: string,
  build: Build,
  may: (item: BotItem) => boolean,
): Promise<{ build: Build } | { waits: string } | { lost: string }> {
  const { builds, begin } = d.builder;
  const { itemId, repo } = build.item;
  const at = { place, itemId, repo };
  let kept: Build;
  try {
    kept = await builds.save(build);
  } catch (e) {
    return { waits: e instanceof Error ? e.message : String(e) };
  }
  if (!build.practising) {
    const token = markOf(build.runId);
    try {
      const took = await take(d, at, token, may);
      if (!took.ok) {
        await builds.remove(build.id);
        return { lost: took.reason };
      }
    } catch (e) {
      // It may have landed all the same.
      await dropMark(d, at, token, build.marks);
      await builds.remove(build.id);
      throw e;
    }
  }
  begin(kept);
  return { build: kept };
}

/** The last check of the item on this computer; one with a draft of the bot is none. */
export const lastCheck = (
  store: Pick<BotStore, 'runs'>,
  project: string,
  key: string,
): BotRun | null =>
  store
    .runs(project)
    .find((r) => r.implement && !r.draft && jobKey(r) === key) ?? null;

/** That check, when the item came to clear by it. */
export const clearedHere = (
  store: Pick<BotStore, 'runs'>,
  project: string,
  key: string,
): BotRun | null => {
  const run = lastCheck(store, project, key);
  return run?.implement?.result === 'clear' ? run : null;
};

const NO_BUILD = 'A build cannot start on this computer now.';

/**
 * Builds an item from a check made here before, without another one: found by the look, a practising check that just
 * ended, or a run a person hands over, whatever the item's size or tags. Not when somebody works on it, or when it
 * changed since the check: then it has to be checked again.
 */
export async function buildCleared(
  d: ImplementDeps,
  o: { job: BotJob; runId: string; practising: boolean },
): Promise<BotResult> {
  const { job, practising } = o;
  const { builder } = d;
  const no = (reason: string): BotResult => ({
    outcome: 'lost-claim',
    reason,
    runId: null,
  });
  if (!builder?.free({ ...job, practising })) return no(NO_BUILD);
  const run = d.store.run(job.project, o.runId);
  if (
    run?.implement?.result !== 'clear' ||
    run.draft ||
    jobKey(run) !== jobKey(job)
  )
    return no('This item was not found clear here.');
  const blocked = await lookBlocked(d, job);
  if (blocked) return no(blocked);
  const target = await readTarget(d, {
    ...job,
    asked: run.implement.picked === true,
    // A person's own try looks past every mark of an earlier check, and so does what follows from it.
    past: run.try ? CHECK_MARKS : [IMPLEMENTER_MARKS.clear],
  });
  if (!target)
    return no('The item is gone or closed, or somebody is working on it.');
  const { item } = target;
  if (!(await isAsChecked(d, job.place, item, run)))
    return no('The item changed since it was checked.');
  const build = buildOf(d, item, { run, job, practising });
  const to = await handOver(
    { ...d, builder },
    job.place,
    build,
    (now) => now.rev === item.rev,
  );
  if ('waits' in to) return no(to.waits);
  if ('lost' in to) return no(to.lost);
  return { outcome: 'posted', noAgent: true, runId: null };
}

/** What a run that Shellie closed during its last moments came to, when there is a build of it (`releaseOwnClaims`). */
export const builtFrom =
  (builds: Pick<BuildStore, 'all'>) =>
  (project: string, run: BotRun): Partial<BotRun> | null => {
    const b = builds.all(project).find((x) => x.runId === run.id);
    return b
      ? {
          implement: {
            result: 'clear',
            criteria: b.criteria,
            repositories: b.repositories,
            approach: b.approach,
            questions: [],
            round: 0,
            asked: false,
          },
        }
      : null;
  };

const EVER = '1970-01-01T00:00:00Z';
const DAY_MS = 24 * 3_600_000;

/**
 * At a start, before the lane goes on and before `releaseOwnClaims`: makes the builds of this computer and the tags on
 * their items agree again, after a crash between any two writes.
 *
 *   going, without its tag     nothing made yet: the build is removed, and the item is looked at afresh. Else somebody
 *                              let go of the item: the build ends as `let-go`, and is given back to the caller
 *   ended, with its tag        what its end does to the item is finished
 *   its tag, without a build   the tag comes off
 *
 * Another computer's mark is never touched. It throws when the tracker cannot be asked; calling it again is fine.
 */
export async function putRight(
  d: Omit<ItemDeps, 'tracker'> & {
    tracker: ItemDeps['tracker'] & {
      marks: Pick<MarksPart, 'taggedItems'>;
    };
    store: Pick<BotStore, 'runs'>;
    now: () => number;
    builder: Pick<Builder, 'builds' | 'taskOf'>;
  },
  project: string,
): Promise<Build[]> {
  const { builds, taskOf } = d.builder;
  const mine = builds.all(project).filter((b) => !b.practising);
  const holds = (b: Build, tags: string[]) =>
    WORKING_OPS.claimIs(tags, markOf(b.runId));
  const read = (b: Build) =>
    d.tracker.items.forBot(d.place, b.item.itemId, b.item.repo);
  const gone: Build[] = [];

  for (const b of mine.filter(holdsLane)) {
    const item = await read(b);
    if (item && holds(b, item.tags)) continue;
    if (b.step === 'task' && b.taskId === null && !taskOf(b.id)) {
      const at = { place: d.place, ...b.item };
      if (item) await dropMark(d, at, markOf(b.runId), b.marks);
      await builds.remove(b.id);
    } else if (item) {
      gone.push(
        await builds.save({
          ...b,
          state: 'let-go',
          waitsFor: null,
          reason: 'Somebody let go of the work item.',
          endedAt: new Date(d.now()).toISOString(),
        }),
      );
    }
  }

  const finish = (b: Build) => {
    switch (b.state) {
      case 'failed':
        return giveBack(d, b);
      case 'stuck':
        return stuck(d, b);
      case 'opened':
        return opened(d, b);
      case 'taken-over':
        return takenOver(d, b);
      case 'let-go':
        return letGo(d, b, taskOf(b.id)?.assigned ?? null);
      default:
        return null;
    }
  };
  // Newest first, so of two builds from one run the first is the one the mark is of.
  const newest = mine.filter(
    (b, i) => mine.findIndex((x) => x.runId === b.runId) === i,
  );
  const tagged = await d.tracker.marks.taggedItems(d.place, {
    all: [IMPLEMENTER_MARKS.working],
    none: [],
    createdSince: EVER,
  });
  const done = new Set<string>();
  for (const item of tagged) {
    const key = jobKey({ repo: item.repo, itemId: item.id });
    const b = newest.find((x) => jobKey(x.item) === key && holds(x, item.tags));
    if (b) {
      done.add(b.id);
      await finish(b);
    } else if (builds.unreadable().length === 0) {
      // A newer Shellie's build cannot be read here, and its item must stay its own.
      const run = d.store
        .runs(project)
        .find(
          (r) =>
            jobKey(r) === key && WORKING_OPS.claimIs(item.tags, markOf(r.id)),
        );
      if (run)
        await writeTags(
          d,
          { place: d.place, itemId: item.id, repo: item.repo },
          (tags) =>
            WORKING_OPS.claimIs(tags, markOf(run.id))
              ? withoutWorking(tags)
              : tags,
        );
    }
  }
  // GitHub's search can be behind, and gives no closed items: what ended lately is read by itself.
  for (const b of newest) {
    if (
      done.has(b.id) ||
      holdsLane(b) ||
      (isOpenBuild(b) && b.state !== 'stuck')
    )
      continue;
    if (!(d.now() - Date.parse(b.endedAt ?? '') < DAY_MS)) continue;
    const item = await read(b);
    if (item && holds(b, item.tags)) await finish(b);
  }
  return gone;
}
