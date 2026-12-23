import { AsyncLocalStorage } from 'node:async_hooks';

const asking = new AsyncLocalStorage<number | null>();

/** Runs a handler for the window (its `webContents` id) that asks. */
export const inWindow = <T>(id: number | null, fn: () => T): T =>
  asking.run(id, fn);

/** The window the handler that runs now was called from; null outside one. */
export const callingWindow = (): number | null => asking.getStore() ?? null;
