/**
 * How work in which ways were followed ended. The computer that kept the use (`waysHooks.ts`) watches the work
 * (`WaysQueue.watched`) and asks the tracker now and then how its pull requests ended; the answer goes into the use's
 * file. Work that ended after a change was asked, or not accepted, has its review read then (`waysHooks.ts`), once. Work
 * without an answer in `WAY_RECORD.watchDays` stays a use without an end.
 *
 * From skills 26 on (`signalsReady`) work is watched from the moment its task was given ways: when it ends and nobody
 * looked back at it, its use is written here, and every end comes with what the work cost (`figures.ts`). Not when a
 * person unticked learning from it at Finish (`Watched.unasked`).
 *
 * What an agent did by itself in the work is held in the queue until then (`WaysQueue`, skills 27 on): it waits for a
 * person's look once the work ended good, and is gone after any other end, or when the work is let go of. A bot's waits
 * only when a person let the work in: approved or completed its pull requests. When the work had an end already and was
 * looked back at after it, only a merge after that end counts. No merge counts twice (`WaysQueue.usedMerge`): a look back
 * may well come after the merge, so the time a route was held does not tell an old one. Nor does one without a date, which
 * could not be told from the next: the route waits on, and goes after `NO_PULL_DAYS`. Work that was given no ways is
 * watched for that alone, and nothing is written of it. But of a bot's work the end is always written, with the type of
 * its item: it is the bot's record (`kindRecords`). A build that a person steered ends as one of which a change was asked.
 */
import { sizeOf } from '../../../shared/botTags';
import { isEnded, steersOf, type Build } from '../../../shared/botBuild';
import {
  reviewReady,
  signalsReady,
  usesReady,
  type Brain,
} from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import {
  DAY_MS,
  eurOf,
  givenInFull,
  isLive,
  useFile,
  WAY_RECORD,
  workKey,
  type WayEnd,
  type WayState,
  type WayUse,
  type WorkFigures,
} from '../../../shared/ways';
import type { PullRequestRef, Task } from '../../../shared/types';
import { taskWorkspaces } from '../../../shared/workspaces';
import type { GitClient } from '../../services/GitClient';
import type { TelemetryProps } from '../../../shared/telemetry';
import { safeEvent } from '../../telemetry/helpers';
import { COMMENTS_MAX } from '../../trackers/changeAsked';
import type { PullEnd } from '../../trackers/Tracker';
import { withBrainGit } from '../gitMutex';
import { shellieOutdated } from '../share/keeper';
import type { HowMerged } from './figures';
import {
  cleanCosts,
  endUse,
  findUse,
  keepUse,
  readUse,
  readWayPages,
  readWayFiles,
  useFiles,
  waysOf,
  withUse,
  type WayFiles,
} from './store';
import type { ReviewWork, Watched, WaysQueue } from './WaysQueue';

export type { Watched };

/** How long work without a pull request is watched: one can be opened after Finish. */
const NO_PULL_DAYS = 7;
/** The first pass waits until the launch is well over. */
export const FIRST_PASS_MS = 3 * 60 * 1000;
export const PASS_EVERY_MS = 60 * 60 * 1000;

/** The pull requests of the task and of the build, each once. */
const pullsOf = (
  task: Task | undefined,
  build: Build | undefined,
): PullRequestRef[] => [
  ...new Map(
    [
      ...(task ? taskWorkspaces(task).flatMap((w) => w.pullRequest ?? []) : []),
      ...(build?.pulls ?? []),
    ].map((p) => [`${p.repositoryId}#${p.id}`, p]),
  ).values(),
];

/** When the task's work was done, by its Finish or the end of its `build`; null while it goes on. */
const doneAt = (task: Task, build: Build | undefined): string | null =>
  task.finishedAt ?? (build && isEnded(build) ? build.endedAt : null);

