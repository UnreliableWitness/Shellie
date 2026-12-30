import { errorMessage } from '../../shared/errors';
import type { FromHost, Run, ToHost } from './protocol';

/** Starting a program usually takes tens of milliseconds; from this long on, main is told. */
const SLOW_START_MS = 1000;
/** Messages of output main may have waiting; then the program's output is not read until main catches up. */
const MAX_UNREAD = 16;

type Running = {
  stop: AbortController;
  /** `stdout` messages main has not answered. */
  unread: number;
  caughtUp?: () => void;
};

type Kind = Extract<FromHost<unknown>, { t: 'failed' }>['kind'];

/** The helper process's side: runs commands and posts how they ended. */
export function createHost<J, R>(
  post: (m: FromHost<R>) => void,
  run: Run<J, R>,
  {
    now = () => performance.now(),
    kindOf = () => 'error',
  }: { now?: () => number; kindOf?: (e: unknown) => Kind } = {},
): (m: ToHost<J>) => void {
  /** The commands not done yet. */
  const running = new Map<number, Running>();
  const handle = (m: ToHost<J>) => {
    if (m.t === 'cancel') {
      running.get(m.n)?.stop.abort();
      return;
    }
    if (m.t === 'read') {
      const c = running.get(m.n);
      if (!c) return;
      c.unread--;
      c.caughtUp?.();
      c.caughtUp = undefined;
      return;
    }
    const { n, job } = m;
    const command: Running = { stop: new AbortController(), unread: 0 };
    running.set(n, command);
    const t0 = now();
    const ended = run(job, {
      signal: command.stop.signal,
      ...(m.stdout
        ? {
            onStdout: (text: string) => {
              post({ t: 'stdout', n, text });
              if (++command.unread < MAX_UNREAD) return;
              return new Promise<void>((resolve) => {
                command.caughtUp = resolve;
              });
            },
          }
        : {}),
      ...(m.stderr
        ? { onStderr: (text: string) => post({ t: 'stderr', n, text }) }
        : {}),
    });
    // The process is started before `run` returns, so this is how long the start blocked.
    const ms = now() - t0;
    post({ t: 'started', n, ms });
    if (ms >= SLOW_START_MS) post({ t: 'slowStart', n, ms });
    ended
      .finally(() => running.delete(n))
      .then(
        (result) => post({ t: 'done', n, result }),
        (e: unknown) => post(failure(n, e, kindOf(e))),
      );
  };
  post({ t: 'ready' });
  return handle;
}

function failure(n: number, e: unknown, kind: Kind): FromHost<never> {
  const { code, stderr } = (e ?? {}) as { code?: unknown; stderr?: unknown };
  return {
    t: 'failed',
    n,
    kind,
    message: errorMessage(e),
    ...(typeof code === 'number' || typeof code === 'string' ? { code } : {}),
    ...(typeof stderr === 'string' ? { stderr } : {}),
  };
}
