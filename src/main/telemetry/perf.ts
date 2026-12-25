import type { Telemetry } from './AppInsightsClient';

type Outcome = 'ok' | 'failed' | 'timeout' | 'expected';

/** Why a git command failed, from git's stderr or the fs code; never a path or a name. */
export type ErrorClass =
  | 'branch-in-use'
  | 'not-found'
  | 'no-remote'
  | 'ebusy'
  | 'timeout'
  /** Git ended with 1 and wrote nothing: how it says no to a question (`rev-parse --verify --quiet`, `config --get`, `diff --quiet`). */
  | 'no'
  /** `worktree remove` of a folder git has no worktree for, or no longer takes for one. */
  | 'not-a-worktree'
  /** The folder git ran in is in no repository. */
  | 'not-a-repo'
  /** The folder git was to run in is gone. */
  | 'no-folder'
  /** A commit, branch or other revision git does not have. */
  | 'bad-revision'
  /** A file or folder git may not read or write, other than one it could not delete (`ebusy`). */
  | 'permission'
  | 'other';

type Stat = {
  metric: string;
  op: string;
  outcome: Outcome;
  errorClass?: ErrorClass;
  count: number;
  sum: number;
  min: number;
  max: number;
};

/** Names `activity` gives at most, so they fit one telemetry property. */
const RUNNING_OPS = 12;
const RECENT_OPS = 12;

/**
 * Timings of frequent operations (IPC calls, git commands), summed in memory and sent as one
 * aggregated metric per operation and outcome every few minutes: a busy session costs a few dozen
 * items per report, not one per call.
 */
export class PerfStats {
  private stats = new Map<string, Stat>();
  private readonly running = new Set<{ op: string }>();
  private begun: string[] = [];

  /** Operations kept per report at most; samples of further ones are dropped until the next report. */
  constructor(private readonly maxKeys = 300) {}

  record(
    metric: string,
    op: string,
    ms: number,
    outcome: Outcome = 'ok',
    errorClass?: ErrorClass,
  ) {
    if (!Number.isFinite(ms)) return;
    const key = `${metric}\u0000${op}\u0000${outcome}\u0000${errorClass ?? ''}`;
    const s = this.stats.get(key);
    if (s) {
      s.count++;
      s.sum += ms;
      s.min = Math.min(s.min, ms);
      s.max = Math.max(s.max, ms);
      return;
    }
    if (this.stats.size >= this.maxKeys) return;
    this.stats.set(key, {
      metric,
      op,
      outcome,
      ...(errorClass ? { errorClass } : {}),
      count: 1,
      sum: ms,
      min: ms,
      max: ms,
    });
  }

  /** Notes that an operation started, for `activity`; call the returned function when it ended. */
  begin(op: string): () => void {
    const entry = { op };
    this.running.add(entry);
    this.begun.push(op);
    if (this.begun.length > RECENT_OPS) this.begun.shift();
    return () => {
      this.running.delete(entry);
    };
  }

  /** What was going on, for a stall: the operations not finished yet, and the last ones that started (newest first). */
  activity(): { running: string; recent: string } {
    const names = new Set([...this.running].map((r) => r.op));
    return {
      running: [...names].slice(0, RUNNING_OPS).join(', '),
      recent: [...this.begun].reverse().join(', '),
    };
  }

  /**
   * Times `fn` under `metric`/`op`; a rejection counts as `failed` (or `timeout`) and is rethrown. A failed
   * git command also gets its `errorClass`, and the misses in EXPECTED count as `expected`: their callers
   * handle them, they are not git failing. `expected`: more classes that are an answer for this one call.
   */
  async time<T>(
    metric: string,
    op: string,
    fn: () => Promise<T>,
    expected: readonly ErrorClass[] = [],
  ): Promise<T> {
    const t0 = performance.now();
    const end = this.begin(metric === 'git.ms' ? `git ${op}` : op);
    try {
      const out = await fn();
      this.record(metric, op, performance.now() - t0);
      return out;
    } catch (e) {
      const errorClass = metric === 'git.ms' ? gitErrorClass(e) : undefined;
      const outcome: Outcome = isTimeout(e)
        ? 'timeout'
        : errorClass &&
            (EXPECTED[op]?.includes(errorClass) ||
              expected.includes(errorClass))
          ? 'expected'
          : 'failed';
      this.record(metric, op, performance.now() - t0, outcome, errorClass);
      throw e;
    } finally {
      end();
    }
  }

  /** Sends one aggregated metric per operation and outcome, then starts over. */
  report(telemetry: Telemetry) {
    const send = () => {
      for (const s of this.stats.values())
        telemetry.metric(
          s.metric,
          Math.round(s.sum),
          {
            op: s.op,
            outcome: s.outcome,
            ...(s.errorClass ? { errorClass: s.errorClass } : {}),
          },
          { count: s.count, min: Math.round(s.min), max: Math.round(s.max) },
        );
    };
    if (telemetry.together) telemetry.together(send);
    else send();
    this.stats.clear();
  }
}

