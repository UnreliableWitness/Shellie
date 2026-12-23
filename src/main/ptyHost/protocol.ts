/**
 * The messages between main and the pty host (a utility process that runs headless jobs, #271; terminals live in the
 * terminal host). On Windows, libuv's spawn calls CreateProcessW synchronously, which can take over a second
 * (on-access scanning of a large executable); in the host that blocks the host, not main.
 * `n` numbers one run.
 */
export type ToHost =
  | {
      t: 'run';
      n: number;
      command: string;
      args: string[];
      cwd: string;
      input: string;
      timeoutMs: number;
      /** The whole environment, as main built it. */
      env: Record<string, string>;
      /** The run's lines of standard output are wanted as they arrive (`runLines`). */
      lines?: true;
      /** As `runWithInput` takes them. */
      lineMax?: number;
      bothOutputs?: boolean;
      lineStates?: boolean;
      ownGroup?: boolean;
    }
  /** Stops a run: its process tree is killed and the run fails with `stopped`. Ignored for a run that is done. */
  | { t: 'cancelRun'; n: number };

export type FromHost =
  /** Lines a run printed since the last batch, for a run that asked (`lines`); always before its `ran` or `runError`. */
  | { t: 'runLines'; n: number; lines: string[] }
  | { t: 'ran'; n: number; stdout: string }
  | {
      t: 'runError';
      n: number;
      message: string;
      /** The error's code (ENOENT for a program that is not there). */
      code?: string;
      /** Set for a run that exited non-zero (an ExitError). */
      exit?: { exitCode: number | null; stdout: string };
    };
