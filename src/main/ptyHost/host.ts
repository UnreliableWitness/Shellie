import { errorMessage } from '../../shared/errors';
import { ExitError, runWithInput } from '../services/prSummary';
import type { FromHost, ToHost } from './protocol';

/** How often a run's lines are sent to main. */
const LINES_EVERY_MS = 250;

/**
 * The pty host's message handling (src/ptyHost.ts runs it in a utility process): starts headless runs and posts
 * their lines and results back. A cancel for a run that is done is ignored.
 */
export function createPtyHost(
  post: (m: FromHost) => void,
  run: typeof runWithInput = runWithInput,
): (m: ToHost) => void {
  /** The runs not settled yet, to cancel. */
  const runs = new Map<number, AbortController>();
  return (m) => {
    switch (m.t) {
      case 'cancelRun':
        runs.get(m.n)?.abort();
        return;
      case 'run': {
        const stop = new AbortController();
        runs.set(m.n, stop);
        // Lines go to main in batches: one message per line would flood the channel on a busy run.
        let batch: string[] = [];
        let timer: ReturnType<typeof setTimeout> | undefined;
        const flush = () => {
          clearTimeout(timer);
          timer = undefined;
          if (batch.length === 0) return;
          post({ t: 'runLines', n: m.n, lines: batch });
          batch = [];
        };
        run(
          { command: m.command, args: m.args },
          {
            cwd: m.cwd,
            input: m.input,
            timeoutMs: m.timeoutMs,
            env: m.env,
            signal: stop.signal,
            ...(m.lineMax === undefined ? {} : { lineMax: m.lineMax }),
            ...(m.bothOutputs ? { bothOutputs: true } : {}),
            ...(m.lineStates ? { lineStates: true } : {}),
            ...(m.ownGroup ? { ownGroup: true } : {}),
            ...(m.lines
              ? {
                  onLine: (line: string) => {
                    batch.push(line);
                    timer ??= setTimeout(flush, LINES_EVERY_MS);
                  },
                }
              : {}),
          },
        )
          .finally(() => {
            runs.delete(m.n);
            flush();
          })
          .then(
            (stdout) => post({ t: 'ran', n: m.n, stdout }),
            (e: unknown) => {
              const code = (e as NodeJS.ErrnoException).code;
              post({
                t: 'runError',
                n: m.n,
                message: errorMessage(e),
                ...(typeof code === 'string' ? { code } : {}),
                ...(e instanceof ExitError
                  ? { exit: { exitCode: e.exitCode, stdout: e.stdout } }
                  : {}),
              });
            },
          );
        return;
      }
    }
  };
}
