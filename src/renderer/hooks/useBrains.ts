import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { BrainView } from '../../shared/brain';
import { api } from '../api';
import { useStore } from '../store';
import { useLiveQuery } from './useLiveQuery';

/** Bursts of `brain:changed` (a capture writes many files) collapse into one refetch. */
const DEBOUNCE_MS = 200;

/** Calls `run` (debounced) when the brain `brainId` changes, or any brain when it is null. */
export function useBrainChanged(brainId: string | null, run: () => void): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api().on('brain:changed', (e) => {
      if (brainId !== null && e.brainId !== brainId) return;
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), DEBOUNCE_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [brainId]);
}

/**
 * A `useLiveQuery` read of the brain `brainId`: `load` runs on mount and again (throttled like `useBrainChanged`)
 * when that brain changes. A null `load` asks nothing; the value resets when `brainId` changes or `load` turns null.
 * While `hidden` (a view kept mounted but not shown) a change only marks the value stale: it is read once when the
 * view shows again.
 */
export function useBrainQuery<T>(
  load: (() => Promise<T>) | null,
  brainId: string,
  hidden = false,
): { value: T | null; error: boolean; reload: () => void } {
  const hiddenNow = useRef(hidden);
  hiddenNow.current = hidden;
  const stale = useRef(false);
  const query = useLiveQuery(
    load,
    (refetch) =>
      api().on('brain:changed', (e) => {
        if (e.brainId !== brainId) return;
        if (hiddenNow.current) stale.current = true;
        else refetch();
      }),
    [brainId, load === null],
    { throttleMs: DEBOUNCE_MS },
  );
  const { reload } = query;
  useEffect(() => {
    if (hidden || !stale.current) return;
    stale.current = false;
    reload();
  }, [hidden, reload]);
  return query;
}

type BrainList = { brains: BrainView[]; loaded: boolean };
const UNLOADED: BrainList = { brains: [], loaded: false };

/**
 * The brain list, one for every mounted consumer (navigation, Home, Settings, the brain screens): one `brain:list`
 * per change however many components show it. Dropped when its last consumer unmounts.
 */
const list = {
  state: UNLOADED,
  subs: new Set<() => void>(),
  timer: undefined as ReturnType<typeof setTimeout> | undefined,
  /** Bumped when the last consumer leaves: an answer from before is dropped. */
  gen: 0,
  asked: 0,
  shown: 0,
  loading: 0,
  /** The one `brain:changed` listener, while the list has a consumer. */
  off: null as (() => void) | null,
};

const setList = (next: BrainList) => {
  list.state = next;
  for (const f of list.subs) f();
};

const loadList = () => {
  const g = list.gen;
  const n = ++list.asked;
  list.loading++;
  api()
    .invoke('brain:list')
    .then(
      (brains) => {
        // An answer older than one already shown is ignored.
        if (g !== list.gen || n < list.shown) return;
        list.shown = n;
        setList({ brains, loaded: true });
      },
      // A failed answer keeps what was shown but still counts as loaded.
      () => {
        if (g === list.gen && !list.state.loaded)
          setList({ ...list.state, loaded: true });
      },
    )
    .finally(() => {
      if (g === list.gen) list.loading--;
    });
};

const subscribeList = (fn: () => void): (() => void) => {
  list.subs.add(fn);
  list.off ??= api().on('brain:changed', () => {
    clearTimeout(list.timer);
    // Always a new fetch: one under way may answer with a list from before the change.
    list.timer = setTimeout(loadList, DEBOUNCE_MS);
  });
  // A screen that mounts shows a fresh list; screens that mount together share one call.
  if (list.loading === 0) loadList();
  return () => {
    list.subs.delete(fn);
    if (list.subs.size > 0) return;
    clearTimeout(list.timer);
    list.timer = undefined;
    list.gen++;
    list.loading = 0;
    list.state = UNLOADED;
    list.off?.();
    list.off = null;
  };
};

const listNow = (): BrainList => list.state;

/** How many `brain:list` calls were made so far: an answer numbered at most this was asked before now. */
export const brainListAsks = (): number => list.asked;

/**
 * The window's one brain list, for code outside React: `fn` gets every new answer with the number of its call
 * (failed answers are skipped). Subscribing asks for a fresh list. Returns the unsubscribe.
 */
export function watchBrainList(
  fn: (brains: BrainView[], asked: number) => void,
): () => void {
  let last = listNow().brains;
  return subscribeList(() => {
    const { brains, loaded } = listNow();
    if (!loaded || brains === last) return;
    last = brains;
    fn(brains, list.shown);
  });
}

/** Every brain, fetched on mount and again when one changes; `loaded` once the first answer came. */
function useBrainList(): BrainList {
  return useSyncExternalStore(subscribeList, listNow);
}

/** Every brain, fetched on mount and again when one changes. */
export function useBrains(): BrainView[] {
  return useBrainList().brains;
}

/** The brains that are not archived, and whether `brain:list` has answered yet. */
export function useActiveBrainsLoaded(): {
  brains: BrainView[];
  loaded: boolean;
} {
  const { brains, loaded } = useBrainList();
  const active = useMemo(() => brains.filter((b) => !b.archived), [brains]);
  return { brains: active, loaded };
}

/** The brains that are not archived: what "the project has a brain" means in the first-run steps. */
export function useActiveBrains(): BrainView[] {
  return useActiveBrainsLoaded().brains;
}

/**
 * One brain, fetched on mount and again when it changes; null until loaded or when it is gone. The first answer is
 * the brain as the list has it (no `health`: that costs git calls and a read of every page and source), so the page
 * shows at once; the full one follows. A failed read keeps the brain it had (`failed` says so, `reload` reads
 * again), so a page that showed a brain never falls back to Loading.
 */
export function useBrainState(brainId: string): {
  brain: BrainView | null;
  failed: boolean;
  reload: () => void;
} {
  const [brain, setBrain] = useState<BrainView | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    api()
      .invoke('brain:get', brainId)
      .then(
        (b) => {
          // The steps of a job that ended are not shown again.
          if (b)
            useStore
              .getState()
              .dropJobProgress(
                b.jobs.filter((j) => j.status !== 'running').map((j) => j.id),
              );
          setBrain(b);
          setFailed(false);
        },
        () => setFailed(true),
      );
  }, [brainId]);
  useEffect(() => {
    let live = true;
    api()
      .invoke('brain:list')
      .then(
        (all) => {
          const quick = all.find((b) => b.id === brainId);
          // Never over the full answer, should that come first.
          if (live && quick) setBrain((b) => b ?? quick);
        },
        () => undefined,
      );
    load();
    return () => {
      live = false;
    };
  }, [brainId, load]);
  useBrainChanged(brainId, load);
  return { brain, failed, reload: load };
}

/** The brain of a task's project, null when it has none; fetched on mount and again when that brain changes. */
export function useTaskBrain(taskId: string): BrainView | null {
  const [brain, setBrain] = useState<BrainView | null>(null);
  const load = useCallback(() => {
    api()
      .invoke('brain:forTask', taskId)
      // A failed refetch keeps what was shown; only a successful answer (null: no brain) clears it.
      .then(setBrain, () => undefined);
  }, [taskId]);
  useEffect(load, [load]);
  useBrainChanged(brain?.id ?? null, load);
  return brain;
}
