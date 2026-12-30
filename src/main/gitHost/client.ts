import { errorOf, HostClient, type Starter } from '../programHost/client';
import {
  aborted,
  GitAbortedError,
  GitTimeoutError,
  runGitHere,
  type GitJob,
  type GitRun,
} from '../services/gitRun';
import { gitOperation, type PerfStats } from '../telemetry/perf';

export type GitHostStarter = Starter<GitJob, string>;

/** Main's side of the git host. */
export class GitHostClient extends HostClient<GitJob, string> {
  constructor({
    stats,
    onSlowStart,
    runHere = runGitHere,
    ...o
  }: {
    start: GitHostStarter;
    /** Starting a git process blocked the host for `ms`. */
    onSlowStart?: (args: string[], ms: number) => void;
    runHere?: GitRun;
    readyTimeoutMs?: number;
    /** Gets `git.wait.ms` (from `run` until the host started the process) and `git.start.ms` (the start itself). */
    stats?: PerfStats;
    now?: () => number;
  }) {
    super({
      ...o,
      name: 'git',
      runHere,
      aborted: (job) => aborted(job.args),
      errorOf: (m) =>
        m.kind === 'timeout'
          ? new GitTimeoutError(m.message)
          : m.kind === 'aborted'
            ? new GitAbortedError(m.message)
            : errorOf(m),
      onSlowStart: (job, ms) => onSlowStart?.(job.args, ms),
      onStarted: (job, waitMs, startMs) => {
        if (!stats) return;
        const op = gitOperation(job.args);
        stats.record('git.wait.ms', op, waitMs);
        stats.record('git.start.ms', op, startMs);
      },
    });
  }
}