/** The reviewers' comments, for use on this computer only: never kept, logged or sent. */
export type WorkComments = {
  comments: { text: string; file: string | null }[];
  /** The task's repositories: their secrets are taken out of the comments. */
  repoIds: string[];
};

/**
 * Reads what reviewers wrote on the work's pull requests that led to a change (`PullsPart.reviewed`), the oldest pull
 * request first; none when its task is gone. Throws when a tracker does.
 */
export const workComments =
  (d: {
    task: (id: string) => Task | undefined;
    build: (id: string) => Build | undefined;
    reviewed: (
      task: Task,
      pull: PullRequestRef,
      opts: { authorCounts: boolean },
    ) => Promise<WorkComments['comments']>;
  }) =>
  async (w: ReviewWork): Promise<WorkComments> => {
    const task = w.taskId === null ? undefined : d.task(w.taskId);
    if (!task) return { comments: [], repoIds: [] };
    const build = w.buildId === null ? undefined : d.build(w.buildId);
    const comments: WorkComments['comments'] = [];
    // They come without their time: a tracker numbers its pull requests as they are opened.
    for (const p of pullsOf(task, build).sort((a, b) => a.id - b.id)) {
      if (comments.length >= COMMENTS_MAX) break;
      comments.push(
        ...(await d.reviewed(task, p, { authorCounts: w.by === 'bot' })),
      );
    }
    return {
      comments: comments.slice(0, COMMENTS_MAX),
      repoIds: taskWorkspaces(task).flatMap((x) => x.repoId || []),
    };
  };

/**
 * What came of writing an end. `done-already`: the use has one, which stays. `gone`: there is no such use any more.
 * `later`: it cannot be written now, so the work stays watched.
 */
export type EndAnswer = 'ended' | 'done-already' | 'gone' | 'later';

/** A use of work nobody looked back at, to be written with its end. */
export type FreshUse = Omit<WayUse, 'install' | 'end' | 'endAt'>;
/** What is written with an end from skills 26 on. */
export type EndMore = { figures: WorkFigures; fresh?: FreshUse };

/** What was found of work that ended. `review`: to be read should it not have ended well; null when it is not to be. */
type Found = {
  end: WayEnd;
  review: ReviewWork | null;
  task: Task | undefined;
  how: HowMerged;
  /** The type of the item the bot built. */
  type?: string;
  /** Its size when the bot began, for when the item no longer says. */
  size?: WorkFigures['size'];
  /** A person approved or completed every pull request that was merged. */
  byPerson: boolean;
  /** The newest merge of its pull requests, also when it did not end well. */
  lastMerge: string | null;
  /** That merge has a date, later than any that own routes of the work were shown or dropped by. */
  isNewMerge: boolean;
  fresh?: FreshUse;
  /** There is no use to write it in: it only says what becomes of the own routes held for the work. */
  isForHeld: boolean;
};

/** The figures with what the bot's build says of the item. */
const ofBuild = (
  f: WorkFigures,
  type: string | undefined,
  size: WorkFigures['size'],
): WorkFigures =>
  type === undefined ? f : { ...f, type, size: f.size ?? size ?? null };

