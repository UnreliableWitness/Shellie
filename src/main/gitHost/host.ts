import { errorMessage } from '../../shared/errors';
import {
  GitAbortedError,
  GitTimeoutError,
  runGitHere,
  type GitRun,
} from '../services/gitRun';
import type { FromGitHost, ToGitHost } from './protocol';

/** Starting git usually takes tens of milliseconds; from this long on, main is told. */
const SLOW_START_MS = 1000;

/** The git host's side (src/gitHost.ts runs it in a utility process): runs commands and posts how they ended. */
export function createGitHost(
  post: (m: FromGitHost) => void,
  run: GitRun = runGitHere,
  now: () => number = () => performance.now(),
): (m: ToGitHost) => void {
  /** The commands not done yet, to cancel. */
  const running = new Map<number, AbortController>();
  const handle = (m: ToGitHost) => {
    if (m.t === 'cancel') {
      running.get(m.n)?.abort();
      return;
    }
    const { n, job } = m;
    const stop = new AbortController();
    running.set(n, stop);
    const t0 = now();
    const ended = run(job, {
      signal: stop.signal,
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
        (stdout) => post({ t: 'done', n, stdout }),
        (e: unknown) => post(failure(n, e)),
      );
  };
  post({ t: 'ready' });
  return handle;
}

function failure(n: number, e: unknown): FromGitHost {
  const { code, stderr } = (e ?? {}) as { code?: unknown; stderr?: unknown };
  return {
    t: 'failed',
    n,
    kind:
      e instanceof GitTimeoutError
        ? 'timeout'
        : e instanceof GitAbortedError
          ? 'aborted'
          : 'error',
    message: errorMessage(e),
    ...(typeof code === 'number' || typeof code === 'string' ? { code } : {}),
    ...(typeof stderr === 'string' ? { stderr } : {}),
  };
}