/**
 * Per git operation, the error classes its callers take as an answer: `branch -D` of a branch that is
 * gone or still checked out, `show` of a path not in the revision, `remote get-url` of a missing remote,
 * `hash-object` of a file that went away since it was listed. And git's silent 1 where that is its "no":
 * `rev-parse --verify --quiet` of a ref that is not there, `config --get` of a key that is not set,
 * `diff --quiet` with a difference, `merge-base` with no common commit or `--is-ancestor` of one that is none.
 * (Elsewhere a silent 1 is a failure: a merge that stopped at a conflict says so on stdout.)
 */
const EXPECTED: Record<string, readonly ErrorClass[]> = {
  branch: ['not-found', 'branch-in-use'],
  show: ['not-found'],
  'remote get-url': ['no-remote'],
  'hash-object': ['not-found'],
  'rev-parse': ['no'],
  config: ['no'],
  diff: ['no'],
  'merge-base': ['no'],
};

function isTimeout(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === 'TimeoutError' || /timed out/i.test(e.message))
  );
}

/**
 * Git could not delete a folder, as `worktree remove` says it (`error: failed to delete '<folder>': Permission
 * denied`, or `Directory not empty`): on Windows a process still has a file open there.
 */
const HELD_FOLDER =
  /failed to delete [^\n]*(Permission denied|Directory not empty)/i;

/** A GitError of a git that ended with 1 and wrote nothing to stderr (its `stderr` is then the message of its cause). */
function saidNothing(e: Error): boolean {
  const cause = e.cause as { stderr?: unknown } | null | undefined;
  return (
    (e as { code?: unknown }).code === 1 &&
    typeof cause?.stderr === 'string' &&
    cause.stderr.trim() === ''
  );
}

/**
 * Classes a git failure by its stderr (a GitError's) or message, and the fs code on it or its cause. The texts are
 * git's own (and GitClient's for a folder that is gone); the first that fits decides.
 */
export function gitErrorClass(e: unknown): ErrorClass {
  if (isTimeout(e)) return 'timeout';
  if (!(e instanceof Error)) return 'other';
  if (saidNothing(e)) return 'no';
  const stderr = (e as { stderr?: unknown }).stderr;
  const text = typeof stderr === 'string' ? stderr : e.message;
  const codes = [e, e.cause].map(
    (x) => (x as { code?: unknown } | null | undefined)?.code,
  );
  if (/used by worktree|checked out at/i.test(text)) return 'branch-in-use';
  if (
    codes.includes('EBUSY') ||
    /EBUSY|being used by another process/i.test(text) ||
    HELD_FOLDER.test(text)
  )
    return 'ebusy';
  // `fatal: '<folder>' is not a working tree`; `fatal: validation failed, cannot remove working tree: '<folder>/.git' does not exist`
  if (/is not a working tree|cannot remove working tree/i.test(text))
    return 'not-a-worktree';
  // `fatal: not a git repository (or any of the parent directories): .git`; `warning: Not a git repository. Use --no-index…`
  if (/not a git repository/i.test(text)) return 'not-a-repo';
  // GitClient's own words when the folder to run in is missing.
  if (/^The folder [\s\S]* does not exist\.$/.test(text.trim()))
    return 'no-folder';
  if (/no such remote/i.test(text)) return 'no-remote';
  // `fatal: bad revision 'x'`, `fatal: bad object x`, `fatal: ambiguous argument 'x': unknown revision or path not in
  // the working tree.`, `fatal: Needed a single revision`, `fatal: Not a valid object name x`. After it: `fatal: path 'a' does not exist in 'HEAD'`.
  if (
    /bad revision|bad object|unknown revision|needed a single revision|not a valid object name/i.test(
      text,
    )
  )
    return 'bad-revision';
  if (/not found|does not exist|no such file or directory/i.test(text))
    return 'not-found';
  // Not ssh's `Permission denied (publickey).`: that is a sign-in, not a file.
  if (/Permission denied(?! \()/i.test(text)) return 'permission';
  return 'other';
}

/** The app's one instance: the git client and the IPC wrapper record here, main reports it. */
export const perf = new PerfStats();

/**
 * `git worktree add -b x /path` becomes `worktree add`; options and their values, paths, refs and
 * anything else that is not a plain subcommand word are left out.
 */
export function gitOperation(args: readonly string[]): string {
  let i = 0;
  // Global options before the subcommand; -c and -C take a value.
  while (i < args.length && args[i].startsWith('-')) {
    i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
  }
  const word = /^[a-z][a-z-]{0,30}$/;
  const sub = args[i];
  if (sub === undefined || !word.test(sub)) return 'other';
  const next = args[i + 1];
  // Asked of any folder a task or a session log names, gone or not; kept apart from `branch -D`.
  if (sub === 'branch' && next === '--show-current')
    return 'branch show-current';
  return WITH_ACTION.has(sub) && next !== undefined && word.test(next)
    ? `${sub} ${next}`
    : sub;
}

/** Subcommands whose next word is an action worth telling apart (`worktree add` vs `worktree remove`). */
const WITH_ACTION = new Set([
  'worktree',
  'stash',
  'remote',
  'submodule',
  'lfs',
  'notes',
]);
