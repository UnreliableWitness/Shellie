import {
  BUILD_LIMITS,
  failedChecks,
  holdsLane,
  MAX_BUILD_ROUNDS,
  mustFix,
  uncheckedHere,
  uncommitted,
  type Build,
  type BuildRound,
  type CheckOutcome,
} from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import { clip } from '../../../shared/text';
import { readBuildReport, readReview } from './buildReport';

/** How a step ended, with the reason in plain words when it did not end well. */
export type Done = { ok: true } | { ok: false; reason: string };
/** The item is somebody else's by now: the bot lets go of it. */
export type Taken = { ok: false; taken: true; reason: string };

/** How an agent call ended. When the signal aborted, what it says is only looked at for `report`. */
export type AgentEnd =
  /** It ended by itself. `text` is its report file, empty when it wrote none. */
  | { end: 'report'; text: string }
  /** The session it had to go on in is not there any more. */
  | { end: 'session-gone' }
  /** A limit ended it, or left no room to begin. `unused`: nothing of that limit was used when this call began. */
  | { end: 'limit'; unused: boolean }
  /** It ran the full time a call of its kind gets. Ten quiet minutes are `failed`. */
  | { end: 'timeout' }
  | { end: 'failed'; reason: string };

/** What an agent call says while it goes. Each is saved at once, one after the other. */
export type Heard = {
  session: (id: string) => Promise<void>;
  /** The running total of this call, not of the round. The last one comes before the call ends. */
  used: (total: { tokens: number; eur: number | null }) => Promise<void>;
};

/** What the builder is asked: `nextRoundPrompt` when it goes on in a session, else `buildPrompt`. */
export type BuildAsk = {
  /** The session to go on in; null starts a new one. */
  resume: string | null;
  /** The round before this one, with what it left to do. */
  last: BuildRound | null;
  /** Why its last report was not taken. */
  refused: string | null;
  /** An earlier call was stopped in the middle, so there may be half-done work. */
  cutOff: boolean;
  replies: string[];
};

/** What `readReview` holds a review against. */
export type ReviewWorld = Omit<
  Parameters<typeof readReview>[1],
  'criteria' | 'round'
>;

/**
 * What the pipeline has done for it. A step that throws is a failure of this computer: the build waits. A step with
 * a signal must end when that aborts, and may then reject.
 */
export interface PipelineSteps {
  /** `BuildStore.save`: gives the build back as it is kept. */
  save: (build: Build) => Promise<Build>;
  /** `BuildStore.get`: a person can end the build while a step runs. */
  kept: (id: string) => Build | null;
  now: () => number;

