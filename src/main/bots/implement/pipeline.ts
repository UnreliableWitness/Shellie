import { LOOK_MS, type Looked, type LookedAsk } from '../../../shared/botLook';
import { readFound } from '../look/look';
import { isDeepStrictEqual } from 'node:util';
import { openAsked } from '../../../shared/botAsked';
import {
  BUILD_LIMITS,
  failedChecks,
  holdsLane,
  isUnbilled,
  isUnderstanding,
  mustFix,
  openTidy,
  directionsOwed,
  owesDirection,
  roundsOf,
  uncheckedHere,
  uncommitted,
  type Build,
  type BuildIdea,
  type BuildRound,
  type PeakPart,
  type CheckOutcome,
  type ReviewReport,
  type Steer,
  type Tidy,
  type TidyLeft,
  type Understanding,
} from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import { clip } from '../../../shared/text';
import {
  readBuildReport,
  readDirection,
  readReview,
  readTidyReport,
  readUnderstanding,
} from './buildReport';
import type { NotAside, SinceLeft } from './tidyBack';

/** How a step ended, with the reason in plain words when it did not end well. */
type Done = { ok: true } | { ok: false; reason: string };
/** The item is somebody else's by now: the bot lets go of it. */
type Taken = { ok: false; taken: true; reason: string };

/** How an agent call ended. When the signal aborted, what it says is only looked at for `report`. */
export type AgentEnd =
  /** It ended by itself. `text` is its report file, empty when it wrote none. */
  | { end: 'report'; text: string }
  /** The session it had to go on in is not there any more. */
  | { end: 'session-gone' }
  /** A limit ended it. `unused`: nothing of that limit was used when this call began. */
  | { end: 'limit'; unused: boolean }
  /** A limit left no room to begin. */
  | { end: 'no-room' }
  /**
   * Its time was over: `BuildAsk.timeLeftMs`, or that of a review, without the time the computer slept. Ten quiet
   * minutes are `failed`.
   */
  | { end: 'timeout' }
  | { end: 'failed'; reason: string };

/** What an agent call says while it goes. Each is saved at once, one after the other; after its end nothing is. */
export type Heard = {
  session: (id: string) => Promise<void>;
  /** What its processes have in their environment (`BuildRound.mark`); before the first of them is there. */
  mark: (mark: string) => Promise<void>;
  /** The running total of this call, not of the round. The last one comes before the call ends. */
  used: (total: {
    tokens: number;
    eur: number | null;
    /** The largest context of this call so far; absent when it is not known. */
    peak?: number;
  }) => Promise<void>;
};

/** What the builder is asked before it builds: `understandOnPrompt` when it goes on in a session, else `understandPrompt`. */
export type UnderstandAsk = Pick<
  BuildAsk,
  'resume' | 'refused' | 'cutOff' | 'replies' | 'timeLeftMs'
>;

/**
 * What the builder is asked first after a person handed the build back: `directionPrompt` when it goes on in a session,
 * else `directionFirstPrompt`. `last` as in `BuildAsk`.
 */
export type DirectionAsk = UnderstandAsk & Pick<BuildAsk, 'last'>;

/**
 * What the builder is asked: `buildOnPrompt` in the session that just looked for the cause or took in what a person decided,
 * `nextRoundPrompt` when it goes on in another, else `buildPrompt`.
 */
export type BuildAsk = {
  /** The session knows what is going on, and is to build now. */
  begins: boolean;
  /** The session to go on in; null starts a new one. */
  resume: string | null;
  /** The round with what is left to do: the one before this, or for a new session the last one that was checked. */
  last: BuildRound | null;
  /** Why its last report was not taken. */
  refused: string | null;
  /** An earlier call was stopped in the middle, so there may be half-done work. */
  cutOff: boolean;
  replies: string[];
  /** What is left of the time of this round, over all its calls. */
  timeLeftMs: number;
};

/** What the agent is asked that tidies up the change before the review. */
export type TidyAsk = {
  /** The builder's session; null starts a new one. */
  resume: string | null;
  /** An earlier call of it was stopped in the middle. */
  cutOff: boolean;
  /** What is left of `TIDY_MS`, over all its calls. */
  timeLeftMs: number;
};

