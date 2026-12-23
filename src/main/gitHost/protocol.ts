import type { GitJob } from '../services/gitRun';

/**
 * The messages between main and the git host, a utility process that starts git. On Windows, libuv's spawn calls
 * CreateProcessW synchronously, and that was seen to take 5 s: in the host it blocks the host, not the window.
 * `n` numbers one command.
 */
export type ToGitHost =
  | {
      t: 'run';
      n: number;
      job: GitJob;
      /** git's stderr is wanted as it arrives. */
      stderr?: true;
    }
  /** Stops a command; it then fails as `aborted`. Ignored for one that is done. */
  | { t: 'cancel'; n: number };

export type FromGitHost =
  /** The host is loaded; main sends nothing before it. */
  | { t: 'ready' }
  /** This command's process is started; that took `ms`. The host's first message about a command. */
  | { t: 'started'; n: number; ms: number }
  /** Starting this command's process took `ms`; only sent when that is long. */
  | { t: 'slowStart'; n: number; ms: number }
  | { t: 'stderr'; n: number; text: string }
  | { t: 'done'; n: number; stdout: string }
  | {
      t: 'failed';
      n: number;
      kind: 'timeout' | 'aborted' | 'error';
      message: string;
      /** git's exit code, or the system's error code (ENOENT). */
      code?: number | string;
      stderr?: string;
    };
