/**
 * How work in which ways were followed ended. The computer that kept the use (`waysHooks.ts`) watches the work
 * (`WaysQueue.watched`) and asks the tracker now and then how its pull requests ended; the answer goes into the use's
 * file. Work that ended after a change was asked, or not accepted, has its review read then (`waysHooks.ts`), once. Work
 * without an answer in `WAY_RECORD.watchDays` stays a use without an end.
 */
import { isEnded, type Build } from '../../../shared/botBuild';
import { reviewReady, usesReady, type Brain } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import { WAY_RECORD, type WayEnd, type WayUse } from '../../../shared/ways';
import type { PullRequestRef, Task } from '../../../shared/types';
import { taskWorkspaces } from '../../../shared/workspaces';
import type { GitClient } from '../../services/GitClient';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { PullEnd } from '../../trackers/Tracker';
import { withBrainGit } from '../gitMutex';
import { shellieOutdated } from '../share/keeper';
import { endUse, findUse } from './store';
import type { ReviewWork, Watched, WaysQueue } from './WaysQueue';

export type { Watched };

const DAY_MS = 24 * 3600 * 1000;
/** How long work without a pull request is watched: one can be opened after Finish. */
export const NO_PULL_DAYS = 7;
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

/** What a review is read with: at most this many comments of all the work's pull requests. */
const COMMENTS_MAX = 30;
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
  ) => Promise<EndAnswer>;
  /** Whether an end can be written into the brain now; until then nothing is asked for it. Absent: always. */
  canEnd?: (brainId: string) => boolean;
  /** Whether the brain's skills learn from a review (`reviewReady`); without that none is put in the queue. */
  canReview: (brainId: string) => boolean;
  /** Queues the jobs for the reviews that wait; after every pass, so one that could not be read is tried again. */
  startReviews: () => void;
}) {
  /**
   * How the work ended, and the review to read should it not have ended well; `wait` while that is not known, `stop`
   * when it never will be. Throws when a tracker does.
   */
  const look = async (
    w: Watched,
  ): Promise<{ end: WayEnd; review: ReviewWork } | 'wait' | 'stop'> => {
    const age = d.now().getTime() - Date.parse(w.since);
    // A date that cannot be read counts as long ago.
    if (!(age < WAY_RECORD.watchDays * DAY_MS)) return 'stop';
    if (d.canEnd && !d.canEnd(w.brainId)) return 'wait';
    // The use says whose it is: one a bot and a person did together is a bot's, whoever's session was read last.
    const use = await d.use(w.brainId, w.work);
    if (use === 'unreadable') return 'wait';
    if (use === 'gone' || use.end !== null) return 'stop';
    const isBots = use.by === 'bot';
    const build = w.buildId === null ? undefined : d.build(w.buildId);
    const taskId = w.taskId ?? build?.taskId ?? null;
    const review = { ...w, taskId, title: use.title, by: use.by };
    // It cannot be read now, or is no longer kept: only the build says whether a person took it over.
    if (w.buildId !== null && !build) return 'wait';
    // Whatever its pull requests say, and also when its task is gone. One that was ready when a person finished its
    // task was used: it goes by its pull requests, as a person's task. So does what only the person followed.
    if (isBots && build?.state === 'taken-over' && !build.usedReady)
      return { end: 'bad', review };
    // Read anew each time: a pull request may have been opened since.
    const task = taskId === null ? undefined : d.task(taskId);
    if (!task) return 'stop';
    // The build of a finished task ends soon, and only then says whether it was ready.
    if (build && !isEnded(build) && build.state !== 'failed') return 'wait';
    const pulls = pullsOf(task, build);
    if (!pulls.length)
      return build?.state === 'let-go' || age >= NO_PULL_DAYS * DAY_MS
        ? 'stop'
        : 'wait';
    let end: WayEnd = 'good';
    for (const p of pulls) {
      // A bot's pull request is opened as the person, whose review of it is a colleague's.
      const e = await d.ended(task, p, { authorCounts: isBots });
      if (e.status === 'active') return 'wait';
      if (e.status === 'abandoned') end = 'bad';
      else if (e.asked && end === 'good') end = 'mixed';
    }
    return { end, review };
  };

  const pass = async (signal?: AbortSignal) => {
    await d.queue.load();
    let ended = 0;
    for (const w of d.queue.watched()) {
      if (signal?.aborted) break;
      try {
        const found = await look(w);
        // The work may be finished once more while the tracker is asked: that is looked at the next time.
        const still = () => !signal?.aborted && d.queue.isWatched(w);
        if (found === 'wait' || !still()) continue;
        const answer =
          found === 'stop'
            ? found
            : await d.end(w.brainId, w.work, found.end, still);
        if (answer === 'later') continue;
        if (answer === 'ended') ended += 1;
        const isAsked =
          found !== 'stop' && answer === 'ended' && found.end !== 'good';
        await d.queue.unwatch(
          w,
          isAsked && d.canReview(w.brainId) ? found.review : null,
        );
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

/** `use`, `end`, `canEnd` and `canReview` of the pass, on this computer's brains. */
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
    end: async (
      brainId: string,
      work: string,
      end: WayEnd,
      still: () => boolean,
    ): Promise<EndAnswer> => {
      const dir = d.brain(brainId)?.path;
      if (dir === undefined) return 'gone';
      const install = await d.installId();
      // After what else is written in the brain, as the job's own commit.
      return withBrainGit(dir, async () => {
        // The job that held the brain may have kept the work anew.
        if (!still()) return 'later';
        const use = await findUse(dir, work, install);
        if (use === 'gone') return use;
        if (use === 'unreadable') return 'later';
        const at = d.now().toISOString();
        if (!(await endUse(d.git, dir, work, install, end, at)))
          return 'done-already';
        d.event('brain.ways.end', { end, by: use.by });
        d.changed(brainId);
        return 'ended';
      });
    },
  };
}
