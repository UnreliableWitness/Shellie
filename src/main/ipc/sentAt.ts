import { AsyncLocalStorage } from 'node:async_hooks';

const sent = new AsyncLocalStorage<number | null>();

/** Runs a handler for a call the renderer sent at `at` (`Date.now()`), null when not known. */
export const sentAt = <T>(at: number | null, fn: () => T): T =>
  sent.run(at, fn);

/** When the renderer sent the call whose handler runs now; null outside one or when not known. */
export const callSentAt = (): number | null => sent.getStore() ?? null;
