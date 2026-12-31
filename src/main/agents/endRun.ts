import { withTimeout } from '../async';
import { ClaudeTooOld } from './claudeUnattended';
import { SettingsRefusal } from './opencodePerson';
import { UnguardedRun } from './opencodeWriteGuard';
import { programMissing, timedOut } from './run';

/** How long a stopped run may take to end before its folders are removed or rebuilt anyway. */
export const RUN_GRACE_MS = 10_000;

/** Rejects with `stopped` once `signal` aborts, without waiting for `p`. */
export const abortable = <T>(p: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('stopped'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });

/** Resolves once `p` settles, or after `ms` when it does not. */
export function settledWithin(p: Promise<unknown>, ms: number): Promise<void> {
  const done = (): void => undefined;
  return withTimeout(p.then(done, done), ms, done);
}

/** Why a run failed, as a fixed phrase: never the program's own output. */
export function runReason(
  e: unknown,
  timeoutMs: number,
  agent: string,
): string {
  if (
    e instanceof ClaudeTooOld ||
    e instanceof SettingsRefusal ||
    e instanceof UnguardedRun
  )
    return e.message;
  if (programMissing(e))
    return agent === 'OpenCode'
      ? 'OpenCode (opencode) was not found'
      : `${agent} was not found`;
  if (timedOut(e)) return `timed out after ${timeoutMs / 60_000} min`;
  return `${agent} stopped`;
}
