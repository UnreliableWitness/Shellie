import { useEffect, useSyncExternalStore } from 'react';
import { whenIdleAfterPaint } from './components/brain/sky/afterPaint';

export type Pages = typeof import('./pages');

type Loaded = { pages: Pages | null; failed: boolean };
let state: Loaded = { pages: null, failed: false };
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const set = (next: Loaded) => {
  state = next;
  for (const f of subs) f();
};

/** Loads the pages' chunk, once: a second call shares the first. One that failed can be asked for again. */
export function loadPages(): Promise<void> {
  loading ??= import('./pages').then(
    (m) => set({ pages: m, failed: false }),
    (e: unknown) => {
      loading = null;
      set({ pages: null, failed: true });
      throw e;
    },
  );
  return loading;
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
const now = () => state;

/** How long the pages may wait for a quiet moment after the first paint. */
const LATEST_MS = 1_000;

/**
 * The pages, null until their chunk is there; `failed` when it could not be loaded. The launch paints its first page and loads them in the first quiet
 * moment after it, so a page is ready before anyone can click to it; one that is `wanted` already is loaded at once.
 */
export function usePages(wanted: boolean): Loaded {
  const loaded = useSyncExternalStore(subscribe, now);
  useEffect(() => {
    if (loaded.pages) return;
    // One that fails is reported as any other error (telemetry.ts).
    const load = () => void loadPages();
    if (wanted) return load();
    return whenIdleAfterPaint(load, LATEST_MS);
  }, [wanted, loaded.pages]);
  return loaded;
}
