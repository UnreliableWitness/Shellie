import fs from 'node:fs/promises';
import { errorMessage } from '../../../shared/errors';
import { join } from 'node:path';
import type { Instead } from '../../../shared/secondModel';
import type { BotPage } from '../../../shared/bots';
import { jobKey } from '../../../shared/botTracker';
import { TrackerError, TrackerRateLimited } from '../../trackers/TrackerError';
import type { BotRun, BotStore } from '../BotStore';
import { BotCallFailed, BotLimitReached, BotUsedUp } from '../opencodeBot';
import { readReport, reportSaid } from '../report';
import { ownClaims } from './itemLock';
import type { Lock } from './lock';

/**
 * One run of any bot, in the one order every bot keeps. A bot (`triage.ts`, `keeper/`, `custom/`, `pr/`, `fix/`)
 * only says what differs: what its target is and how it is found, its lock, its folder and prompt, what its report
 * comes to, and where the result goes.
 *
 *   find     the target as Azure DevOps has it now (after a short random wait, so computers claim apart)
 *   claim    the lock; another computer first is `lost-claim`, and nothing is run or kept
 *   record   a new run in `runs.json`, outcome `running`
 *   prepare  the run folder (or a result without the agent: nothing left to read, the branch moved)
 *   call     the agent; another model than the chosen one is an agent failure
 *   report   the file the agent wrote, or the report it said instead
 *   decide   what the report comes to; a report that is none is the target's own failure
 *   again    a second call on what the first came to, when the bot has one (`second`): its own report and decision
 *   post     where the result goes; a try stops before it and keeps what it would post, outcome `tried`
 *   done     the lock's done mark, the run ends `posted`, and the target's failures here are forgotten
 *
 * When it goes wrong there is one rule (`failure`):
 *
 *   stopped  by the person, sleep or quit, before anything was written: the claim is given back
 *   limit    a limit of the day ended the run or left it no room: the claim is given back, nothing is counted
 *            against the target. A target that is too big for the limit (`tooBig`) is a failure of its own
 *   agent    the agent's (not installed, signed out, gone quiet, another model answered): the same
 *   used-up  the agent has nothing left of its plan, credits or spend cap: the same, and nobody's failure while held
 *   repository  no repository could be read: the same, and only this bot rests (the Implementer)
 *   setup    this computer's other reasons (the tracker, its sign-in, git), or anything after the bot wrote: the same
 *   gone     the target is not the run's any more (`TargetGone`): the same, and the run ends `lost-claim`
 *   target   the target's own (no usable report, commits that cannot be fetched): counted on this computer, which
 *            leaves it for an hour, and the lock leaves what says how often computers may still try it
 *
 * Whether a bot may run at all (switched on, the model tested, room under the day's limit) is the scheduler's
 * (`nextStep`); the day's ceiling while a run goes is the agent call's (`withCeiling` in `startBots.ts`).
 */
const RUN_TIMEOUT_MS = 10 * 60_000;
export const WRONG_MODEL = 'Another model answered than the one you chose';
export const STOPPED = 'Stopped';
const DRAFT_NOT_POSTED =
  'A try of a draft cannot be posted. Save the draft for the team first.';
const SAID = 'The bot said its report instead of writing the file';

/** A failure that is not the target's: nothing about it is counted against the target. */
export class SetupFailure extends Error {}
/** None of the repositories the bot needs could be read: other bots may do without them, so only this one rests. */
export class RepositoryUnread extends SetupFailure {}
/** A setup failure of the agent itself: it is the model's the run went with. */
class AgentFailure extends SetupFailure {}
export class ItemFailure extends Error {}
/**
 * The target is not this run's any more (closed, or taken by someone, while the agent read), found before anything was
 * written. Nobody's failure: the claim is given back and the run ends as one that lost its claim.
 */
export class TargetGone extends Error {}

export function setupReason(e: unknown): string | null {
  if (e instanceof SetupFailure) return e.message;
  // Any tracker's (an `AdoError` is one): the sign-in, the network or the request limit, never the target.
  if (
    e instanceof TrackerRateLimited ||
    (e instanceof TrackerError &&
      (e.kind === 'unauthorized' || e.kind === 'unreachable'))
  )
    return e.message;
  if (e instanceof BotCallFailed && !e.reason.startsWith('timed out'))
    return e.reason;
  return null;
}