export function createEndsPass(d: {
  queue: WaysQueue;
  now: () => Date;
  task: (id: string) => Task | undefined;
  build: (id: string) => Build | undefined;
  /** What this computer kept of the work; `unreadable` when that cannot be told now. */
  use: (
    brainId: string,
    work: string,
  ) => Promise<WayUse | 'gone' | 'unreadable'>;
  /**
   * Whether this computer kept a use of a work, for all work of the brain at once; asked once in a pass, so only a use
   * that is there is read. Absent: `use` is asked for each.
   */
  kept?: (
    brainId: string,
  ) => Promise<((work: string) => boolean) | 'unreadable'>;
  /**
   * The connection a pull request is asked through. With it the answer on one that ended is kept while the app runs.
   * Absent, or null: it is not.
   */
  connection?: (task: Task, pull: PullRequestRef) => string | null;
  /** How a pull request of the task ended, asked of its tracker (`PullsPart.ended`). */
  ended: (
    task: Task,
    pull: PullRequestRef,
    opts: { authorCounts: boolean },
  ) => Promise<PullEnd>;
  /** Writes the end into the use, only if `still` says so when it is the brain's turn. */
  end: (
    brainId: string,
    work: string,
    end: WayEnd,
    still: () => boolean,
    more?: EndMore,
  ) => Promise<EndAnswer>;
  /** Whether an end can be written into the brain now; until then nothing is asked for it. Absent: always. */
  canEnd?: (brainId: string) => boolean;
  /** Whether the brain's skills learn from a review (`reviewReady`); without that none is put in the queue. */
  canReview: (brainId: string) => boolean;
  /** Queues the jobs for the reviews that wait; after every pass, so one that could not be read is tried again. */
  startReviews: () => void;
  /** The brain's ways that are pinned now: no own route that would change one is shown. */
  pinned: (brainId: string) => Promise<ReadonlySet<string>>;
  /** Own routes that were held for a work of the brain wait for a look now. */
  staged?: (brainId: string) => void;
  /** What a brain that is `ready` for it also gets; absent: none is. */
  signals?: {
    ready: (brainId: string) => boolean;
    /** Every task there is: another one on the same work may tell how it ends. */
    tasks: () => Task[];
    /** The title of the task's work without secrets: it goes into the brain. */
    title: (task: Task) => string;
    /** Gathers what work cost, for one pass (`createFigures`). */
    figures: () => (
      task: Task | undefined,
      how: HowMerged,
    ) => Promise<WorkFigures>;
  };
}) {
  const ageOf = (at: string) => d.now().getTime() - Date.parse(at);
  // A date that cannot be read counts as long ago.
  const isOver = (at: string) => !(ageOf(at) < WAY_RECORD.watchDays * DAY_MS);
  /** For a brain that cannot be asked: its work is not watched for ever, though its task may still be open. */
  const orOver = (w: Watched) => (isOver(w.since) ? 'stop' : 'wait');

  /** What one pass knows already: the uses of each brain. */
  type Round = {
    kept: Map<string, ReturnType<NonNullable<typeof d.kept>>>;
  };
  const useNow = async (round: Round, brainId: string, work: string) => {
    if (!d.kept) return d.use(brainId, work);
    let kept = round.kept.get(brainId);
    if (!kept) round.kept.set(brainId, (kept = d.kept(brainId)));
    const has = await kept;
    if (has === 'unreadable') return has;
    return has(work) ? d.use(brainId, work) : 'gone';
  };

  /** How pull requests ended that did; an open one is never in it. */
  const known = new Map<string, PullEnd>();
  /** How a pull request ended. `isKnown`: by an earlier answer, which `anew` does not take. */
  const endOf = async (
    task: Task,
    pull: PullRequestRef,
    opts: { authorCounts: boolean },
    anew = false,
  ): Promise<{ end: PullEnd; isKnown: boolean }> => {
    const at = d.connection?.(task, pull) ?? null;
    if (at === null)
      return { end: await d.ended(task, pull, opts), isKnown: false };
    const key = JSON.stringify([
      at,
      pull.project,
      pull.repositoryId,
      pull.id,
      opts.authorCounts,
    ]);
    const had = anew ? undefined : known.get(key);
    if (had) return { end: had, isKnown: true };
    const end = await d.ended(task, pull, opts);
    // Without its rounds or its date a part of the answer could not be read: that is asked again.
    if (
      end.status === 'abandoned' ||
      (end.status === 'completed' &&
        end.rounds !== null &&
        !Number.isNaN(Date.parse(end.mergedAt)))
    )
      known.set(key, end);
    else known.delete(key);
    return { end, isKnown: false };
  };

  /** The build of the watched work, whether a bot did it, and when it was done (`doneAt`). */
  const doneOf = (w: Watched, task: Task) => {
    const buildId = w.buildId ?? task.botBuild ?? null;
    const build = buildId === null ? undefined : d.build(buildId);
    const isBots = build !== undefined && isEnded(build);
    return { buildId, isBots, at: doneAt(task, build) };
  };

  /**
   * The use to write of work that has none, once it is done; `wait` while it goes on or is still to be looked back at,
   * `stop` when there is none to write. Its `at` is when the work was done.
   */
  const freshUse = async (
    w: Watched,
    signals: NonNullable<typeof d.signals>,
    round: Round,
  ): Promise<{ use: FreshUse; buildId: string | null } | 'wait' | 'stop'> => {
    const task = w.taskId === null ? undefined : d.task(w.taskId);
    const given = givenInFull(task?.ways);
    const isBuild = (w.buildId ?? task?.botBuild ?? null) !== null;
    if (!task || (!given.length && !isBuild) || w.unasked) return 'stop';
    // Its branch got another name since: a look back kept its use under that one.
    const key = workKey(task);
    if (key !== w.work) {
      const other = await useNow(round, w.brainId, key);
      if (other === 'unreadable') return orOver(w);
      if (other !== 'gone') return 'stop';
    }
    const { buildId, isBots, at } = doneOf(w, task);
    if (at === null) return 'wait';
    if (isOver(at) || (!given.length && !isBots)) return 'stop';
    const isWaiting = d.queue
      .pending(w.brainId)
      .some((p) => p.work === w.work || p.work === key);
    if (isWaiting) return 'wait';
    // A look back may have kept one since the uses were listed.
    if (d.kept)
      for (const at of new Set([w.work, key]))
        if ((await d.use(w.brainId, at)) !== 'gone') return 'wait';
    return {
      use: {
        format: 1,
        work: w.work,
        title: signals.title(task),
        at,
        by: isBots ? 'bot' : 'person',
        ways: [],
        ...(given.length ? { given } : {}),
        looked: false,
      },
      buildId,
    };
  };

  /**
   * How the work ended; `wait` while that is not known, `stop` when it never will be. Throws when a tracker does.
   */
  const look = async (
    watched: Watched,
    round: Round,
  ): Promise<Found | 'wait' | 'stop'> => {
    let w = watched;
    const signals = d.signals?.ready(w.brainId) ? d.signals : null;
    // Without a use yet, the days count from when the work was done.
    if (!signals && isOver(w.since)) return 'stop';
    if (d.canEnd && !d.canEnd(w.brainId)) return orOver(w);
    // The use says whose it is: one a bot and a person did together is a bot's, whoever's session was read last.
    const kept = await useNow(round, w.brainId, w.work);
    if (kept === 'unreadable') return orOver(w);
    let use: Pick<FreshUse, 'by' | 'title'>;
    let fresh: FreshUse | undefined;
    const heldBy = d.queue.heldBy(w);
    const first = w.taskId === null ? undefined : d.task(w.taskId);
    const wasGiven =
      givenInFull(first?.ways).length > 0 ||
      (signals !== null && (w.buildId ?? first?.botBuild ?? null) !== null);
    // An end that was written stays; what was done since is judged by its own pull requests.
    const isForHeld =
      heldBy !== null && (kept === 'gone' ? !wasGiven : kept.end !== null);
    if (isForHeld) {
      if (isOver(w.since)) return 'stop';
      use = { by: heldBy, title: '' };
    } else if (kept !== 'gone') {
      if (kept.end !== null) return 'stop';
      const going = w.taskId === null ? undefined : d.task(w.taskId);
      // A look back sets the watch at the time of its use: a newer one is from the setup of one more task on the work.
      if (signals && going && Date.parse(w.since) > Date.parse(kept.at)) {
        const { at } = doneOf(w, going);
        if (at === null) return isOver(w.since) ? 'stop' : 'wait';
        if (Date.parse(at) > Date.parse(w.since)) w = { ...w, since: at };
      }
      if (isOver(w.since)) return 'stop';
      use = kept;
    } else {
      const made = signals ? await freshUse(w, signals, round) : 'stop';
      if (typeof made === 'string') return made;
      use = fresh = made.use;
      w = { ...w, buildId: made.buildId, since: fresh.at };
    }
    const isBots = use.by === 'bot';
    const build = w.buildId === null ? undefined : d.build(w.buildId);
    const taskId = w.taskId ?? build?.taskId ?? null;
    const { brainId, work, buildId, since } = w;
    const { title, by } = use;
    // Work nobody asked to learn from teaches nothing by its review either.
    const review =
      fresh || isForHeld
        ? null
        : { brainId, work, title, taskId, buildId, by, since };
    // It cannot be read now, or is no longer kept: only the build says whether a person took it over.
    if (w.buildId !== null && !build) return 'wait';
    // Read anew each time: a pull request may have been opened since.
    const task = taskId === null ? undefined : d.task(taskId);
    const found = {
      review,
      task,
      isForHeld,
      byPerson: false,
      lastMerge: null,
      isNewMerge: false,
      ...(isBots && build
        ? { type: build.item.type, size: sizeOf(build.itemTags ?? []) }
        : {}),
      ...(fresh ? { fresh } : {}),
    };
    // Whatever its pull requests say, and also when its task is gone. One that was ready when a person finished its
    // task was used: it goes by its pull requests, as a person's task. So does what only the person followed.
    if (isBots && build?.state === 'taken-over' && !build.usedReady)
      return { ...found, end: 'bad', how: { mergedAt: null, rounds: null } };
    if (!task) {
      // Discarded, while an earlier task on the work has the pull requests its use goes by.
      const other = signals?.tasks().find((t) => {
        const own = t.botBuild === undefined ? undefined : d.build(t.botBuild);
        return workKey(t) === w.work && pullsOf(t, own).length > 0;
      });
      return other
        ? look(
            { ...w, taskId: other.id, buildId: other.botBuild ?? null },
            round,
          )
        : 'stop';
    }
    // The build of a finished task ends soon, and only then says whether it was ready.
    if (build && !isEnded(build) && build.state !== 'failed') return 'wait';
    const pulls = pullsOf(task, build);
    if (!pulls.length)
      return build?.state === 'let-go' ||
        ageOf(w.since) >= NO_PULL_DAYS * DAY_MS
        ? 'stop'
        : 'wait';
    const isSteered = isBots && !!build && steersOf(build).length > 0;
    let end: WayEnd = isSteered ? 'mixed' : 'good';
    let mergedAt: string | null = null;
    let byPerson = true;
    // Of the pull requests that were merged: one closed without merging does not say. Not known when one of them is not.
    const rounds: (number | null)[] = [];
    // A bot's pull request is opened as the person, whose review of it is a colleague's.
    const opts = { authorCounts: isBots };
    const ends: { p: PullRequestRef; end: PullEnd; isKnown: boolean }[] = [];
    for (const p of pulls) {
      const e = await endOf(task, p, opts);
      if (e.end.status === 'active') return 'wait';
      ends.push({ p, ...e });
    }
    for (const { p, end: was, isKnown } of ends) {
      // One that was closed may have been opened again since it was asked.
      const e =
        isKnown && was.status === 'abandoned'
          ? (await endOf(task, p, opts, true)).end
          : was;
      if (e.status === 'active') return 'wait';
      if (e.status === 'abandoned') end = 'bad';
      else {
        if (e.asked && end === 'good') end = 'mixed';
        rounds.push(e.rounds);
        byPerson &&= e.byPerson;
        const at = Date.parse(e.mergedAt);
        if (at > (mergedAt === null ? -Infinity : Date.parse(mergedAt)))
          mergedAt = e.mergedAt;
      }
    }
    // Looked back at after the end that was written: an old merge says nothing of what was done since, for which a pull
    // request may still come. What was held before that end is only left from a quit.
    const endAt = isForHeld && kept !== 'gone' ? kept.endAt : null;
    const isAfter = (at: string | null) =>
      mergedAt !== null &&
      (at === null || Date.parse(mergedAt) > Date.parse(at));
    const isNewMerge = isAfter(d.queue.usedMerge(watched));
    const isOldEnd =
      endAt !== null &&
      Date.parse(w.since) > Date.parse(endAt) &&
      !isAfter(endAt);
    if (isForHeld && end === 'good' && (isOldEnd || !isNewMerge))
      return ageOf(w.since) >= NO_PULL_DAYS * DAY_MS ? 'stop' : 'wait';
    return {
      ...found,
      byPerson,
      lastMerge: mergedAt,
      isNewMerge,
      end,
      how: {
        mergedAt: end === 'bad' ? null : mergedAt,
        rounds:
          rounds.length && !rounds.includes(null)
            ? rounds.reduce<number>((sum, n) => sum + (n ?? 0), 0)
            : null,
      },
    };
  };

  const pass = async (signal?: AbortSignal) => {
    await d.queue.load();
    let ended = 0;
    const figures = d.signals?.figures();
    const round: Round = { kept: new Map() };
    for (const w of d.queue.watched()) {
      if (signal?.aborted) break;
      try {
        const found = await look(w, round);
        // The work may be finished once more while the tracker is asked: that is looked at the next time.
        const still = () => !signal?.aborted && d.queue.isWatched(w);
        if (found === 'wait' || !still()) continue;
        let answer: EndAnswer | 'stop' = 'stop';
        if (found !== 'stop' && !found.isForHeld) {
          const { end, task, how, fresh, type, size } = found;
          const more: EndMore | undefined =
            figures && d.signals?.ready(w.brainId)
              ? {
                  figures: ofBuild(await figures(task, how), type, size),
                  ...(fresh && { fresh }),
                }
              : undefined;
          answer = await d.end(w.brainId, w.work, end, still, more);
        }
        if (answer === 'later') continue;
        if (answer === 'ended') ended += 1;
        const isAsked =
          found !== 'stop' && answer === 'ended' && found.end !== 'good';
        const isGoodEnd =
          found !== 'stop' &&
          found.end === 'good' &&
          (found.isForHeld ||
            answer === 'ended' ||
            answer === 'done-already') &&
          // Another task on the work says nothing of the route this one took.
          (w.taskId === null || found.task?.id === w.taskId);
        const isHeld = d.queue.heldBy(w) !== null;
        // Its date may still come: from now on the work is watched for what is held alone.
        if (isGoodEnd && isHeld && found.lastMerge === null) continue;
        const isGood = isGoodEnd && found.isNewMerge;
        const pinned = isGood && isHeld ? await d.pinned(w.brainId) : undefined;
        const isStaged = await d.queue.unwatch(
          w,
          isAsked && d.canReview(w.brainId) ? found.review : null,
          !isGood ? [] : found.byPerson ? ['person', 'bot'] : ['person'],
          found === 'stop' ? null : found.lastMerge,
          pinned,
        );
        if (isStaged) d.staged?.(w.brainId);
      } catch (e) {
        console.error(
          '[brain] how work ended is asked again later:',
          errorMessage(e),
        );
      }
    }
    if (!signal?.aborted) d.startReviews();
    return { ended, left: d.queue.watched().length };
  };

  let running: ReturnType<typeof pass> | null = null;
  return {
    /** Looks at all watched work once; asked for while a run goes on, it is that run. `signal` ends it early. */
    run: (signal?: AbortSignal): Promise<{ ended: number; left: number }> =>
      (running ??= pass(signal).finally(() => {
        running = null;
      })),
  };
}