  /** The task that was made for this very build, when Shellie stopped before that was saved. Never a person's task. */
  findTask: (build: Build) => Promise<string | null>;
  makeTask: (
    build: Build,
  ) => Promise<
    { ok: true; taskId: string } | Extract<Done, { ok: false }> | Taken
  >;
  /** Waits until the setup has ended with its commands. One that ended with an earlier Shellie it runs again. */
  setupDone: (build: Build, signal: AbortSignal) => Promise<Done>;
  /** Whether the item was started for this build already. */
  isStarted: (build: Build) => Promise<boolean>;
  startItem: (build: Build) => Promise<Done | Taken>;
  /** `baselineOf`. */
  baseline: (
    build: Build,
    signal: AbortSignal,
  ) => Promise<Pick<Build, 'baseline' | 'before'>>;
  build: (
    build: Build,
    ask: BuildAsk,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
  /** `checkRound`. */
  check: (build: Build, signal: AbortSignal) => Promise<CheckOutcome[]>;
  reviewWorld: (build: Build, signal: AbortSignal) => Promise<ReviewWorld>;
  /** Always a new session. `BuildRound.reviewRefused` tells why the one before it was not taken. */
  review: (
    build: Build,
    world: ReviewWorld,
    heard: Heard,
    signal: AbortSignal,
  ) => Promise<AgentEnd>;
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
};

/** A limit that ended this many calls of one step, each time unused when the call began, is too small for the item. */
const FULL_LIMITS = 2;

/**
 * Takes a build as far as it goes by itself: to ready, stuck, failed or let go, or to where it has to wait. Called
 * again on a build that waited, or was cut off, it goes on at that step.
 *
 * `failed` means the task could not be set up, before any code: the caller removes the task and gives the item back.
 * `let-go` means a person has the item: the caller removes the task the bot made, when there is one.
 * When a person ended the build meanwhile, it stops without a word and gives the build as that person left it.
 */
export async function advance(
  build: Build,
  steps: PipelineSteps,
  signal: AbortSignal,
): Promise<Build> {
  if (!holdsLane(build)) return build;
  const run: Run = { build, steps, signal, cutOff: true };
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

/**
 * The build after a person's Try again: three new rounds in the same task, with what was answered on the item. Give it
 * what `BuildStore.reopen` gave.
 */
export const again = (build: Build, replies: string[]): Build => ({
  ...build,
  state: 'running',
  step: 'build',
  waitsFor: null,
  reason: null,
  stuck: null,
  endedAt: null,
  fullLimits: 0,
  roundsBefore: build.rounds.length,
  replies,
});

/** The one thing to do next, told from what was saved and from nothing else. */
function nextStep(run: Run): Promise<void> {
  const b = run.build;
  if (b.step === 'task') {
    if (b.taskId === null) return makeTask(run);
    if (!b.setUp) return setUp(run);
    if (!b.started && !b.practising) return startItem(run);
    return takeBaseline(run);
  }
  if (b.step === 'build') {
    const round = b.rounds.at(-1);
    if (!round || round.endedAt !== null) return beginRound(run);
    return round.report ? check(run) : buildRound(run);
  }
  if (b.step === 'review') return review(run);
  return ready(run);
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

// Endings

/** Where a step that threw leaves the build: with the person who ended it, or waiting. */
async function stopped(run: Run, e: unknown): Promise<Build> {
  const ended = (): Build | null => {
    const kept = run.steps.kept(run.build.id);
    return kept && !holdsLane(kept) ? kept : null;
  };
  const waits: Partial<Build> = run.signal.aborted
    ? {
        waitsFor: run.signal.reason === 'restart' ? 'restart' : 'paused',
        reason: null,
      }
    : { waitsFor: 'computer', reason: errorMessage(e) };
  const already = ended();
  if (already) return already;
  try {
    await wait(run, waits);
    return run.build;
  } catch {
    // Not saved, as on a full disk: what was saved before is where the next call goes on.
    return ended() ?? { ...run.build, ...waits, state: 'waiting' };
  }
}

const wait = (run: Run, why: Partial<Build>): Promise<void> =>
  save(run, { ...why, state: 'waiting' });

const over = (
  run: Run,
  state: 'failed' | 'let-go',
  reason: string,
): Promise<void> => save(run, { state, reason, endedAt: nowOf(run) });

/** The build cannot go on without a person. `round` is what is still to be kept of the last round. */
const stuck = (
  run: Run,
  why: { reason: string; question: string | null },
  round: Partial<BuildRound> = {},
): Promise<void> => {
  const at = nowOf(run);
  return saveRound(
    run,
    { ...round, endedAt: lastRound(run).endedAt ?? at },
    {
      state: 'stuck',
      stuck: {
        reason: clip(why.reason, BUILD_LIMITS.reason),
        question: why.question,
      },
      endedAt: at,
    },
  );
};

/** The change is good. Opening the pull request is for a person's press. */
const ready = (run: Run, round?: Partial<BuildRound>): Promise<void> => {
  const at = nowOf(run);
  const change = {
    step: 'pull-request',
    state: 'ready',
    endedAt: at,
    fullLimits: 0,
  } as const;
  return round
    ? saveRound(run, { ...round, endedAt: at }, change)
    : save(run, change);
};

/** A limit ended an agent call, or left no room for it. */
function limited(run: Run, unused: boolean): Promise<void> {
  const fullLimits = run.build.fullLimits + (unused ? 1 : 0);
  if (fullLimits < FULL_LIMITS)
    return wait(run, { waitsFor: 'limit', fullLimits });
  return stuck(run, {
    reason: `${run.build.step === 'review' ? 'The review' : 'Building'} used up a whole limit twice and was not done. This item is too big for the limit.`,
    question: null,
  });
}

// Step 2: the task

async function makeTask(run: Run): Promise<void> {
  const { findTask, makeTask: make } = run.steps;
  const found = await findTask(run.build);
  if (found !== null) return save(run, { taskId: found });
  const made = await make(run.build);
  if (made.ok) return save(run, { taskId: made.taskId });
  return over(run, 'taken' in made ? 'let-go' : 'failed', made.reason);
}

async function setUp(run: Run): Promise<void> {
  const done = await run.steps.setupDone(run.build, run.signal);
  if (done.ok) return save(run, { setUp: true });
  // Stopped waiting is no failed setup.
  run.signal.throwIfAborted();
  return over(run, 'failed', done.reason);
}

async function startItem(run: Run): Promise<void> {
  if (await run.steps.isStarted(run.build)) return save(run, { started: true });
  const done = await run.steps.startItem(run.build);
  if (done.ok) return save(run, { started: true });
  if ('taken' in done) return over(run, 'let-go', done.reason);
  throw new Error(done.reason);
}

/** Saved together with the step to building, so it is never taken on code the builder changed. */
async function takeBaseline(run: Run): Promise<void> {
  const taken = await run.steps.baseline(run.build, run.signal);
  const notRun = taken.baseline.find((t) => t.result === 'not-run');
  if (notRun)
    throw new Error(
      `The tests of ${notRun.repo} could not be run here: ${notRun.output}`,
    );
  return save(run, { ...taken, step: 'build', fullLimits: 0 });
}

// Step 3: build and test

/** A new round, in the session of the one before it; or stuck, when there were enough. */
function beginRound(run: Run): Promise<void> {
  const { rounds, roundsBefore } = run.build;
  const last = rounds.at(-1);
  if (last && rounds.length - roundsBefore >= MAX_BUILD_ROUNDS)
    return stuck(run, {
      reason: `Not done after ${MAX_BUILD_ROUNDS} rounds. ${whatFailed(last)}`,
      question: null,
    });
  run.cutOff = last?.usedUp === 'time';
  const round: BuildRound = {
    session: last?.session ?? null,
    startedAt: nowOf(run),
    endedAt: null,
    tokens: 0,
    eur: 0,
    report: null,
    refused: null,
    usedUp: null,
    checks: [],
    review: null,
    reviewSession: null,
    reviewRefused: null,
  };
  return save(run, { rounds: [...rounds, round], fullLimits: 0 });
}

/** What kept a round from being the last one. */
function whatFailed(r: BuildRound): string {
  if (r.usedUp === 'time')
    return 'The builder was not done in the time it has.';
  if (r.usedUp === 'refused')
    return `The builder's report was not taken: ${r.refused}`;
  const says = [
    ...failedChecks(r).map((c) => `${c.repo}: ${c.says}`),
    ...(r.review ? mustFix(r.review) : []).map((f) =>
      f.criterion === null
        ? `${f.file}: ${f.says}`
        : `Criterion ${f.criterion} is not met: ${f.says}`,
    ),
  ];
  return says.join(' ');
}

async function buildRound(run: Run): Promise<void> {
  let end = await callBuilder(run, lastRound(run).session, run.cutOff);
  if (end.end === 'session-gone' && !run.signal.aborted)
    end = await callBuilder(run, null, true);
  if (end.end !== 'report') run.signal.throwIfAborted();
  switch (end.end) {
    case 'report':
      run.cutOff = false;
      return takeBuildReport(run, end.text);
    case 'limit':
      return limited(run, end.unused);
    case 'timeout':
      return saveRound(run, { endedAt: nowOf(run), usedUp: 'time' });
    case 'session-gone':
      throw new Error('The agent did not start a new session.');
    case 'failed':
      throw new Error(end.reason);
  }
}

function callBuilder(
  run: Run,
  resume: string | null,
  cutOff: boolean,
): Promise<AgentEnd> {
  const { rounds, roundsBefore, replies } = run.build;
  const round = lastRound(run);
  const last = rounds.at(-2) ?? null;
  // A session that already went on with the last round is only told why its report was not taken.
  const told = resume !== null && round.refused !== null;
  const ask: BuildAsk = {
    resume,
    last: told ? null : last,
    refused: round.refused ?? last?.refused ?? null,
    cutOff,
    replies:
      resume === null || rounds.length === roundsBefore + 1 ? replies : [],
  };
  return callAgent(run, 'session', (heard, signal) =>
    run.steps.build(run.build, ask, heard, signal),
  );
}

async function takeBuildReport(run: Run, text: string): Promise<void> {
  const { criteria, repositories } = run.build;
  const report = readBuildReport(text, criteria, repositories);
  if ('failed' in report) {
    // An agent that was stopped had no time to write a good one.
    run.signal.throwIfAborted();
    return saveRound(run, {
      ...(lastRound(run).refused === null
        ? {}
        : { usedUp: 'refused', endedAt: nowOf(run) }),
      refused: report.failed,
    });
  }
  const taken = { report, refused: null };
  return report.result === 'stuck'
    ? stuck(run, report, taken)
    : saveRound(run, taken, { fullLimits: 0 });
}

/** Shellie's own check. One that could not be done, or waits for a person, is not kept: it is done again. */
async function check(run: Run): Promise<void> {
  const checks = await run.steps.check(run.build, run.signal);
  const [notHere] = uncheckedHere({ checks });
  if (notHere) throw new Error(`${notHere.repo}: ${notHere.says}`);
  if (uncommitted({ ...lastRound(run), checks }) === 'left-alone')
    return wait(run, { waitsFor: 'person', reason: theirFiles(checks) });
  return failedChecks({ checks }).length > 0
    ? saveRound(run, { checks, endedAt: nowOf(run) })
    : saveRound(run, { checks }, { step: 'review' });
}

function theirFiles(checks: CheckOutcome[]): string {
  const files = failedChecks({ checks })
    .filter((c) => c.what === 'clean')
    .flatMap((c) => c.files.map((f) => `${c.repo}/${f}`));
  const more = files.length - BUILD_LIMITS.files;
  return `These files are not committed, and the bot did not make them: ${files.slice(0, BUILD_LIMITS.files).join(', ')}${more > 0 ? ` and ${more} more` : ''}. Commit them or take them out of the task's folder.`;
}

// Step 4: review

async function review(run: Run): Promise<void> {
  const world = await run.steps.reviewWorld(run.build, run.signal);
  const end = await callAgent(run, 'reviewSession', (heard, signal) =>
    run.steps.review(run.build, world, heard, signal),
  );
  if (end.end !== 'report') run.signal.throwIfAborted();
  switch (end.end) {
    case 'report':
      return takeReview(run, end.text, world);
    case 'limit':
      return limited(run, end.unused);
    case 'timeout':
      throw new Error('The review was not done in the time it has.');
    case 'session-gone':
      throw new Error('The agent did not start a new session.');
    case 'failed':
      throw new Error(end.reason);
  }
}

async function takeReview(
  run: Run,
  text: string,
  world: ReviewWorld,
): Promise<void> {
  const { criteria, rounds } = run.build;
  const found = readReview(text, { ...world, criteria, round: rounds.length });
  if ('failed' in found) {
    run.signal.throwIfAborted();
    if (lastRound(run).reviewRefused === null)
      return saveRound(run, { reviewRefused: found.failed });
    // The next try starts afresh, with two reviewers again.
    return saveRound(
      run,
      { reviewRefused: null },
      {
        state: 'waiting',
        waitsFor: 'computer',
        reason: `Two reviews were not taken. The last one: ${found.failed}`,
      },
    );
  }
  const kept = { review: found, reviewRefused: null };
  return mustFix(found).length > 0
    ? saveRound(run, { ...kept, endedAt: nowOf(run) }, { step: 'build' })
    : ready(run, kept);
}

// An agent call

/**
 * Runs an agent and saves its session and what it used as it tells them. When that cannot be saved, as after a person
 * ended the build, the agent is stopped and this throws. An agent that throws has failed.
 */
async function callAgent(
  run: Run,
  sessionIn: 'session' | 'reviewSession',
  begin: (heard: Heard, signal: AbortSignal) => Promise<AgentEnd>,
): Promise<AgentEnd> {
  const { tokens, eur } = lastRound(run);
  const stop = new AbortController();
  let saving = Promise.resolve();
  let lost: { error: unknown } | null = null;
  const keep = (round: Partial<BuildRound>): Promise<void> => {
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
  const heard: Heard = {
    session: (id) => keep({ [sessionIn]: id }),
    used: (u) =>
      keep({
        tokens: tokens + u.tokens,
        eur: eur === null || u.eur === null ? null : eur + u.eur,
      }),
  };
  const end = await begin(
    heard,
    AbortSignal.any([run.signal, stop.signal]),
  ).catch((e: unknown): AgentEnd => ({
    end: 'failed',
    reason: errorMessage(e),
  }));
  await saving;
  // Read through a function: the compiler does not see that `keep` sets it.
  const failure = ((): { error: unknown } | null => lost)();
  if (failure) throw failure.error;
  return end;
}