export type BotJob = {
  /** The key runs are kept under: the connection id. */
  project: string;
  /** Where the bot works in the tracker: the connection's project (`Connection.project`). */
  place: string;
  bot: BotPage;
  /** The target's number: a work item's id, a pull request's under `prKey`, a build's under `buildKey`. */
  itemId: number;
  /** The repository the number counts in (`BotTarget`); null on Azure DevOps, where numbers are the place's. */
  repo: string | null;
  model: string;
  /** It runs on the bot's second model: why. */
  instead?: Instead;
  signal: AbortSignal;
  /** The target carries a claim nobody finished: take it over instead of leaving it. */
  takeOver?: boolean;
  /** The bot's name and job are a draft of this computer, not the team's page: a try only, never posted. */
  draft?: boolean;
  /**
   * The bot is in shadow: the scheduler found the target as for a run, and it runs as a try (no claim, nothing
   * written to Azure DevOps or the brain), kept as a try a person can read and post.
   */
  shadow?: boolean;
  /** `BotFound.cleared`: the Implementer found the item clear before. */
  cleared?: { run: string | null };
  /** A person started it on this item (`BotWish`): the limits of the bot's own look do not count. */
  wish?: string;
  /** `BotWish.claim`. */
  claim?: string;
  /** The start by a person that this run follows from, as after a reply to its question. */
  follows?: string;
};

type FailureKind =
  | 'item'
  | 'setup'
  | 'agent'
  | 'used-up'
  | 'limit'
  | 'repository';

export type BotResult = {
  outcome: BotRun['outcome'];
  /**
   * Whose fault a failure is: the target's (`item`, counted against it), the agent's, the rest of the setup's
   * (the tracker, git), the bot's alone (`repository`), or nobody's: a limit of the day, or an
   * agent that is used up.
   */
  kind?: FailureKind;
  /** The run ended well without the agent (nothing left to read): it says nothing about the model. */
  noAgent?: true;
  reason?: string;
  runId: string | null;
};

type AgentCall = (o: {
  /** The run this call is of: what it prints is kept under it. */
  runId: string;
  model: string;
  work: string;
  out: string;
  prompt: string;
  timeoutMs: number;
  signal: AbortSignal;
  onLine?: (line: string) => void;
  /** The session, from an agent that names it while it goes. */
  onSession?: (id: string) => void;
  /** `work` is a worktree the run may change (a fix). */
  edit?: boolean;
  /** The run's second call: its log goes on after the first one's. */
  goesOn?: true;
}) => Promise<{ sessionId: string | null; others: string[] }>;

/** What every run needs, whatever it is about. */
export type RunDeps = {
  store: BotStore;
  /** One agent run in the folder (bound to the platform and the project). */
  call: AgentCall;
  /** What the project's bot sessions used between two moments. */
  usage: (
    since: number,
    until: number,
  ) =>
    | { tokens: number; eur: number | null }
    | Promise<{ tokens: number; eur: number | null }>;
  wait: (ms: number) => Promise<void>;
  random: () => number;
  now: () => number;
  newId: () => string;
  /** Each line the agent prints, for the progress the screens show. */
  onLine?: (runId: string, line: string) => void;
};

/** A run folder as the driver uses it: where the agent works, where it writes its report. */
export type Folder = { work: string; out: string; notes?: string[] };
/** What a bot's report came to. `notes` are what the person should know about the run. */
export type Made = { notes: string[] };
/** What a post wrote, for the run record. */
type Posted = { record?: Partial<BotRun>; notes?: string[] };
/** Where a target is: the job without what only a run needs. */
export type Where = Pick<BotJob, 'place' | 'itemId' | 'repo'>;