/**
 * Watches the work of a task that was just given ways of a brain that is `ready` (`signalsReady`), and that of a bot's
 * task also without any. A first task on the
 * same work keeps the watch while it goes on or has pull requests: only one that is done (`doneAt`) without any hands it over.
 */
export const createGivenWatch =
  (d: {
    queue: Pick<WaysQueue, 'watchGiven'>;
    ready: (brainId: string) => boolean;
    task: (id: string) => Task | undefined;
    build: (id: string) => Build | undefined;
    now: () => Date;
  }) =>
  async (task: Task, brainId: string): Promise<void> => {
    const isWatched =
      givenInFull(task.ways).length > 0 || task.botBuild !== undefined;
    if (!d.ready(brainId) || !isWatched) return;
    await d.queue.watchGiven(
      {
        brainId,
        work: workKey(task),
        taskId: task.id,
        buildId: task.botBuild ?? null,
        since: d.now().toISOString(),
      },
      (had) => {
        const first = had.taskId === null ? undefined : d.task(had.taskId);
        if (!first) return false;
        const buildId = had.buildId ?? first.botBuild;
        const build = buildId === undefined ? undefined : d.build(buildId);
        return (
          doneAt(first, build) === null || pullsOf(first, build).length > 0
        );
      },
    );
  };

