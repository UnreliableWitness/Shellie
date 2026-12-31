import { openAsked } from '../../../shared/botAsked';
import { errorMessage } from '../../../shared/errors';
import {
  holdsLane,
  isOpenBuild,
  personHas,
  type Build,
} from '../../../shared/botBuild';
import {
  CHECK_MARKS,
  hasTag,
  IMPLEMENTER_MARKS,
  withoutWorking,
  WORKING_OPS,
} from '../../../shared/botTags';
import type { ImplementResult, NotBuilt } from '../../../shared/botImplement';
import { jobKey, type BotItem } from '../../../shared/botTracker';
import { BUILD_AGENTS } from '../../../shared/agentModel';
import { botAgentOf, type BotPage } from '../../../shared/bots';
import type { Task } from '../../../shared/types';
import type { MarksPart } from '../../trackers/Tracker';
import type { BotRun, BotStore } from '../BotStore';
import { isSameUser } from '../../../shared/workItemStart';
import type { BotJob, BotResult } from '../run/driver';
import { writeTags, type Claims } from '../run/itemLock';
import type { BuildStore } from './BuildStore';
import type { ImplementDeps } from './clear';
import {
  discarded,
  dropMark,
  giveBack,
  isOurs,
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
 * A build whose item is another's is removed again, once its mark is off the item. Until then, and whenever the
 * tracker did not answer the write, it is kept as failed, which nothing builds (`settle`). What a crash leaves between the two is put right at the next start
 * (`putRight`).
 */
export type Builder = {
  /**
   * Whether a build could start on this computer now: the lane, the limits, the day's one practice build. Without a
   * `model` it must not say yes where it says no with the model the bot would use: the look goes by the first answer
   * and the job by the second, so the item would be found and refused at every look. Take the bot's own model then,
   * and say no when that is not known.
   */
  free: (o: {
    project: string;
    bot: BotPage;
    /** Left out by the look, which knows none. */
    model?: string;
    practising: boolean;
    /** There when a person started it (`BotJob.wish`): the one practice build a day does not count. */
    wish?: string;
  }) => boolean;
  /** Why it is not free; null when it is. */
  whyNot?: (o: Parameters<Builder['free']>[0]) => NotBuilt | null;
  /** Whether the person's OK covers building with this bot. */
  mayBuild?: (project: string, bot: BotPage) => boolean;
  /** Whether nothing is built in this repository now, as its setup failed. */
  rests?: (project: string, repository: string) => Promise<boolean>;
  /** Whether the setup commands of the repository in this folder wait for the person's yes. */
  setupWaits?: (folder: string) => Promise<boolean>;
  builds: Pick<BuildStore, 'save' | 'remove' | 'all' | 'unreadable'>;
  /** The build is saved and its item is taken. */
  begin: (build: Build) => void;
  /** The task made for the build (`taskOfBuild`), with what its start set on the item. */
  taskOf: (buildId: string) => Pick<Task, 'itemStart'> | null;
};

/** The build of an item that `run` found clear. */
export function buildOf(
  d: Pick<ImplementDeps, 'newId' | 'now' | 'workItemUrl'>,
  item: BotItem,
  o: {
    run: Pick<BotRun, 'id' | 'implement' | 'wish'>;
    job: Pick<BotJob, 'project' | 'bot' | 'model'>;
    practising?: boolean;
  },
): Build {
  const { run, job } = o;
  const said = run.implement;
  if (said?.result !== 'clear') throw new Error('This item is not clear.');
  const marks = CHECK_MARKS.filter(
    (tag) => tag !== IMPLEMENTER_MARKS.asked && hasTag(item.tags, tag),
  );
  const agent = BUILD_AGENTS.find((a) => a === botAgentOf(job.model));
  // `whyNoBuild` said so before.
  if (!agent) throw new Error('This agent cannot build.');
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
    agent,
    model: job.model,
    practising: o.practising === true,
    ...(run.wish !== undefined ? { person: true as const } : {}),
    taskId: null,
    step: 'task',
    state: 'running',
    waitsFor: null,
    reason: null,
    assignedTo: said.given?.assignedTo ?? null,
    itemAt: item.changedDate,
    // The check that just ended had no time to say so on the item. Given back, it waits as clear, not for a new check:
    // as one that was asked about it would get that at every look.
    marks: marks.length > 0 ? marks : [IMPLEMENTER_MARKS.clear],
    itemTags: item.tags,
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
    linkedPulls: [],
    startedAt: new Date(d.now()).toISOString(),
    endedAt: null,
  };
}

const UNSETTLED =
  'The work item could not be taken, and the tracker did not answer.';

const unsettle = (builds: Pick<BuildStore, 'save'>, b: Build) =>
  builds.save({
    ...b,
    state: 'failed',
    reason: UNSETTLED,
    endedAt: new Date().toISOString(),
  });

/** A build that never got its item, and whose mark may still be on it: nothing builds it, and `settle` removes it. */
export const isUnsettled = (b: Build): boolean =>
  b.state === 'failed' &&
  b.step === 'task' &&
  b.taskId === null &&
  b.reason === UNSETTLED;

/**
 * Takes the marks of such builds off, and then the builds. Before every look and at a start; one of which the tracker
 * still does not answer stays for the next time. It never throws, and it touches no other build.
 */
