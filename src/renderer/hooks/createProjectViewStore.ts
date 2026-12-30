import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Events } from '../../shared/ipc';
import { api } from '../api';
import { whenSeen } from './whenSeen';

/** Bursts of change events collapse into one refetch. */
const DEBOUNCE_MS = 100;

type State<V> = { view: V | null; failed: boolean };

/** Replaces a project's view, when one is shown; consumers see the new one at once. `fn` returns the same view for no change. */
export type PatchView<V> = (project: string, fn: (view: V) => V) => void;

/**
 * One view per project for every mounted consumer of it, with one `get` per change however many components show
 * it. A project's view is dropped when its last consumer unmounts, so nothing of it lingers after the active project
 * changes. What changes while the window is out of sight is read once, when it shows again. Each call makes a store of
 * its own (dreams, bots): a new per-project feature uses this, not a copy.
 */
export function createProjectViewStore<V>(options: {
  get: 'dream:get' | 'bot:get';
  /** Events after which every shown project's view is fetched again. */
  changed: readonly (keyof Events)[];
  /** Installed with the first consumer of any project, removed with the last. */
  onFirstConsumer?: (patch: PatchView<V>) => () => void;
}): ((project: string | null) => {
  view: V | null;
  failed: boolean;
  retry: () => void;
}) & {
  /** Reads a project's view again, for what no event tells; what is shown stays until then. */
  reread: (project: string) => void;
} {
  const EMPTY: State<V> = { view: null, failed: false };

  type Entry = {
    state: State<V>;
    subs: Set<() => void>;
    timer: ReturnType<typeof setTimeout> | undefined;
    /** Bumped when the last consumer leaves: an answer from before is dropped. */
    gen: number;
    asked: number;
    shown: number;
    loading: number;
    /** A change came during a fetch: that fetch may have read from before it, so one more follows. */
    again: boolean;
  };
  const entries = new Map<string, Entry>();
  /** The change listeners (and the extra one), while any project has a consumer. */
  let off: (() => void)[] | null = null;

  const entryOf = (project: string): Entry => {
    let e = entries.get(project);
    if (!e) {
      e = {
        state: EMPTY,
        subs: new Set(),
        timer: undefined,
        gen: 0,
        asked: 0,
        shown: 0,
        loading: 0,
        again: false,
      };
      entries.set(project, e);
    }
    return e;
  };

  const set = (e: Entry, next: State<V>) => {
    e.state = next;
    for (const f of e.subs) f();
  };

  const load = (project: string) => {
    const e = entryOf(project);
    const g = e.gen;
    const n = ++e.asked;
    e.loading++;
    (api().invoke(options.get, project) as Promise<V>)
      .then(
        (view) => {
          // An answer older than one already shown is ignored.
          if (g !== e.gen || n < e.shown) return;
          e.shown = n;
          set(e, { view, failed: false });
        },
        () => {
          // A failed refetch keeps what was shown; a failed first load says so.
          if (g === e.gen && !e.state.view)
            set(e, { view: null, failed: true });
        },
      )
      .finally(() => {
        if (g !== e.gen) return;
        e.loading--;
        if (e.loading > 0 || !e.again) return;
        e.again = false;
        load(project);
      });
  };

  const refetch = () => {
    for (const [id, x] of entries) {
      if (x.subs.size === 0) continue;
      clearTimeout(x.timer);
      // Always a new fetch, as one under way may answer with a view from before the change; but after that one, so
      // slow reads do not pile up.
      x.timer = setTimeout(() => reread(id), DEBOUNCE_MS);
    }
  };

  let seen: ReturnType<typeof whenSeen> | null = null;

  const reread = (project: string) => {
    const x = entries.get(project);
    if (!x || x.subs.size === 0) return;
    if (x.loading > 0) x.again = true;
    else load(project);
  };

  const patch: PatchView<V> = (project, fn) => {
    const x = entries.get(project);
    if (!x || !x.state.view) return;
    const view = fn(x.state.view);
    if (view !== x.state.view) set(x, { ...x.state, view });
  };

  const subscribeTo =
    (project: string) =>
    (fn: () => void): (() => void) => {
      const e = entryOf(project);
      e.subs.add(fn);
      if (!off) seen = whenSeen(refetch);
      const { run, stop } = seen!;
      off ??= [
        stop,
        ...options.changed.map((event) => api().on(event, run)),
        ...(options.onFirstConsumer ? [options.onFirstConsumer(patch)] : []),
      ];
      // A screen that mounts shows fresh numbers; screens that mount together share one call.
      if (e.loading === 0) load(project);
      return () => {
        e.subs.delete(fn);
        if (e.subs.size > 0) return;
        clearTimeout(e.timer);
        e.gen++;
        entries.delete(project);
        if (entries.size === 0) {
          for (const f of off ?? []) f();
          off = null;
        }
      };
    };

  const noProject = (): (() => void) => () => undefined;
  const empty = (): State<V> => EMPTY;

  /**
   * The view of `project`: fetched on mount and again after a change. `view` is null while loading, when the first
   * load failed (`failed`), and when there is no project; `retry` loads again.
   */
  const useProjectView = (project: string | null) => {
    const subscribe = useMemo(
      () => (project === null ? noProject : subscribeTo(project)),
      [project],
    );
    const current = useCallback(
      () => (project === null ? EMPTY : (entries.get(project)?.state ?? EMPTY)),
      [project],
    );
    const s = useSyncExternalStore(
      subscribe,
      project === null ? empty : current,
    );
    const retry = useCallback(() => {
      if (project === null) return;
      set(entryOf(project), EMPTY);
      load(project);
    }, [project]);
    return { ...s, retry };
  };
  return Object.assign(useProjectView, { reread });
}