/** What one bot is: everything the driver leaves to it. */
export type BotPath<T, F extends Folder, M extends Made> = {
  /** The target as it is now; null when it is gone (or not this bot's to run any more). */
  find: (at: Where) => Promise<T | null>;
  /** What a try, or posting one, says when `find` found nothing. */
  gone: string;
  /** A real run only: whether the target may be run now (the reviewer's quiet period). */
  due?: (target: T) => boolean;
  lock: Lock<T>;
  /** What the run record says the run is about: its title, and anything kept from the start. */
  about: (target: T) => { title: string; record?: Partial<BotRun> };
  /** A real run only, after the claim: a result already there, finished without the agent. */
  already?: (target: T, job: BotJob) => Promise<Partial<BotRun> | null>;
  /** The run folder; or a result without the agent, when there is nothing for it to do. */
  prepare: (
    target: T,
    job: BotJob,
    runId: string,
  ) => Promise<{ folder: F } | { made: M }>;
  prompt: (folder: F, target: T, job: BotJob) => string;
  /** Whether an object the agent said is this bot's report (`reportSaid`). */
  isReport?: (r: Record<string, unknown>) => boolean;
  /** The agent may edit the folder (a fix). */
  edit?: boolean;
  /** How long each call may take; `RUN_TIMEOUT_MS` when left out. */
  timeoutMs?: number;
  /** What the report comes to. Throws `ItemFailure` for a report that is none. Nothing reaches Azure DevOps. */
  decide: (
    report: unknown,
    folder: F,
    target: T,
    job: BotJob,
    runId: string,
  ) => Promise<M>;
  /** A second call in the same folder, by an agent that knows nothing of the first. */
  second?: {
    /** What it is asked; null when what the first came to needs no second read. */
    prompt: (made: M, folder: F, target: T, job: BotJob) => string | null;
    /** What the run comes to, from the second report. Throws `ItemFailure` for a report that is none. */
    decide: (report: unknown, made: M) => M;
  };
  /** What the run record keeps of a result, posted or tried. */
  record: (made: M) => Partial<BotRun>;
  /**
   * Puts the result where it goes, and calls `wrote` as soon as something is written that a retry must not write
   * twice. `run`: the run that posts; left out when a person posts a try. Left out when the result waits for a person
   * on this computer (a fix): the run is then done at once.
   */
  post?: (
    target: T,
    made: M,
    wrote: () => void,
    run?: { id: string; job: BotJob },
  ) => Promise<Posted>;
  /** Posting what a try kept. */
  tried?: {
    /** The result back from the try's run; null when it kept nothing to post. */
    made: (run: BotRun) => M | null;
    /** Why the try cannot be posted as it is, before Azure DevOps is asked. */
    refuse?: (run: BotRun, made: M) => string | null;
    /** Why the target cannot take it now, from what `find` read. */
    check?: (target: T, run: BotRun) => string | null;
    /** What to say when the claim was lost. */
    lost: (target: T) => Promise<string>;
  };
};

const iso = (ms: number) => new Date(ms).toISOString();

/** What helps a target that needs more than a day's limit, after the reason the run stopped. */
export const TOO_BIG =
  'It needs more than that: set a higher limit, or choose another model';

/**
 * Whether a limit stopped the run because the target is too big for it: the run had a whole day's limit, or a limit
 * already stopped a run of this bot on it. It would use up the next day's limit too, and the day after that. A run
 * that never started (it used nothing) says nothing about its target.
 */
function tooBig(
  d: { store: Pick<BotStore, 'runs'> },
  job: Pick<BotJob, 'project' | 'bot' | 'itemId' | 'repo'>,
  runId: string,
  e: unknown,
): boolean {
  if (!(e instanceof BotLimitReached) || e.had === 'nothing') return false;
  return (
    e.had === 'whole' ||
    d.store
      .runs(job.project)
      .some(
        (r) =>
          r.id !== runId &&
          r.botId === job.bot.id &&
          r.limited === true &&
          r.tokens !== 0 &&
          jobKey(r) === jobKey(job),
      )
  );
}

/** The one rule for what went wrong. A try never wrote anything. */
export function failure(
  signal: AbortSignal,
  e: unknown,
  wrote: boolean,
  /** A limit stopped it, and its target is too big for that limit (`tooBig`). */
  big = false,
):
  | { outcome: 'stopped'; reason: string }
  | { outcome: 'failed'; kind: FailureKind; reason: string } {
  if (
    !wrote &&
    (signal.aborted || (e instanceof BotCallFailed && e.reason === 'stopped'))
  )
    return { outcome: 'stopped', reason: STOPPED };
  if (e instanceof BotLimitReached && big)
    return {
      outcome: 'failed',
      kind: 'item',
      reason: `${e.reason}. ${TOO_BIG}`,
    };
  if (e instanceof BotLimitReached)
    return { outcome: 'failed', kind: 'limit', reason: e.reason };
  if (e instanceof BotUsedUp)
    return { outcome: 'failed', kind: 'used-up', reason: e.reason };
  if (e instanceof RepositoryUnread)
    return { outcome: 'failed', kind: 'repository', reason: e.message };
  const setup = setupReason(e);
  // A call that ran out of time has no setup reason: that one is the target's.
  if (
    setup !== null &&
    (e instanceof AgentFailure || e instanceof BotCallFailed)
  )
    return { outcome: 'failed', kind: 'agent', reason: setup };
  // After the bot wrote, what failed is the rest of the post: not the target's fault, and the next run finds what
  // was written and does not write it twice.
  if (
    setup !== null ||
    wrote ||
    !(e instanceof ItemFailure || e instanceof BotCallFailed)
  )
    return {
      outcome: 'failed',
      kind: 'setup',
      reason: setup ?? errorMessage(e),
    };
  return { outcome: 'failed', kind: 'item', reason: errorMessage(e) };
}