type TidySteps = {
  /** Whether the person wants it, by the setting of this moment. */
  wanted: (build: Build) => Promise<boolean>;
  run: (
    build: Build,
    ask: TidyAsk,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  /** `tidyLeft`; within a few seconds while the build is being stopped. Null when it cannot be told. */
  left: (build: Build, signal: AbortSignal) => Promise<TidyLeft[] | null>;
  /** How many files differ between what the last check held for and now. */
  files: (build: Build, signal: AbortSignal) => Promise<number>;
  /** `setAside`: it changes nothing in the task. */
  aside: (
    build: Build,
    signal: AbortSignal,
  ) => Promise<Tidy['aside'] | NotAside>;
  /** `putBack`, once what `aside` gave is saved. */
  back: (build: Build, signal: AbortSignal) => Promise<boolean>;
};

/** What `readReview` holds a review against. */
export type ReviewWorld = Omit<
  Parameters<typeof readReview>[1],
  'criteria' | 'round'
>;

/**
 * What the pipeline has done for it. A step that throws is a failure of this computer: the build waits. A step with
 * a signal must end when that aborts. It may then reject or resolve: what it resolves with is not believed, but for a
 * task that was made, a setup that ended well and a report that can be read.
 */
export interface PipelineSteps {
  /** `BuildStore.save`: gives the build back as it is kept. */
  save: (build: Build) => Promise<Build>;
  /** `BuildStore.get`: a person can end the build while a step runs. */
  kept: (id: string) => Build | null;
  now: () => number;

  /**
   * The task that was made for this very build, when Shellie stopped before that was saved. Only one whose making was
   * finished, and never a person's.
   */
  findTask: (build: Build) => Promise<string | null>;
  makeTask: (
    build: Build,
    signal: AbortSignal,
  ) => Promise<
    { ok: true; taskId: string } | Extract<Done, { ok: false }> | Taken
  >;
  /**
   * Waits until the setup has ended with its commands, for at most `SETUP_MAX_MS` with `Build.setupMs`. One that
   * ended with an earlier Shellie it runs again. `tookMs`: how long it was waited for this setup in all.
   */
  setupDone: (
    build: Build,
    signal: AbortSignal,
  ) => Promise<Done & { tookMs?: number }>;
  /** Whether the item was started for this build already. */
  isStarted: (build: Build) => Promise<boolean>;
  /** It MUST look first whether the item is still held for this build, and else answer `taken`. */
  startItem: (build: Build) => Promise<Done | Taken>;
  /** `baselineOf`. Asked before every round: later ones only add what came into the task since. */
  baseline: (
    build: Build,
    signal: AbortSignal,
  ) => Promise<Pick<Build, 'baseline' | 'before'>>;
  /** The ways of working the task was given, as the reports name them. None when they cannot be read. */
  ideas: (build: Build) => Promise<BuildIdea[]>;
  /** Another agent looks at the log of the running app first. Left out: it never does. */
  look?: {
    wanted: (build: Build) => Promise<boolean>;
    run: (
      build: Build,
      heard: Heard,
      signal: AbortSignal,
      asked: (ask: LookedAsk) => void,
    ) => Promise<AgentEnd>;
  };
  /** The builder looks for the cause and makes a plan, in the session it then builds in. */
  understand: (
    build: Build,
    ask: UnderstandAsk,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  /** The builder writes down what a person decided (`owesDirection`) and makes a new plan, in the session they were in. */
  direct: (
    build: Build,
    ask: DirectionAsk,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  build: (
    build: Build,
    ask: BuildAsk,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  /** `checkRound`. */
  check: (build: Build, signal: AbortSignal) => Promise<CheckOutcome[]>;
  /** `isAsChecked`. */
  unchanged: (build: Build, signal: AbortSignal) => Promise<boolean>;
  reviewWorld: (build: Build, signal: AbortSignal) => Promise<ReviewWorld>;
  /** Always a new session. `BuildRound.reviewRefused` tells why the one before it was not taken. */
  review: (
    build: Build,
    world: ReviewWorld,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  tidy: TidySteps;
  /** What a person did in the task since it was as in `left`, for when they hand the build back (`sinceLeft`). */
  since: (
    build: Build,
    left: TidyLeft[] | null,
    signal: AbortSignal,
  ) => Promise<SinceLeft>;
}

/** What the caller aborts with, as the signal's reason. Without one the build was paused. */
export type StopFor = 'paused' | 'restart';

/** One call of `advance`. `build` is always the build as it was last saved. */
type Run = {
  build: Build;
  readonly steps: PipelineSteps;
  readonly signal: AbortSignal;
  /** Whether an open round may have been left in the middle: so it is for any this call did not begin itself. */
  cutOff: boolean;
  /** The task this call made or found: a person who ended the build meanwhile must know of it. */
  made: string | null;
};

/** How long the builder may work on one round, over all its calls. */
export const BUILD_ROUND_MS = 90 * 60_000;
/** How long it may look for the cause before that, over all its calls in a round. */
export const UNDERSTAND_MS = 30 * 60_000;
/** How long it may take to write down what a person decided, over all its calls for one time they had the build. */
export const DIRECTION_MS = 10 * 60_000;
/** How long one review may take. */
export const REVIEW_MS = 20 * 60_000;
/** How long the agent may tidy up its change, over all its calls. */
export const TIDY_MS = 20 * 60_000;
/** After so many failed calls in a session, a new one is begun: the old one may be what is wrong. */
const FAILED_RESUMES = 2;
/** After so many failures in a row at one step, a person is asked. */
const FAILURES = 3;
/** A limit that ended this many calls of one step, each time unused when the call began, is too small for the item. */
const FULL_LIMITS = 2;

/**
 * Takes a build as far as it goes by itself: to ready, stuck, failed or let go, or to where it has to wait. Called
 * again on a build that waited, or was cut off, it goes on at that step.
 *
 * `failed` means the task could not be set up, before any code: the caller removes the task and gives the item back.
 * `let-go` means a person has the item: the caller removes the task the bot made, when there is one.
 * When a person ended the build meanwhile, it stops without a word and gives the build as that person left it, with
 * `taskId` also when the store does not know that task yet.
 *
 * What fails three times in a row waits for a person; `goOn` is their word. Until then the caller tries again by
 * itself, after a while. `BuildStore.reopen` is a person's Try again.
 */
export async function advance(
  build: Build,
  steps: PipelineSteps,
  signal: AbortSignal,
): Promise<Build> {
  if (!holdsLane(build)) return build;
  const run: Run = { build, steps, signal, cutOff: true, made: null };
  try {
    if (!signal.aborted)
      await save(run, { state: 'running', waitsFor: null, reason: null });
    while (run.build.state === 'running') {
      signal.throwIfAborted();
      await nextStep(run);
    }
    return run.build;
  } catch (e) {
    return stopped(run, e);
  }
}

/** The one thing to do next, told from what was saved and from nothing else. */
async function nextStep(run: Run): Promise<void> {
  const b = run.build;
  if (b.step === 'task') {
    if (b.taskId === null) return makeTask(run);
    if (!b.setUp) return setUp(run);
    if (!b.started && !b.practising) return startItem(run);
    return takeBaseline(run);
  }
  const round = b.rounds.at(-1);
  if (b.step === 'build') {
    if (!round || round.endedAt !== null) return beginRound(run);
    if (round.report) return check(run);
    if (owesDirection(b)) return direct(run);
    if (!looksFirst(b)) return buildRound(run);
    return (await wantsLook(run)) ? lookAround(run) : understand(run);
  }
  if (round?.review) return finish(run, round.review);
  switch (openTidy(b)?.at) {
    case 'working':
      return tidyUp(run);
    case 'check':
      return checkTidied(run);
    case 'back':
      return goBack(run);
    default:
      return (await wantsTidy(run)) ? beginTidy(run) : review(run);
  }
}

// Saving

async function save(run: Run, change: Partial<Build>): Promise<void> {
  run.build = await run.steps.save({ ...run.build, ...change });
}

const nowOf = (run: Run): string => new Date(run.steps.now()).toISOString();

const lastRound = (run: Run): BuildRound => {
  const round = run.build.rounds.at(-1);
  if (!round) throw new Error('This build has no round yet.');
  return round;
};

/** Saves a change of the last round, with one of the build in the same write. */
const saveRound = (
  run: Run,
  round: Partial<BuildRound>,
  change: Partial<Build> = {},
): Promise<void> =>
  save(run, {
    ...change,
    rounds: run.build.rounds.with(-1, { ...lastRound(run), ...round }),
  });

/** What a step that went well clears: the next one starts with a clean slate. */
const MOVED = { failures: null, fullLimits: 0 } as const;

// Endings

/** Where a step that threw leaves the build: with the person who ended it, or waiting. */
async function stopped(run: Run, e: unknown): Promise<Build> {
  const ended = (): Build | null => {
    const kept = run.steps.kept(run.build.id);
    return kept && !holdsLane(kept)
      ? { ...kept, taskId: kept.taskId ?? run.made }
      : null;
  };
  const waits: Partial<Build> = run.signal.aborted
    ? {
        state: 'waiting',
        waitsFor: run.signal.reason === 'restart' ? 'restart' : 'paused',
        reason: null,
      }
    : failed(run, errorMessage(e));
  const already = ended();
  if (already) return already;
  try {
    await save(run, waits);
    return run.build;
  } catch {
    // Not saved, as on a full disk: what was saved before is where the next call goes on.
    return ended() ?? { ...run.build, ...waits };
  }
}

/** What a failure makes of the build: it waits to be tried again, and in the end for a person. Never stuck. */
function failed(run: Run, reason: string): Partial<Build> {
  const before = run.build.failures;
  const count = (before?.count ?? 0) + 1;
  return {
    state: 'waiting',
    waitsFor: count < FAILURES ? 'computer' : 'person',
    reason,
    failures: { count, since: before?.since ?? nowOf(run) },
    fullLimits: 0,
  };
}

/** Right before what cannot be taken back, and before every agent call: nobody stopped the build or ended it. */
function stillGoing(run: Run): void {
  run.signal.throwIfAborted();
  const kept = run.steps.kept(run.build.id);
  // `stopped` gives the build as that person left it.
  if (kept && !holdsLane(kept)) throw new Error('This build has ended.');
}

const wait = (run: Run, why: Partial<Build>): Promise<void> =>
  save(run, { ...why, state: 'waiting' });

const over = (
  run: Run,
  state: 'failed' | 'let-go',
  reason: string,
): Promise<void> => save(run, { ...MOVED, state, reason, endedAt: nowOf(run) });

/** The build cannot go on without a person. `round` is what is still to be kept of the last round. */
const stuck = (
  run: Run,
  why: { reason: string; question: string | null },
  round: Partial<BuildRound> = {},
  change: Partial<Build> = {},
): Promise<void> => {
  const at = nowOf(run);
  return saveRound(
    run,
    { ...round, endedAt: lastRound(run).endedAt ?? at },
    {
      ...MOVED,
      ...change,
      state: 'stuck',
      stuck: {
        reason: clip(why.reason, BUILD_LIMITS.reason),
        question: why.question,
      },
      endedAt: at,
    },
  );
};

/** A limit ended an agent call. */
function limited(run: Run, unused: boolean): Promise<void> {
  const fullLimits = unused ? run.build.fullLimits + 1 : 0;
  if (fullLimits < FULL_LIMITS)
    return wait(run, { waitsFor: 'limit', fullLimits });
  return stuck(
    run,
    {
      reason: `${run.build.step === 'review' ? 'The review' : 'Building'} used up a whole limit twice and was not done. This item is too big for the limit.`,
      question: null,
    },
    {},
    // Try again gives the call for a direction all of its time again.
    owesDirection(run.build) ? steered(run, { askedMs: 0 }) : {},
  );
}

// Step 2: the task

async function makeTask(run: Run): Promise<void> {
  const found = await run.steps.findTask(run.build);
  if (found !== null) {
    run.made = found;
    return save(run, { ...MOVED, taskId: found });
  }
  stillGoing(run);
  const made = await run.steps.makeTask(run.build, run.signal);
  if (made.ok) {
    run.made = made.taskId;
    return save(run, { ...MOVED, taskId: made.taskId });
  }
  run.signal.throwIfAborted();
  return over(run, 'taken' in made ? 'let-go' : 'failed', made.reason);
}

async function setUp(run: Run): Promise<void> {
  const done = await run.steps.setupDone(run.build, run.signal);
  const took = done.tookMs === undefined ? {} : { setupMs: done.tookMs };
  if (done.ok) return save(run, { ...MOVED, ...took, setUp: true });
  if (run.signal.aborted && done.tookMs !== undefined) await save(run, took);
  // Stopped waiting is no failed setup.
  run.signal.throwIfAborted();
  return over(run, 'failed', done.reason);
}

async function startItem(run: Run): Promise<void> {
  const started = { ...MOVED, started: true };
  if (await run.steps.isStarted(run.build)) return save(run, started);
  stillGoing(run);
  const done = await run.steps.startItem(run.build);
  if (done.ok) return save(run, started);
  if ('taken' in done) return over(run, 'let-go', done.reason);
  throw new Error(done.reason);
}

/** Saved together with the step to building, so it is never taken on code the builder changed. */
const takeBaseline = (run: Run): Promise<void> => {
  const from = run.steps.now();
  return withBaseline(run, (taken) =>
    save(run, {
      ...MOVED,
      ...taken,
      beforeMs: Math.max(0, run.steps.now() - from),
      step: 'build',
    }),
  );
};

/** Goes on with the tests from before the change. When they cannot be run here, the build waits. */
async function withBaseline(
  run: Run,
  next: (taken: Pick<Build, 'baseline' | 'before'>) => Promise<void>,
): Promise<void> {
  const taken = await run.steps.baseline(run.build, run.signal);
  run.signal.throwIfAborted();
  const notRun = taken.baseline.find((t) => t.result === 'not-run');
  if (!notRun) return next(taken);
  const reason = `The tests of ${notRun.repo} could not be run here: ${notRun.output}`;
  if (!notRun.person) throw new Error(reason);
  return wait(run, { waitsFor: 'person', reason });
}

// Step 3: build and test

/** A new round, in the session of the one before it; or stuck, when there were enough. */
async function beginRound(run: Run): Promise<void> {
  const { rounds, roundsBefore } = run.build;
  const last = rounds.at(-1);
  const these = rounds.slice(roundsBefore);
  if (last && these.length >= roundsOf(run.build))
    return stuck(run, {
      reason: `Not done after ${these.length} rounds. ${whatFailed(last)}`,
      question: questionOf(these),
    });
  const round: BuildRound = {
    session: last?.session ?? null,
    startedAt: nowOf(run),
    endedAt: null,
    tokens: 0,
    eur: 0,
    reviewTokens: 0,
    reviewEur: 0,
    report: null,
    refused: null,
    usedUp: null,
    workedMs: 0,
    reviewMs: 0,
    callAt: null,
    failedResumes: 0,
    recheck: false,
    checks: [],
    review: null,
    reviewSession: null,
    reviewRefused: null,
  };
  const begin = (taken: Partial<Build>): Promise<void> => {
    // What a person was at in between is not cut off.
    run.cutOff = last?.usedUp === 'time' && !owesDirection(run.build);
    return save(run, { ...MOVED, ...taken, rounds: [...rounds, round] });
  };
  // The first round begins right after the baseline.
  return last ? withBaseline(run, begin) : begin({});
}

/** The latest question of a review, else of the builder. */
function questionOf(rounds: BuildRound[]): string | null {
  const asked = rounds.findLast((r) => r.review?.question)?.review?.question;
  if (asked) return asked;
  const said = rounds.findLast((r) => r.report?.result === 'stuck')?.report;
  return said?.result === 'stuck' ? said.question : null;
}

/** What kept a round from being the last one. */
function whatFailed(r: BuildRound): string {
  if (r.usedUp === 'time')
    return 'The builder was not done in the time it has.';
  if (r.usedUp === 'refused')
    return `The builder's report was not taken: ${r.refused}`;
  const says = [
    ...failedChecks(r).map((c) =>
      c.what === 'clean'
        ? `${c.repo}: these files are not committed, and some may be a person's: ${listed(c.files)}.`
        : `${c.repo}: ${c.says}`,
    ),
    ...(r.review ? mustFix(r.review) : []).map((f) =>
      f.criterion === null
        ? `${f.file}: ${f.says}`
        : `Criterion ${f.criterion} is not met: ${f.says}`,
    ),
  ];
  return says.join(' ');
}

// Before the first change: the builder looks for the cause and makes a plan

/** Once per build, before its first round builds; a build from before there was such a step goes on without it. */
function looksFirst(b: Build): boolean {
  if (b.understanding) return isUnderstanding(b);
  const [round, ...later] = b.rounds;
  return later.length === 0 && round.session === null && round.workedMs === 0;
}

/** Once, before anything else of the first round. Whether it may is not worth a failure. */
async function wantsLook(run: Run): Promise<boolean> {
  const { look } = run.steps;
  if (!look || run.build.looked || run.build.understanding) return false;
  const may = await look.wanted(run.build).catch(() => false);
  run.signal.throwIfAborted();
  return may;
}

/** Whatever it comes to, the build goes on: only a limit and a stop hold it up. */
async function lookAround(run: Run): Promise<void> {
  const { look } = run.steps;
  if (!look) return;
  const asks: LookedAsk[] = [];
  const clock = clockOf(run, LOOK_MS);
  let end: AgentEnd;
  end = await callAgent(
    run,
    'look',
    // The builder does not go on in its session: it would have the log then.
    () => ({}),
    (heard, signal) =>
      look.run(run.build, clock.listen(heard), signal, (a) => asks.push(a)),
  );
  await saveRound(run, { callAt: null });
  if (end.end !== 'report') run.signal.throwIfAborted();
  if (end.end === 'session-gone')
    end = { end: 'failed', reason: 'The agent did not start.' };
  if (end.end === 'limit' || end.end === 'no-room') return otherEnd(run, end);
  const over = (looked: Partial<Looked> & Pick<Looked, 'came'>) => {
    run.cutOff = false;
    return save(run, {
      ...MOVED,
      looked: { found: null, why: null, asks, at: nowOf(run), ...looked },
    });
  };
  if (end.end === 'timeout') return over({ came: 'time' });
  if (end.end === 'failed')
    return over({ came: 'failed', why: clip(end.reason, BUILD_LIMITS.reason) });
  const read = readFound(end.text);
  if (!read) {
    // One that was stopped had no time for its last word.
    run.signal.throwIfAborted();
    return over({ came: 'failed', why: 'Its report could not be read.' });
  }
  return over({ came: read.found ? 'found' : 'nothing', found: read.found });
}

const NOT_KNOWN: Understanding = {
  at: 'working',
  came: null,
  round: 0,
  refused: null,
  cause: null,
  saw: [],
  plan: [],
};

async function understand(run: Run): Promise<void> {
  if (!run.build.understanding) {
    const ideas = await run.steps.ideas(run.build);
    run.signal.throwIfAborted();
    await save(run, { ideas, understanding: NOT_KNOWN });
  }
  const { understandMs = 0 } = lastRound(run);
  if (understandMs >= UNDERSTAND_MS) return buildAnyway(run, 'time');
  return askBuilder(run, {
    call: (resume) => callToUnderstand(run, resume),
    take: (text) => takeUnderstanding(run, text),
    late: () => buildAnyway(run, 'time'),
  });
}

/** Asks the builder in its session, or in a new one when that is gone or keeps failing, and takes what comes of it. */
async function askBuilder(
  run: Run,
  o: {
    /** `isLost`: it is asked in a new session in the place of another. */
    call: (resume: string | null, isLost: boolean) => Promise<AgentEnd>;
    take: (text: string) => Promise<void>;
    /** Its time was over. */
    late: () => Promise<void>;
  },
): Promise<void> {
  const { session, failedResumes } = lastRound(run);
  const anew = session !== null && failedResumes >= FAILED_RESUMES;
  let resumed = !anew && session !== null;
  let end = await o.call(anew ? null : session, anew);
  if (end.end === 'session-gone' && !run.signal.aborted) {
    resumed = false;
    end = await o.call(null, true);
  }
  if (end.end !== 'report') run.signal.throwIfAborted();
  switch (end.end) {
    case 'report':
      run.cutOff = false;
      return o.take(end.text);
    case 'timeout':
      return o.late();
    case 'failed':
      return saveRound(
        run,
        resumed ? { failedResumes: failedResumes + 1 } : {},
        failed(run, end.reason),
      );
    default:
      return otherEnd(run, end);
  }
}

/** It is over, and the same round goes on to build. What looking for the cause came to before stays. */
const understood = (
  run: Run,
  found: Partial<Understanding> & Pick<Understanding, 'came'>,
  change: Partial<Build> = {},
): Promise<void> => {
  run.cutOff = false;
  return saveRound(
    run,
    { failedResumes: 0 },
    {
      ...MOVED,
      ...change,
      understanding: {
        ...(run.build.understanding ?? NOT_KNOWN),
        ...found,
        came: run.build.understanding?.came ?? found.came,
        at: 'over',
        round: run.build.rounds.length,
        refused: null,
      },
    },
  );
};
/** Looking came to nothing: that is no reason not to build. */
const buildAnyway = (
  run: Run,
  came: 'time' | 'refused',
  change: Partial<Build> = {},
): Promise<void> => understood(run, { came }, change);

async function takeUnderstanding(run: Run, text: string): Promise<void> {
  const { repositories, ideas = [], understanding = NOT_KNOWN } = run.build;
  const found = readUnderstanding(text, repositories, ideas);
  if ('failed' in found) {
    // An agent that was stopped had no time to write a good one.
    run.signal.throwIfAborted();
    if (understanding.refused !== null) return buildAnyway(run, 'refused');
    return saveRound(
      run,
      { failedResumes: 0 },
      {
        fullLimits: 0,
        understanding: { ...understanding, refused: found.failed },
      },
    );
  }
  if (found.result === 'stuck')
    return stuck(
      run,
      found,
      { report: found, failedResumes: 0 },
      { understanding: { ...understanding, refused: null } },
    );
  const { cause, saw, plan } = found;
  return understood(run, { came: 'understood', cause, saw, plan });
}

async function callToUnderstand(
  run: Run,
  resume: string | null,
): Promise<AgentEnd> {
  const { understandMs = 0 } = lastRound(run);
  const ask: UnderstandAsk = {
    resume,
    refused: run.build.understanding?.refused ?? null,
    cutOff: run.cutOff,
    replies: run.build.replies,
    timeLeftMs: Math.max(0, UNDERSTAND_MS - understandMs),
  };
  const clock = clockOf(run, ask.timeLeftMs);
  const end = await callAgent(
    run,
    'understand',
    (session) =>
      resume === null ? { session, failedResumes: 0 } : { session },
    (heard, signal) =>
      run.steps.understand(run.build, ask, clock.listen(heard), signal),
  );
  await saveRound(run, {
    understandMs: understandMs + clock.worked(end),
    callAt: null,
  });
  return end;
}

// After a hand back: the builder writes down what the person decided and makes a new plan

const steerOf = (run: Run): Steer => {
  const steer = owesDirection(run.build);
  if (!steer) throw new Error('Nobody steered this build.');
  return steer;
};
/** What a save changes of the time that is asked about, for one with more of the build in it. */
const steered = (run: Run, change: Partial<Steer>): Pick<Build, 'steers'> => {
  const steer = steerOf(run);
  return {
    steers: run.build.steers?.map((s) =>
      s === steer ? { ...s, ...change } : s,
    ),
  };
};
/** It is over, for the times before it too, and is not asked again. `refused`: why it came to nothing. */
const told = (
  run: Run,
  direction: string | null,
  refused: string | null = null,
): Pick<Build, 'steers'> => {
  const last = steerOf(run);
  const owed = directionsOwed(run.build);
  return {
    steers: run.build.steers?.map((s) =>
      s === last
        ? { ...s, told: true, refused, direction }
        : owed.includes(s)
          ? { ...s, told: true, refused: null, askedMs: s.askedMs ?? 0 }
          : s,
    ),
  };
};

async function direct(run: Run): Promise<void> {
  // It was taken over before it was asked anything.
  if (!run.build.ideas) {
    const ideas = await run.steps.ideas(run.build);
    run.signal.throwIfAborted();
    await save(run, { ideas });
  }
  const late = () =>
    buildAnyway(run, 'time', told(run, null, 'It was not done in its time.'));
  if ((steerOf(run).askedMs ?? 0) >= DIRECTION_MS) return late();
  return askBuilder(run, {
    call: (resume, isLost) => callToDirect(run, resume, isLost || run.cutOff),
    take: (text) => takeDirection(run, text),
    late,
  });
}

async function takeDirection(run: Run, text: string): Promise<void> {
  const found = readDirection(text, run.build.ideas ?? []);
  if ('failed' in found) {
    // An agent that was stopped had no time to write a good one.
    run.signal.throwIfAborted();
    if (steerOf(run).refused !== null)
      return buildAnyway(run, 'refused', told(run, null, found.failed));
    return saveRound(
      run,
      { failedResumes: 0 },
      { fullLimits: 0, ...steered(run, { refused: found.failed }) },
    );
  }
  if (found.result === 'stuck')
    return stuck(
      run,
      found,
      { report: found, failedResumes: 0 },
      // It is asked again after Try again, with what was answered.
      steered(run, { refused: null, askedMs: 0 }),
    );
  return understood(
    run,
    { came: 'understood', plan: found.plan },
    told(run, found.direction),
  );
}

async function callToDirect(
  run: Run,
  resume: string | null,
  cutOff: boolean,
): Promise<AgentEnd> {
  const { understandMs = 0 } = lastRound(run);
  const { refused, askedMs = 0 } = steerOf(run);
  const ask: DirectionAsk = {
    resume,
    last: leftToDo(run, resume, refused),
    refused,
    cutOff,
    replies: run.build.replies,
    timeLeftMs: Math.max(0, DIRECTION_MS - askedMs),
  };
  const clock = clockOf(run, ask.timeLeftMs);
  const end = await callAgent(
    run,
    'understand',
    (session) =>
      resume === null ? { session, failedResumes: 0 } : { session },
    (heard, signal) =>
      run.steps.direct(run.build, ask, clock.listen(heard), signal),
  );
  const worked = clock.worked(end);
  await saveRound(
    run,
    { understandMs: understandMs + worked, callAt: null },
    steered(run, { askedMs: askedMs + worked }),
  );
  return end;
}

async function buildRound(run: Run): Promise<void> {
  if (lastRound(run).workedMs >= BUILD_ROUND_MS) return timeOver(run);
  return askBuilder(run, {
    call: (resume, isLost) => callBuilder(run, resume, isLost || run.cutOff),
    take: (text) => takeBuildReport(run, text),
    late: () => timeOver(run),
  });
}

const timeOver = (run: Run): Promise<void> =>
  saveRound(run, { endedAt: nowOf(run), usedUp: 'time' }, { fullLimits: 0 });

/** The endings that are the same for a builder and a reviewer. */
function otherEnd(
  run: Run,
  end: Exclude<AgentEnd, { end: 'report' | 'timeout' | 'failed' }>,
): Promise<void> {
  switch (end.end) {
    case 'limit':
      return limited(run, end.unused);
    case 'no-room':
      return wait(run, { waitsFor: 'limit' });
    case 'session-gone':
      throw new Error('The agent did not start a new session.');
  }
}

/** The round with what is left to do, for a call in the last one: see `BuildAsk.last`. */
function leftToDo(
  run: Run,
  resume: string | null,
  refused: string | null,
): BuildRound | null {
  const earlier = run.build.rounds.slice(0, -1);
  const previous = earlier.at(-1) ?? null;
  // A new session knows nothing, so it gets what was last found, also when a round without a check came between.
  if (resume === null)
    return earlier.findLast((r) => r.checks.length > 0 || r.review) ?? previous;
  // A session that already went on with the last round is only told why its report was not taken.
  return refused === null ? previous : null;
}

async function callBuilder(
  run: Run,
  resume: string | null,
  cutOff: boolean,
): Promise<AgentEnd> {
  const { rounds, roundsBefore, replies } = run.build;
  const round = lastRound(run);
  const { understanding } = run.build;
  const ask: BuildAsk = {
    begins:
      resume !== null &&
      round.refused === null &&
      understanding?.at === 'over' &&
      understanding.round === rounds.length,
    resume,
    last: leftToDo(run, resume, round.refused),
    refused: round.refused ?? rounds.at(-2)?.refused ?? null,
    cutOff,
    replies:
      resume === null || rounds.length === roundsBefore + 1 ? replies : [],
    timeLeftMs: Math.max(0, BUILD_ROUND_MS - round.workedMs),
  };
  const clock = clockOf(run, ask.timeLeftMs);
  const end = await callAgent(
    run,
    'build',
    (session) =>
      resume === null ? { session, failedResumes: 0 } : { session },
    (heard, signal) =>
      run.steps.build(run.build, ask, clock.listen(heard), signal),
  );
  const worked = clock.worked(end);
  await saveRound(run, { workedMs: round.workedMs + worked, callAt: null });
  return end;
}

/** Measures what one call of an agent takes off the time it has, which is at most `leftMs`. */
function clockOf(run: Run, leftMs: number) {
  const { now } = run.steps;
  const since = now();
  let heardAt = since;
  let stoppedAt: number | null = null;
  const onStop = () => {
    stoppedAt = now();
  };
  run.signal.addEventListener('abort', onStop, { once: true });
  const noted =
    <T>(say: (x: T) => Promise<void>) =>
    (x: T): Promise<void> => {
      heardAt = now();
      return say(x);
    };
  return {
    listen: (heard: Heard): Heard => ({
      session: noted(heard.session),
      mark: noted(heard.mark),
      used: noted(heard.used),
    }),
    /**
     * Nothing for a call that failed or never began: that is not the item's doing. A call that seems to have taken
     * more than it was given did not: the computer slept meanwhile. Then it counts until it last said something, or
     * not at all when that is too long as well.
     */
    worked: (end: AgentEnd): number => {
      run.signal.removeEventListener('abort', onStop);
      if (end.end === 'timeout') return leftMs;
      const counts = end.end === 'report' || end.end === 'limit';
      if (!counts && stoppedAt === null) return 0;
      const took = (stoppedAt ?? now()) - since;
      const known = took <= leftMs ? took : heardAt - since;
      // A clock can be put back too.
      return known > 0 && known <= leftMs ? known : 0;
    },
  };
}

async function takeBuildReport(run: Run, text: string): Promise<void> {
  const { criteria, repositories, ideas } = run.build;
  const report = readBuildReport(
    text,
    criteria,
    repositories,
    ideas,
    openAsked(run.build)?.asks.length,
  );
  if ('failed' in report) {
    // An agent that was stopped had no time to write a good one.
    run.signal.throwIfAborted();
    return saveRound(
      run,
      {
        ...(lastRound(run).refused === null
          ? {}
          : { usedUp: 'refused', endedAt: nowOf(run) }),
        refused: report.failed,
        failedResumes: 0,
      },
      // It has not moved on: failures around such a report are still in a row.
      { fullLimits: 0 },
    );
  }
  const taken = { report, refused: null, failedResumes: 0 };
  return report.result === 'stuck'
    ? stuck(run, report, taken)
    : saveRound(run, taken, MOVED);
}

/** Shellie's own check. One that could not be done, or waits for a person, is not kept: it is done again. */
async function check(run: Run): Promise<void> {
  const from = run.steps.now();
  const checks = await run.steps.check(run.build, run.signal);
  run.signal.throwIfAborted();
  const notHere = uncheckedHere({ checks });
  if (notHere.length > 0) {
    const c = notHere.find((x) => x.test?.person) ?? notHere[0];
    const reason = `${c.repo}: ${c.says}`;
    if (!c.test?.person) throw new Error(reason);
    return wait(run, { waitsFor: 'person', reason });
  }
  const theirs = inTheWay({ ...lastRound(run), checks }, run.build.tidy);
  if (theirs) return wait(run, { waitsFor: 'person', reason: theirs });
  const done = {
    checks,
    recheck: false,
    checkMs: Math.max(0, run.steps.now() - from),
  };
  return failedChecks({ checks }).length > 0
    ? saveRound(run, { ...done, endedAt: nowOf(run) }, MOVED)
    : saveRound(run, done, { ...MOVED, step: 'review' });
}

/**
 * What a person left in the way of the build, in words; null when nothing. After a good check nobody but a person can
 * have left files or changed the branch: the builder had ended.
 */
function inTheWay(r: BuildRound, tidy?: Tidy): string | null {
  const whose = uncommitted(r);
  if (whose === 'left-alone' || (r.recheck && whose === 'builder')) {
    const files = failedChecks(r)
      .filter((c) => c.what === 'clean')
      .flatMap((c) => c.files.map((f) => `${c.repo}/${f}`));
    if (tidy && (tidy.stayed || tidy.aside.length > 0))
      return `These files are not committed: ${listed(files)}. The bot tidied up here, so they can be its own or somebody else's. Commit what is good and take the rest out of the task's folder.`;
    return `These files are not committed, and the bot did not make them: ${listed(files)}. Commit them or take them out of the task's folder.`;
  }
  const moved = failedChecks(r).filter(
    (c) => c.what === 'branch' || c.what === 'nested-git',
  );
  return r.recheck && moved.length > 0
    ? moved.map((c) => `${c.repo}: ${c.says}`).join(' ')
    : null;
}

function listed(files: string[]): string {
  const more = files.length - BUILD_LIMITS.files;
  return `${files.slice(0, BUILD_LIMITS.files).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

// Between the check and the review: the agent tidies up its change, once, when that is a rule in the brain

/** Before the first review of the build, and never a second time. */
const wantsTidy = async (run: Run): Promise<boolean> =>
  run.build.tidy === undefined &&
  run.build.rounds.every((r) => !r.review && r.reviewSession === null) &&
  (await run.steps.tidy.wanted(run.build));

const tidyOf = (run: Run): Tidy => {
  const tidy = openTidy(run.build);
  if (!tidy) throw new Error('Nothing is being tidied up.');
  return tidy;
};
/** What a save changes of it, for one with more of the build in it. */
const tidied = (run: Run, change: Partial<Tidy>): Pick<Build, 'tidy'> => ({
  tidy: { ...tidyOf(run), ...change },
});

const beginTidy = (run: Run): Promise<void> =>
  save(run, {
    tidy: {
      round: run.build.rounds.length,
      at: 'working',
      came: null,
      begun: false,
      workedMs: 0,
      left: null,
      shared: false,
      stayed: null,
      free: false,
      files: 0,
      aside: [],
    },
  });

/** Whether the task is as the tidying up left it, or as it was checked when no call of it is known to have ended. */
async function asLeft(run: Run): Promise<boolean> {
  const { left } = tidyOf(run);
  if (left === null) return asChecked(run);
  const now = await run.steps.tidy.left(run.build, run.signal);
  run.signal.throwIfAborted();
  return isDeepStrictEqual(now, left);
}

async function tidyUp(run: Run): Promise<void> {
  const { workedMs, begun, shared } = tidyOf(run);
  // It may be no rule any more by now.
  if (!begun && !(await run.steps.tidy.wanted(run.build)))
    return save(run, { tidy: undefined });
  if (workedMs >= TIDY_MS) return undoTidy(run, 'time');
  // It begins from what was checked, also when that waited for a limit.
  if (!begun && !(await asChecked(run)))
    return checkAgain(run, { tidy: undefined });
  // What came while it stood still may be a person's. It goes on, but from here on nothing is put back.
  if (begun && !shared && !(await asLeft(run)))
    await save(run, tidied(run, { shared: true }));
  let end = await callTidier(run, lastRound(run).session, begun);
  if (end.end === 'session-gone' && !run.signal.aborted)
    end = await callTidier(run, null, begun);
  if (end.end !== 'report') run.signal.throwIfAborted();
  switch (end.end) {
    case 'report': {
      const { report } = lastRound(run);
      const theirs = readTidyReport(end.text, run.build.repositories);
      if (theirs === null) {
        run.signal.throwIfAborted();
        return undoTidy(run, 'failed');
      }
      return saveRound(
        run,
        report
          ? {
              report: {
                ...report,
                leftAlone: [...report.leftAlone, ...theirs],
              },
            }
          : {},
        tidied(run, { at: 'check' }),
      );
    }
    case 'no-room':
      return wait(run, {
        waitsFor: 'limit',
        ...tidied(run, { begun }),
      });
    case 'timeout':
      return undoTidy(run, 'time');
    // Not waited for: the review waits for the limit just as well, and half a tidying up is worth nothing.
    case 'limit':
      return undoTidy(run, 'limit');
    default:
      return undoTidy(run, 'failed');
  }
}

async function callTidier(
  run: Run,
  resume: string | null,
  cutOff: boolean,
): Promise<AgentEnd> {
  const { workedMs } = tidyOf(run);
  const ask = {
    resume,
    cutOff,
    timeLeftMs: Math.max(0, TIDY_MS - workedMs),
  };
  // Until the call has ended nobody knows what is whose.
  await save(run, tidied(run, { begun: true, left: null }));
  const clock = clockOf(run, ask.timeLeftMs);
  const end = await callAgent(
    run,
    'tidy',
    (session) => ({ session }),
    (heard, signal) =>
      run.steps.tidy.run(run.build, ask, clock.listen(heard), signal),
  );
  const worked = clock.worked(end);
  const left = await run.steps.tidy.left(run.build, run.signal);
  await saveRound(
    run,
    { callAt: null },
    tidied(run, { workedMs: workedMs + worked, left }),
  );
  return end;
}

const undoTidy = (
  run: Run,
  came: NonNullable<Tidy['came']>,
  round: Partial<BuildRound> = {},
): Promise<void> => saveRound(run, round, tidied(run, { at: 'back', came }));

/** Shellie's own check of what was tidied, in full. The build is never worse off for it: what fails goes back. */
async function checkTidied(run: Run): Promise<void> {
  if (await asChecked(run))
    return save(run, tidied(run, { at: 'over', came: 'nothing' }));
  const from = run.steps.now();
  const checks = await run.steps.check(run.build, run.signal);
  run.signal.throwIfAborted();
  const round = lastRound(run);
  const theirs = inTheWay({ ...round, checks });
  if (theirs) return wait(run, { waitsFor: 'person', reason: theirs });
  const bad = failedChecks({ checks });
  if (bad.length > 0 || uncheckedHere({ checks }).length > 0)
    return undoTidy(
      run,
      bad.some((c) => c.what === 'tests') ? 'tests' : 'check',
      { checks: withWritten(round.checks, checks) },
    );
  const files = await run.steps.tidy.files(run.build, run.signal);
  run.signal.throwIfAborted();
  return saveRound(
    run,
    {
      checks,
      checkMs: (round.checkMs ?? 0) + Math.max(0, run.steps.now() - from),
    },
    {
      ...MOVED,
      ...tidied(run, {
        at: 'over',
        came: files > 0 ? 'tidied' : 'nothing',
        files,
      }),
    },
  );
}

/** The good checks, with what the tests of a later run left: that is not the agent's either. */
const withWritten = (
  good: CheckOutcome[],
  later: CheckOutcome[],
): CheckOutcome[] =>
  good.map((c) => {
    const wrote = later.flatMap((x) =>
      c.test && x.test?.repoId === c.test.repoId ? x.wrote : [],
    );
    return wrote.length > 0 ? { ...c, wrote: [...c.wrote, ...wrote] } : c;
  });

/** To exactly the commits that were checked. With a person's work in between, what is there is checked instead. */
async function goBack(run: Run): Promise<void> {
  if (await asChecked(run))
    return save(run, { ...MOVED, ...tidied(run, { at: 'over' }) });
  const stay = ({ why, whole }: NotAside) =>
    checkAgain(run, {
      ...MOVED,
      ...tidied(run, { at: 'over', stayed: why, free: whole }),
    });
  const person = {
    why: 'somebody may have worked here meanwhile',
    whole: false,
  };
  if (tidyOf(run).shared) return stay(person);
  if (tidyOf(run).aside.length === 0) {
    const aside = await run.steps.tidy.aside(run.build, run.signal);
    run.signal.throwIfAborted();
    if ('why' in aside) return stay(aside);
    // Before the first file is touched: it says where everything is, also to a Shellie that starts again.
    await save(run, tidied(run, { aside }));
  }
  const isBack = await run.steps.tidy.back(run.build, run.signal);
  run.signal.throwIfAborted();
  return isBack
    ? save(run, { ...MOVED, ...tidied(run, { at: 'over' }) })
    : stay(person);
}

// Step 4: review

/** Whether what was checked is still what is there. A person can commit or leave files at any moment. */
async function asChecked(run: Run): Promise<boolean> {
  const same = await run.steps.unchanged(run.build, run.signal);
  run.signal.throwIfAborted();
  return same;
}

/** Back to the check, for the same round. A review of what was there before is no longer worth anything. */
const checkAgain = (run: Run, change: Partial<Build> = {}): Promise<void> =>
  saveRound(
    run,
    { recheck: true, review: null, reviewRefused: null },
    { ...change, step: 'build' },
  );

async function review(run: Run): Promise<void> {
  if (!(await asChecked(run))) return checkAgain(run);
  const world = await run.steps.reviewWorld(run.build, run.signal);
  run.signal.throwIfAborted();
  const { reviewMs } = lastRound(run);
  const clock = clockOf(run, REVIEW_MS);
  const end = await callAgent(
    run,
    'review',
    (id) => ({ reviewSession: id }),
    (heard, signal) =>
      run.steps.review(run.build, world, clock.listen(heard), signal),
  );
  const worked = clock.worked(end);
  await saveRound(run, { reviewMs: reviewMs + worked, callAt: null });
  if (end.end !== 'report') run.signal.throwIfAborted();
  switch (end.end) {
    case 'report':
      return takeReview(run, end.text, world);
    case 'timeout':
      throw new Error('The review was not done in the time it has.');
    case 'failed':
      throw new Error(end.reason);
    default:
      return otherEnd(run, end);
  }
}

async function takeReview(
  run: Run,
  text: string,
  world: ReviewWorld,
): Promise<void> {
  const { criteria, rounds } = run.build;
  const found = readReview(text, { ...world, criteria, round: rounds.length });
  if (!('failed' in found))
    return saveRound(run, { review: found, reviewRefused: null }, MOVED);
  run.signal.throwIfAborted();
  if (lastRound(run).reviewRefused === null)
    return saveRound(run, { reviewRefused: found.failed }, { fullLimits: 0 });
  // The next try starts afresh, with two reviewers again.
  return saveRound(
    run,
    { reviewRefused: null },
    failed(run, `Two reviews were not taken. The last one: ${found.failed}`),
  );
}

/** What a review comes to: another round, or ready. Opening the pull request is for a person's press. */
async function finish(run: Run, found: ReviewReport): Promise<void> {
  if (mustFix(found).length > 0)
    return saveRound(run, { endedAt: nowOf(run) }, { step: 'build' });
  if (!(await asChecked(run))) return checkAgain(run);
  const at = nowOf(run);
  return saveRound(
    run,
    { endedAt: at },
    { ...MOVED, step: 'pull-request', state: 'ready', endedAt: at },
  );
}

// An agent call

/** An agent that said nothing for so long did not work: the computer slept, or the agent hung. */
const QUIET_MS = 10 * 60_000;

/** The round's stretches of work with those of a call that begins now, as they are each time it is asked. */
function stretchesOf(run: Run): () => Pick<BuildRound, 'stretches'> {
  const before = lastRound(run).stretches ?? [];
  const mine: [number, number][] = [];
  let from = run.steps.now();
  let last = from;
  return () => {
    const now = run.steps.now();
    // A clock can be put back too.
    if (now - last >= QUIET_MS || now < last) from = now;
    else if (now > from) {
      if (mine.at(-1)?.[0] === from) mine.pop();
      mine.push([from, now]);
    }
    last = now;
    return { stretches: [...before, ...mine] };
  };
}

/**
 * Runs an agent and saves its session and what it used as it tells them. When that cannot be saved, as after a person
 * ended the build, the agent is stopped and this throws. An agent that throws has failed.
 */
async function callAgent(
  run: Run,
  /** The part of the round it does. The look at the log is another agent, whose context is not measured. */
  part: PeakPart | 'look',
  /** Where the round keeps the session. */
  sessionIn: (id: string) => Partial<BuildRound>,
  begin: (heard: Heard, signal: AbortSignal) => Promise<AgentEnd>,
): Promise<AgentEnd> {
  stillGoing(run);
  await saveRound(run, { callAt: nowOf(run) });
  const { tokens, eur, reviewTokens, reviewEur, peaks } = lastRound(run);
  const plus = (was: number | null, more: number | null) =>
    was === null || more === null ? null : was + more;
  const stop = new AbortController();
  let saving = Promise.resolve();
  let ended = false;
  let lost: { error: unknown } | null = null;
  const keep = (round: Partial<BuildRound>): Promise<void> => {
    if (ended) return Promise.resolve();
    saving = saving.then(async () => {
      if (lost) return;
      try {
        await saveRound(run, round);
      } catch (error) {
        lost = { error };
        stop.abort();
      }
    });
    return saving;
  };
  // The hours of a build that costs something come from the agent itself.
  const worked = isUnbilled(run.build) ? stretchesOf(run) : () => ({});
  const heard: Heard = {
    session: (id) => keep({ ...sessionIn(id), ...worked() }),
    mark: (mark) => keep({ mark }),
    used: (u) =>
      keep({
        ...worked(),
        tokens: tokens + u.tokens,
        eur: plus(eur, u.eur),
        ...(u.peak && part !== 'look'
          ? {
              peaks: {
                ...peaks,
                [part]: Math.max(peaks?.[part] ?? 0, u.peak),
              },
            }
          : {}),
        ...(part === 'review'
          ? {
              reviewTokens: reviewTokens + u.tokens,
              reviewEur: plus(reviewEur, u.eur),
            }
          : {}),
      }),
  };
  const end = await begin(
    heard,
    AbortSignal.any([run.signal, stop.signal]),
  ).catch((e: unknown): AgentEnd => ({
    end: 'failed',
    reason: errorMessage(e),
  }));
  if (isUnbilled(run.build)) await keep(worked());
  ended = true;
  await saving;
  // Read through a function: the compiler does not see that `keep` sets it.
  const failure = ((): { error: unknown } | null => lost)();
  if (failure) throw failure.error;
  return end;
}