export async function settle(
  d: Claims & { place: string; builder?: Pick<Builder, 'builds'> },
  project: string,
): Promise<void> {
  const builds = d.builder?.builds;
  for (const b of builds?.all(project).filter(isUnsettled) ?? []) {
    // A later build from the same check has the same mark, and that one is its own.
    const isLeft = builds
      ?.all(project)
      .some((x) => x.id !== b.id && x.runId === b.runId && !isUnsettled(x));
    const at = { place: d.place, ...b.item };
    if (isLeft || (await dropMark(d, at, markOf(b.runId), b.marks)))
      await builds?.remove(b.id).catch(() => undefined);
  }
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
    return { waits: errorMessage(e) };
  }
  if (!build.practising) {
    const token = markOf(build.runId);
    try {
      const took = await take(d, at, token, may);
      if (!took.ok) {
        await (took.left ? unsettle(builds, kept) : builds.remove(build.id));
        return { lost: took.reason };
      }
    } catch (e) {
      // It may have landed all the same, or still land: the item is free as soon as can be, and a later look asks
      // once more.
      await dropMark(d, at, token, build.marks);
      await unsettle(builds, kept);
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
  const blocked = await lookBlocked(d, job, { bot: job.bot });
  if (blocked) return no(blocked);
  const target = await readTarget(d, {
    ...job,
    asked: run.implement.picked === true,
    // What a person started looks past every mark of an earlier check, and so does what follows from it.
    past:
      run.try || run.wish !== undefined
        ? CHECK_MARKS
        : [IMPLEMENTER_MARKS.clear],
  });
  if (!target)
    return no('The item is gone or closed, or somebody is working on it.');
  const { item, assignedTo } = target;
  // An item that a person picked is read whoever has it.
  if (
    assignedTo !== null &&
    !isSameUser(assignedTo, run.implement.given?.assignedTo ?? null) &&
    !isSameUser(assignedTo, d.me)
  )
    return no('Somebody else has the item since it was checked.');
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

/** What the check of a build came to, as far as the build knows it. */
export const clearSaid = (
  b: Pick<Build, 'criteria' | 'repositories' | 'approach'>,
): ImplementResult => ({
  result: 'clear',
  criteria: b.criteria,
  repositories: b.repositories,
  approach: b.approach,
  questions: [],
  round: 0,
  asked: false,
});

/** What a run that Shellie closed during its last moments came to, when there is a build of it (`releaseOwnClaims`). */
export const builtFrom =
  (builds: Pick<BuildStore, 'all'>) =>
  (project: string, run: BotRun): Partial<BotRun> | null => {
    const b = builds
      .all(project)
      .find((x) => x.runId === run.id && !isUnsettled(x));
    return b ? { implement: clearSaid(b) } : null;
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
 *   a person has it            nothing: it is looked at once they hand it back
 *   its tag, without a build   the tag comes off
 *   never got its item         `settle`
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
  /** The builds that are stuck and may not say so on their item now: it keeps their hold. */
  silent: readonly string[] = [],
): Promise<Build[]> {
  const { builds, taskOf } = d.builder;
  await settle(d, project);
  const mine = builds.all(project).filter((b) => !b.practising);
  const holds = (b: Build, tags: string[]) =>
    WORKING_OPS.claimIs(tags, markOf(b.runId));
  const read = (b: Build) =>
    d.tracker.items.forBot(d.place, b.item.itemId, b.item.repo);
  const fresh = (b: Build) =>
    builds.all(project).find((x) => x.id === b.id) ?? null;
  const gone: Build[] = [];

  // One that changes its open pull request holds no item any more.
  for (const b of mine.filter(
    (x) => holdsLane(x) && !openAsked(x) && !personHas(x),
  )) {
    const item = await read(b);
    if (item && holds(b, item.tags)) continue;
    // Meanwhile a person can have taken it over, or ended it.
    const now = fresh(b);
    if (!now || !holdsLane(now) || openAsked(now) || personHas(now)) continue;
    if (b.step === 'task' && b.taskId === null && !taskOf(b.id)) {
      const at = { place: d.place, ...b.item };
      const isOff =
        !item ||
        (isOurs(item.tags, markOf(b.runId))
          ? (await giveBack(d, b)).ok
          : await dropMark(d, at, markOf(b.runId), b.marks));
      await (isOff ? builds.remove(b.id) : unsettle(builds, b));
    } else if (item) {
      gone.push(
        await builds.save({
          ...now,
          state: 'let-go',
          waitsFor: null,
          reason: 'Somebody let go of the work item.',
          endedAt: new Date(d.now()).toISOString(),
        }),
      );
    }
  }

  const finish = (was: Build) => {
    // As it is by now: the items were read in between.
    const b = fresh(was);
    if (!b || silent.includes(b.id) || personHas(b)) return null;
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
        return b.discarded
          ? discarded(d, b)
          : letGo(d, b, taskOf(b.id)?.itemStart ?? null);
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
  /** Also when only its mark was taken off by hand, of a build that ended lately. */
  const isLate = (b: Build) =>
    d.now() - Date.parse(b.endedAt ?? '') < DAY_MS && !holdsLane(b);
  const isOf = (b: Build, tags: string[]) =>
    holds(b, tags) || (isLate(b) && isOurs(tags, markOf(b.runId)));
  const done = new Set<string>();
  // The caller lets go of these: an older build of the same item has no say in it.
  const left = new Set(gone.map((b) => jobKey(b.item)));
  for (const item of tagged) {
    const key = jobKey({ repo: item.repo, itemId: item.id });
    if (left.has(key)) continue;
    const b = newest.find((x) => jobKey(x.item) === key && isOf(x, item.tags));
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
      left.has(jobKey(b.item)) ||
      holdsLane(b) ||
      (isOpenBuild(b) && b.state !== 'stuck')
    )
      continue;
    if (!isLate(b)) continue;
    const item = await read(b);
    if (item && isOf(b, item.tags)) await finish(b);
  }
  return gone;
}
