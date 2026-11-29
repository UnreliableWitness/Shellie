import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrainView } from '../../shared/brain';
import { api } from '../api';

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

/** Every brain, fetched on mount and again when one changes; `loaded` once the first answer came. */
function useBrainList(): { brains: BrainView[]; loaded: boolean } {
  const [list, setList] = useState({
    brains: [] as BrainView[],
    loaded: false,
  });
  const load = useCallback(() => {
    api()
      .invoke('brain:list')
      // A failed answer keeps what was shown but still counts as loaded.
      .then(
        (brains) => setList({ brains, loaded: true }),
        () => setList((l) => ({ ...l, loaded: true })),
      );
  }, []);
  useEffect(load, [load]);
  useBrainChanged(null, load);
  return list;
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
 * shows at once; the full one follows.
 */
export function useBrain(brainId: string): BrainView | null {
  return useBrainState(brainId).brain;
}

/**
 * `useBrain` with how its last read went: a failed read keeps the brain it had (`failed` says so, `reload` reads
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