/** Runs the pass a few minutes after launch and then every hour; returns the stop function. */
export function startEndsPass(
  pass: Pick<ReturnType<typeof createEndsPass>, 'run'>,
): () => void {
  const stop = new AbortController();
  const run = () => {
    pass
      .run(stop.signal)
      .catch((e: unknown) =>
        console.error('[brain] how work ended was not asked', errorMessage(e)),
      );
  };
  const first = setTimeout(run, FIRST_PASS_MS);
  const timer = setInterval(run, PASS_EVERY_MS);
  return () => {
    stop.abort();
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** The band an amount is told in; `low` and `mid` begin the next band, `top` is still below the last. */
const band = (
  v: number | null,
  low: number,
  mid: number,
  top: number,
): string => {
  if (v === null) return 'unknown';
  if (v < low) return `<${low}`;
  if (v < mid) return `${low}-${mid}`;
  return v <= top ? `${mid}-${top}` : `>${top}`;
};

/** What `brain.ways.end` tells of a use from skills 26 on: fixed words and bands, never a figure. */
export const endProps = (
  use: Pick<WayUse, 'by' | 'ways' | keyof WorkFigures>,
  end: WayEnd,
): TelemetryProps => {
  const eur = eurOf(use);
  const days = use.days ?? null;
  return {
    end,
    by: use.by,
    figures: eur === null && days === null ? 'no' : 'yes',
    size: use.size ?? 'none',
    costBand: band(eur, 1, 5, 20),
    daysBand: band(days, 1, 3, 7),
    followed: use.ways.length ? 'yes' : 'no',
  };
};

/** The states as of `now` of the live ways that these pages are, or were merged into. */
const statesOf = (
  files: WayFiles,
  named: ReadonlySet<string>,
  now: Date,
): Map<string, WayState> =>
  new Map(
    waysOf(files, now, named)
      .ways.filter(isLive)
      .map((w) => [w.page, w.state]),
  );

/** `use`, `kept`, `pinned`, `end`, `canEnd` and `canReview` of the pass, and what `signals.ready` asks, on this computer's brains. */
export function createUseEnds(d: {
  git: Pick<GitClient, 'run'>;
  brain: (id: string) => Brain | undefined;
  installId: () => Promise<string>;
  now: () => Date;
  changed: (brainId: string) => void;
  event: (name: string, props: TelemetryProps) => void;
}) {
  return {
    /** Not one that is archived, or whose skills are of another Shellie. One that is gone is: its work is let go of. */
    canEnd: (brainId: string): boolean => {
      const b = d.brain(brainId);
      return !b || (!b.archived && !shellieOutdated(b) && usesReady(b));
    },
    isSignals: (brainId: string): boolean => {
      const b = d.brain(brainId);
      return !!b && signalsReady(b);
    },
    /** Takes what work cost out of the brain's records, where it is still told (`cleanCosts`); as `canEnd`, when it can be written. */
    cleanCosts: async (brainId: string): Promise<void> => {
      const b = d.brain(brainId);
      if (!b || b.archived || shellieOutdated(b) || !usesReady(b)) return;
      if (await withBrainGit(b.path, () => cleanCosts(d.git, b.path)))
        d.changed(brainId);
    },
    /** Only a brain that is here: there is no other to teach. */
    canReview: (brainId: string): boolean => {
      const b = d.brain(brainId);
      return !!b && !b.archived && !shellieOutdated(b) && reviewReady(b);
    },
    use: async (
      brainId: string,
      work: string,
    ): Promise<WayUse | 'gone' | 'unreadable'> => {
      const dir = d.brain(brainId)?.path;
      if (dir === undefined) return 'gone';
      const install = await d.installId();
      // Not while a sync or a job has its files half changed.
      return withBrainGit(dir, () => findUse(dir, work, install));
    },
    pinned: async (brainId: string): Promise<ReadonlySet<string>> => {
      const dir = d.brain(brainId)?.path;
      if (dir === undefined) return new Set();
      const ways = await withBrainGit(dir, () => readWayPages(dir));
      return new Set(
        ways.flatMap((w) => (w.state === 'pinned' ? [w.page] : [])),
      );
    },
    kept: async (
      brainId: string,
    ): Promise<((work: string) => boolean) | 'unreadable'> => {
      const dir = d.brain(brainId)?.path;
      if (dir === undefined) return () => false;
      const install = await d.installId();
      const files = await withBrainGit(dir, () => useFiles(dir));
      return files === 'unreadable'
        ? files
        : (work) => files.has(useFile(work, install));
    },
    end: async (
      brainId: string,
      work: string,
      end: WayEnd,
      still: () => boolean,
      { figures, fresh }: Partial<EndMore> = {},
    ): Promise<EndAnswer> => {
      const brain = d.brain(brainId);
      if (!brain) return 'gone';
      const dir = brain.path;
      const isSignals = signalsReady(brain);
      const install = await d.installId();
      // After what else is written in the brain, as the job's own commit.
      return withBrainGit(dir, async () => {
        // The job that held the brain may have kept the work anew.
        if (!still()) return 'later';
        const use = await findUse(dir, work, install);
        if (use === 'unreadable') return 'later';
        const of = use === 'gone' ? fresh : use;
        if (!of) return 'gone';
        const now = d.now();
        const at = now.toISOString();
        const named = new Set([
          ...of.ways.map((w) => w.page),
          ...(of.given ?? []),
        ]);
        // An end that is there stays: nothing to compare then.
        const isNew = use === 'gone' || use.end === null;
        const tells = isSignals && isNew;
        // None when they cannot be read: then no state is told.
        const files =
          tells && named.size
            ? await readWayFiles(dir, { seen: false }).catch(() => null)
            : null;
        if (use === 'gone')
          await keepUse(d.git, dir, {
            ...of,
            ...figures,
            install,
            end,
            endAt: at,
          });
        else if (!(await endUse(d.git, dir, work, install, end, at, figures)))
          return 'done-already';
        if (tells) {
          safeEvent(() =>
            d.event('brain.ways.end', endProps({ ...of, ...figures }, end)),
          );
          const written =
            files && (await readUse(dir, work, install).catch(() => null));
          if (written)
            safeEvent(() => {
              // By the same clock: only what this end changed.
              const before = statesOf(files, named, now);
              const after = statesOf(withUse(files, written), named, now);
              for (const [page, to] of after) {
                const from = before.get(page);
                if (from !== undefined && from !== to)
                  safeEvent(() => d.event('brain.ways.state', { from, to }));
              }
            });
        }
        // Older skills keep no use that followed nothing: it tells of work in which ways were followed.
        else if (use !== 'gone' && use.ways.length)
          d.event('brain.ways.end', { end, by: use.by });
        d.changed(brainId);
        return 'ended';
      });
    },
  };
}