export function newRun(
  d: Pick<RunDeps, 'newId' | 'now'>,
  o: Pick<
    BotJob,
    | 'bot'
    | 'model'
    | 'instead'
    | 'draft'
    | 'itemId'
    | 'repo'
    | 'shadow'
    | 'wish'
    | 'follows'
  >,
  about: { title: string; record?: Partial<BotRun> },
): BotRun {
  const wish = o.wish ?? o.follows;
  return {
    ...(o.draft ? { draft: true } : {}),
    ...(o.shadow ? { shadow: true } : {}),
    ...(wish !== undefined ? { wish } : {}),
    id: d.newId(),
    botId: o.bot.id,
    botName: o.bot.name,
    kind: o.bot.kind,
    itemId: o.itemId,
    // Kept only when there is one, so a run on Azure DevOps is recorded as it always was.
    ...(o.repo !== null ? { repo: o.repo } : {}),
    itemTitle: about.title,
    startedAt: iso(d.now()),
    endedAt: null,
    outcome: 'running',
    reason: null,
    sessionId: null,
    model: o.model,
    ...(o.instead ? { instead: o.instead } : {}),
    tokens: null,
    eur: null,
    report: null,
    comment: null,
    notes: [],
    read: [],
    posted: false,
    feedback: null,
    ...about.record,
  };
}

/** Ends the run record with what it used. */
async function end(
  d: Pick<RunDeps, 'now' | 'usage' | 'store'>,
  o: { project: string },
  run: BotRun,
  patch: Partial<BotRun>,
): Promise<void> {
  const ended = d.now();
  // What the run cost is nice to know; a usage read that fails must not undo how the run ended.
  let used: { tokens: number | null; eur: number | null };
  try {
    used = await d.usage(Date.parse(run.startedAt), ended + 1);
  } catch {
    used = { tokens: null, eur: null };
  }
  await d.store.finish(o.project, run.id, {
    endedAt: iso(ended),
    tokens: used.tokens,
    eur: used.eur,
    ...patch,
  });
}

/** What the run record keeps of what went wrong. */
const endedAs = (
  f: ReturnType<typeof failure>,
  big: boolean,
): Partial<BotRun> => ({
  outcome: f.outcome,
  reason: f.reason,
  ...(f.outcome === 'failed' && (big || f.kind === 'limit')
    ? { limited: true, ...(big ? { tooBig: true } : {}) }
    : {}),
  ...(f.outcome === 'failed' && f.kind === 'repository'
    ? { unread: true }
    : {}),
});

