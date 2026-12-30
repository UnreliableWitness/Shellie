/**
 * The messages between main and a helper process (an Electron utility process) that starts programs for it. On
 * Windows, libuv's spawn calls CreateProcessW synchronously, and that was seen to take 5 s: in the helper it blocks
 * the helper, not the window. `n` numbers one command; `J` is the command as plain data, `R` what it gives.
 */
export type ToHost<J> =
  | {
      t: 'run';
      n: number;
      job: J;
      /** Its standard output is wanted as it arrives. */
      stdout?: true;
      /** Its stderr is wanted as it arrives. */
      stderr?: true;
    }
  /** Main has handled one `stdout` message. */
  | { t: 'read'; n: number }
  /** Stops a command. Ignored for one that is done. */
  | { t: 'cancel'; n: number };

export type FromHost<R> =
  /** The host is loaded; main sends nothing before it. */
  | { t: 'ready' }
  /** This command's process is started; that took `ms`. The host's first message about a command. */
  | { t: 'started'; n: number; ms: number }
  /** Starting this command's process took `ms`; only sent when that is long. */
  | { t: 'slowStart'; n: number; ms: number }
  | { t: 'stdout'; n: number; text: string }
  | { t: 'stderr'; n: number; text: string }
  | { t: 'done'; n: number; result: R }
  | {
      t: 'failed';
      n: number;
      kind: 'timeout' | 'aborted' | 'error';
      message: string;
      /** The exit code, or the system's error code (ENOENT). */
      code?: number | string;
      stderr?: string;
    };

/** What a command can be given and asked while it runs; every runner of commands takes them. */
export type Hooks = {
  signal?: AbortSignal;
  /** A promise holds back the rest of the output until it settles. */
  onStdout?: (text: string) => void | Promise<void>;
  onStderr?: (text: string) => void;
};

export type Run<J, R> = (job: J, hooks?: Hooks) => Promise<R>;
