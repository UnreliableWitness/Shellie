import { useCallback, useEffect, useRef, useState } from 'react';
import { whenSeen } from './whenSeen';

/** For a read that main never reports changes to: read once, again on `reload`. */
export const NO_SUBSCRIBE = (): (() => void) => () => undefined;

/**
 * A value read from main and read again when main reports a change. `load` runs when `deps` change (the value
 * resets to null first; a null `load` only resets) and whenever `subscribe`'s listeners call `refetch`;
 * `subscribe` returns its unsubscribe. With `throttleMs`, refetches within that window run once, at its end.
 * `error` is true when the last load failed (the value keeps its last reading); `reload` loads again, keeping the
 * value it has until the new one comes. An answer to a request older than the latest one is ignored.
 * A change while the window is out of sight is read once, when it shows again.
 * A read that took the place of one waiting for a change, and failed, is followed by one more.
 * `reread` is `reload` for who waits for it: it resolves once no read is left to answer, whether or not it failed.
 */
export function useLiveQuery<T>(
  load: (() => Promise<T>) | null,
  subscribe: (refetch: () => void) => () => void,
  deps: unknown[],
  opts: { throttleMs?: number } = {},
): {
  value: T | null;
  error: boolean;
  reload: () => void;
  reread: () => Promise<void>;
} {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const runRef = useRef<(() => Promise<void>) | null>(null);
  const { throttleMs } = opts;
  useEffect(() => {
    setValue(null);
    setError(false);
    if (!load) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Only the latest request's answer counts: an older read that lands after a newer one is ignored.
    let latest = 0;
    let running = 0;
    let last = Promise.resolve();
    // A change during a read: one more read follows it, however many changes there were.
    let again = false;
    // A change whose own read was called off for another one, which did not succeed yet.
    let owed = false;
    const run = () => {
      // This read sees every change reported so far: they need no read of their own any more, unless it fails.
      if (timer || again) owed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      again = false;
      const n = ++latest;
      running++;
      last = load()
        .then((v) => {
          if (!live || n !== latest) return;
          owed = false;
          setValue(v);
          setError(false);
        })
        .catch(() => {
          if (!live || n !== latest) return;
          setError(true);
          if (!owed) return;
          owed = false;
          refetch();
        })
        .finally(() => {
          running--;
          if (!live || running > 0 || !again) return;
          again = false;
          void run();
        });
      return last;
    };
    const seen = whenSeen(() => {
      if (running > 0) again = true;
      else void run();
    });
    const changed = seen.run;
    const refetch = throttleMs
      ? () => {
          timer ??= setTimeout(() => {
            timer = null;
            changed();
          }, throttleMs);
        }
      : changed;
    void run();
    runRef.current = async () => {
      void run();
      let read;
      do {
        read = last;
        await read;
      } while (read !== last);
    };
    const off = subscribe(refetch);
    return () => {
      live = false;
      runRef.current = null;
      if (timer) clearTimeout(timer);
      seen.stop();
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` names what `load` and `subscribe` read
  }, [...deps, throttleMs]);
  const reload = useCallback(() => void runRef.current?.(), []);
  const reread = useCallback(async () => runRef.current?.(), []);
  return { value, error, reload, reread };
}