/** Prepare, call, report, decide: everything between the claim and the post. Nothing reaches Azure DevOps. */
async function work<T, F extends Folder, M extends Made>(
  d: RunDeps,
  path: BotPath<T, F, M>,
  job: BotJob,
  target: T,
  runId: string,
): Promise<{
  made: M;
  sessionId: string | null;
  notes: string[];
  noAgent?: true;
}> {
  const prepared = await path.prepare(target, job, runId);
  if ('made' in prepared)
    return {
      made: prepared.made,
      sessionId: null,
      notes: prepared.made.notes,
      noAgent: true,
    };
  const { folder } = prepared;
  /** One call and the report it came to; `keep` is what the run record gets of its session. */
  const ask = async (
    prompt: string,
    keep: (sessionId: string | null) => Partial<BotRun>,
    goesOn?: true,
  ) => {
    /** The last report the agent said instead of wrote; only used when it wrote no file. */
    let said: unknown = null;
    const called = await d.call({
      runId,
      model: job.model,
      work: folder.work,
      out: folder.out,
      ...(path.edit ? { edit: true } : {}),
      ...(goesOn ? { goesOn } : {}),
      prompt,
      timeoutMs: path.timeoutMs ?? RUN_TIMEOUT_MS,
      signal: job.signal,
      onLine: (line: string) => {
        said = reportSaid(line, path.isReport) ?? said;
        d.onLine?.(runId, line);
      },
      // Kept at once: when the call fails, its cost is still known as this run's.
      onSession: (id) => {
        void d.store
          .finish(job.project, runId, keep(id))
          .catch(() => undefined);
      },
    });
    await d.store.finish(job.project, runId, keep(called.sessionId));
    if (called.others.length > 0) throw new AgentFailure(WRONG_MODEL);
    const written = await readReport(folder.out);
    return {
      sessionId: called.sessionId,
      report: written ?? said,
      onlySaid: written === null,
    };
  };

  const first = await ask(path.prompt(folder, target, job), (sessionId) => ({
    sessionId,
  }));
  let made = await path.decide(first.report, folder, target, job, runId);
  let { onlySaid } = first;
  const again = path.second?.prompt(made, folder, target, job) ?? null;
  if (path.second && again !== null) {
    if (job.signal.aborted) throw new BotCallFailed('stopped');
    // Else a second read that wrote nothing would hand back the first report.
    await fs.rm(join(folder.out, 'report.json'), {
      recursive: true,
      force: true,
      maxRetries: 5,
    });
    const second = await ask(
      again,
      (sessionId) => ({
        sessions: [first.sessionId, sessionId].filter((s) => s !== null),
      }),
      true,
    ).catch((e: unknown) => {
      // The first call used up the limit: this run did start, so it says something about its target (`tooBig`).
      throw e instanceof BotLimitReached && e.had === 'nothing'
        ? new BotLimitReached(e.reason, 'rest')
        : e;
    });
    made = path.second.decide(second.report, made);
    onlySaid ||= second.onlySaid;
  }
  return {
    made,
    sessionId: first.sessionId,
    notes: [
      ...(folder.notes ?? []),
      ...(onlySaid ? [SAID] : []),
      ...made.notes,
    ],
  };
}

/** One run of a bot on a target the scheduler found: claimed, run and posted, once across computers. */
export async function runBot<T, F extends Folder, M extends Made>(
  d: RunDeps,
  path: BotPath<T, F, M>,
  job: BotJob,
): Promise<BotResult> {
  // Not all computers look at the same second, but those that do should not all claim in the same one.
  // A person's press is on one computer, and they wait for it.
  if (job.wish === undefined)
    await d.wait(Math.floor(d.random() * path.lock.jitterMs));
  // Sleep or quit came during the wait: claim nothing that would then be left behind.
  if (job.signal.aborted) return { outcome: 'stopped', runId: null };
  const target = await path.find(job);
  if (!target || (path.due && !path.due(target)))
    return { outcome: 'lost-claim', runId: null };
  const held = await path.lock.claim(target, {
    takeOver: job.takeOver ?? false,
    posting: false,
    ...(job.wish !== undefined
      ? { person: true, own: ownClaims(d.store, job), token: job.claim }
      : {}),
  });
  if (!held) return { outcome: 'lost-claim', runId: null };

  const run: BotRun = { ...newRun(d, job, path.about(target)), ...held.record };
  /** Something of the result is written: a stop no longer stops it, and a retry must not write it twice. */
  let wrote = false;
  let noAgent = false;
  try {
    await d.store.start(job.project, run);
    const early = path.already ? await path.already(target, job) : null;
    let patch: Partial<BotRun>;
    if (early) {
      patch = early;
      noAgent = true;
    } else {
      const w = await work(d, path, job, target, run.id);
      noAgent = w.noAgent === true;
      let posted: Posted = {};
      if (path.post) {
        if (job.signal.aborted) throw new BotCallFailed('stopped');
        posted = await path.post(
          target,
          w.made,
          () => {
            wrote = true;
          },
          { id: run.id, job },
        );
      }
      wrote = true;
      patch = {
        ...path.record(w.made),
        sessionId: w.sessionId,
        notes: [...w.notes, ...(posted.notes ?? [])],
        ...posted.record,
      };
    }
    await held.done?.();
    await end(d, job, run, { outcome: 'posted', posted: true, ...patch });
    await d.store.clearItem(job.project, job);
    return {
      outcome: 'posted',
      runId: run.id,
      ...(noAgent ? { noAgent } : {}),
    };
  } catch (e) {
    if (e instanceof TargetGone && !wrote) {
      await held.release(false);
      await end(d, job, run, { outcome: 'lost-claim', reason: e.message });
      return { outcome: 'lost-claim', runId: run.id };
    }
    const big = tooBig(d, job, run.id, e);
    const f = failure(job.signal, e, wrote, big);
    if (f.outcome === 'failed' && f.kind === 'item')
      await held.failed(await d.store.itemFailed(job.project, job));
    else await held.release(wrote);
    await end(d, job, run, endedAs(f, big));
    return f.outcome === 'stopped'
      ? { outcome: 'stopped', runId: run.id }
      : { outcome: 'failed', kind: f.kind, reason: f.reason, runId: run.id };
  }
}

