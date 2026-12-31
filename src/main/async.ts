/** Resolves after `ms` milliseconds. */
export const sleep = (ms: number): Promise<void> =>
  new Promise((r) => setTimeout(r, ms));

/** Yields to the event loop once, so long synchronous work does not starve IPC and timers. */
export const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

/** What a `withTimeout` gives back when the time ran out and the caller has no value of its own for it. */
export const TIMED_OUT: unique symbol = Symbol('timed out');

/**
 * `promise`, or `onTimeout()` when it has not settled within `ms`. The timer is always cleared, so a
 * settled promise never keeps the process alive.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => T,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(onTimeout()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `fn` over `items` with at most `limit` calls running at once; the results in the order of `items`. When a call
 * fails no new one starts, and the first failure is thrown once the calls already running have ended: the caller
 * can clean up after it without a call still at work (a file still being copied into the folder it removes).
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  let failed = false;
  let failure: unknown;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!);
      } catch (e) {
        if (!failed) failure = e;
        failed = true;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  if (failed) throw failure;
  return out;
}

/**
 * A lock as a promise chain: each call's `f` runs after the one before it has ended, whether it resolved or failed.
 * Its own result (or failure) goes to its caller only.
 */
export function serial(): <T>(f: () => Promise<T>) => Promise<T> {
  let lock: Promise<unknown> = Promise.resolve();
  return <T>(f: () => Promise<T>): Promise<T> => {
    const run = lock.then(f, f);
    lock = run.catch(() => undefined);
    return run;
  };
}

/** The same, a lock per key: calls with the same key wait for each other. A key is forgotten once nothing waits on it. */
export function serialByKey(): <T>(
  key: string,
  f: () => Promise<T>,
) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, f: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(f, f);
    const tail = run
      .catch(() => undefined)
      .then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
    tails.set(key, tail);
    return run;
  };
}

/**
 * One call in flight per key: while a call for a key is pending, the same key gets that same promise (its result or
 * its failure) and `f` does not run again. A key is forgotten once its call has settled. `serialByKey` queues instead.
 */
export function sharedByKey(): <T>(
  key: string,
  f: () => Promise<T>,
) => Promise<T> {
  const going = new Map<string, Promise<unknown>>();
  return <T>(key: string, f: () => Promise<T>): Promise<T> => {
    const busy = going.get(key);
    if (busy) return busy as Promise<T>;
    const run = f().finally(() => {
      if (going.get(key) === run) going.delete(key);
    });
    going.set(key, run);
    return run;
  };
}

/** Runs what it is given at most `limit` at a time, in the order asked: for calls that arrive one by one. */
export function limiter(
  limit: number,
): <T>(fn: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    // A call that ends hands its place to the next one waiting.
    if (running >= limit) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
