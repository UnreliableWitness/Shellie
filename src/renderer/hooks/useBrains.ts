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

/**
 * Calls `run` (debounced) when the brain `brainId` changes, or any brain when it is null. A `run` that returns a
 * promise is not called again while it is under way: changes in the meantime are one more call when it is done, so
 * slow reads do not pile up. With `shown` (for a read that is only looked at) it is called only while that is true
 * and the window is visible; a change in the meantime is one call once it is.
 */
export function useBrainChanged(
  brainId: string | null,
  run: () => unknown,
  shown?: boolean,
): void {
  const latest = useRef({ run, shown });
  latest.current = { run, shown };
  const catchUp = useRef<() => void>(() => undefined);
  // Outlives a change of `brainId`: a task's brain is known only after its first read, and a change during it counts.
  const stale = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    let running = false;
    const go = () => {
      const now = latest.current;
      if (!live || !stale.current || running) return;
      if (now.shown === false || (now.shown && document.hidden)) return;
      stale.current = false;
      running = true;
      const done = () => {
        running = false;
        go();
      };
      Promise.resolve(now.run()).then(done, done);
    };
    catchUp.current = go;
    const off = api().on('brain:changed', (e) => {
      if (brainId !== null && e.brainId !== brainId) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        stale.current = true;
        go();
      }, DEBOUNCE_MS);
    });
    document.addEventListener('visibilitychange', go);
    go();
    return () => {
      live = false;
      off();
      if (timer !== undefined) stale.current = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', go);
    };
  }, [brainId]);
  useEffect(() => {
    if (shown) catchUp.current();
  }, [shown]);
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
): {
  value: T | null;
  error: boolean;
  reload: () => void;
  reread: () => Promise<void>;
} {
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

type BrainList = {
  brains: BrainView[];
  loaded: boolean;
  /** Nothing could be read yet: an empty list says nothing then. */
  failed?: true;
};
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
          setList({ ...list.state, loaded: true, failed: true });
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

/** The brains of the window's list that are not archived, for code outside React; empty while nothing shows the list. */
export const activeBrainsNow = (): BrainView[] =>
  listNow().brains.filter((b) => !b.archived);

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
export function useBrainList(): BrainList {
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
  failed: boolean;
} {
  const { brains, loaded, failed = false } = useBrainList();
  const active = useMemo(() => brains.filter((b) => !b.archived), [brains]);
  return { brains: active, loaded, failed };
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
  const load = useCallback(
    () =>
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
        ),
    [brainId],
  );
  useEffect(() => {
    let live = true;
    // The window's list, when it has the brain: no second `brain:list` beside `brain:get`.
    const listed = listNow().brains;
    const had = listed.some((b) => b.id === brainId);
    (had ? Promise.resolve(listed) : api().invoke('brain:list')).then(
      (all) => {
        const quick = all.find((b) => b.id === brainId);
        // Never over the full answer, should that come first.
        if (live && quick) setBrain((b) => b ?? quick);
      },
      () => undefined,
    );
    void load();
    return () => {
      live = false;
    };
  }, [brainId, load]);
  // Also while the window is away: a share that waits on its sync goes on when this says the sync ended.
  useBrainChanged(brainId, load);
  const reload = useCallback(() => void load(), [load]);
  return { brain, failed, reload };
}

/**
 * The brain of a task's project, null when it has none; fetched on mount and again when that brain changes. Not
 * `shown` (a task kept mounted behind another page): a change is read once, when it shows again.
 */
export function useTaskBrain(taskId: string, shown = true): BrainView | null {
  const [brain, setBrain] = useState<BrainView | null>(null);
  const latest = useRef(brain);
  const load = useCallback(
    () =>
      api()
        .invoke('brain:forTask', taskId)
        .then(
          (next) => {
            // The same answer again: the task's tabs do not render for it.
            if (JSON.stringify(latest.current) === JSON.stringify(next)) return;
            latest.current = next;
            setBrain(next);
          },
          // A failed refetch keeps what was shown; only a successful answer (null: no brain) clears it.
          () => undefined,
        ),
    [taskId],
  );
  useEffect(() => void load(), [load]);
  useBrainChanged(brain?.id ?? null, load, shown);
  return brain;
}