/**
 * Runs the bot on any target and posts nothing: what it would post, kept as a run with outcome `tried`. A shadow
 * run (`job.shadow`) is one too, on a target the scheduler found: it keeps to what a real run waits for (`due`, the
 * reviewer's quiet period), and a target that is gone or not due is no run at all.
 */
export async function tryBot<T, F extends Folder, M extends Made>(
  d: RunDeps,
  path: BotPath<T, F, M>,
  job: BotJob,
): Promise<BotResult> {
  if (job.shadow && job.signal.aborted)
    return { outcome: 'stopped', runId: null };
  const target = await path.find(job);
  if (job.shadow && (!target || (path.due && !path.due(target))))
    return { outcome: 'lost-claim', runId: null };
  if (!target) return { outcome: 'failed', reason: path.gone, runId: null };
  const run: BotRun = {
    ...newRun(d, job, path.about(target)),
    ...(job.shadow ? {} : { try: true }),
    unbilledUntilPosted: true,
  };
  try {
    await d.store.start(job.project, run);
    const w = await work(d, path, job, target, run.id);
    await end(d, job, run, {
      outcome: 'tried',
      ...path.record(w.made),
      sessionId: w.sessionId,
      notes: w.notes,
    });
    return {
      outcome: 'tried',
      runId: run.id,
      ...(w.noAgent ? { noAgent: true } : {}),
    };
  } catch (e) {
    const big = tooBig(d, job, run.id, e);
    const f = failure(job.signal, e, false, big);
    await end(d, job, run, endedAs(f, big));
    // A person's try carries no kind; a shadow run's does, so the scheduler backs off from a setup that fails.
    return {
      outcome: f.outcome,
      reason: f.reason,
      runId: run.id,
      ...(job.shadow && f.outcome === 'failed' ? { kind: f.kind } : {}),
    };
  }
}

/** Posts what a try kept: it then counts as the bot's run on the target. Says plainly why when it cannot. */
export async function postTried<T, F extends Folder, M extends Made>(
  d: Pick<RunDeps, 'store'>,
  path: BotPath<T, F, M>,
  o: { project: string; place: string; runId: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const run = d.store.run(o.project, o.runId);
  const made = run?.outcome === 'tried' ? path.tried?.made(run) : null;
  if (!run || !made || !path.post || !path.tried)
    return { ok: false, reason: 'There is nothing to post' };
  // What a draft said is not what the team's bot would say.
  if (run.draft) return { ok: false, reason: DRAFT_NOT_POSTED };
  const refused = path.tried.refuse?.(run, made);
  if (refused) return { ok: false, reason: refused };
  const target = await path.find({
    place: o.place,
    itemId: run.itemId,
    repo: run.repo ?? null,
  });
  if (!target) return { ok: false, reason: path.gone };
  const stale = path.tried.check?.(target, run);
  if (stale) return { ok: false, reason: stale };
  const held = await path.lock.claim(target, {
    takeOver: false,
    posting: true,
  });
  if (!held) return { ok: false, reason: await path.tried.lost(target) };
  let wrote = false;
  try {
    const posted = await path.post(target, made, () => {
      wrote = true;
    });
    wrote = true;
    await held.done?.();
    await d.store.finish(o.project, run.id, {
      outcome: 'posted',
      posted: true,
      ...posted.record,
    });
    await d.store.clearItem(o.project, {
      itemId: run.itemId,
      repo: run.repo ?? null,
    });
    return { ok: true };
  } catch (e) {
    await held.release(wrote);
    return { ok: false, reason: errorMessage(e) };
  }
}
