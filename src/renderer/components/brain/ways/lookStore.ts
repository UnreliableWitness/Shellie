import { useCallback } from 'react';
import { create } from 'zustand';
import { isWayPath, type WayWords } from '../../../../shared/ways';
import { firstTicks, type ReviewRow, type Ticks } from './reviewRows';
import type { WayDraft } from './wayWords';

/** What a person did on a brain's Ways of working tab and did not send yet. */
export type LookState = {
  /** The rows the look opened with and their ticks; null until a person can see any, and once the list is empty. */
  opened: Ticks | null;
  /** What a person ticked and unticked since. */
  ticks: Ticks;
  /** The words in an open form, by page or staged way. */
  drafts: ReadonlyMap<string, WayDraft>;
  /** What was made of the words of ways that wait, by staged way. */
  words: ReadonlyMap<string, WayWords>;
};
const EMPTY: LookState = {
  opened: null,
  ticks: new Map(),
  drafts: new Map(),
  words: new Map(),
};

/**
 * Per brain, for the life of the window: leaving the Brain screen must not tick again what was unticked, nor make a way
 * that came in during the look one that was seen. Memory only: after a restart the look opens anew.
 */
const useLooks = create<{ byBrain: Record<string, LookState> }>(() => ({
  byBrain: {},
}));

export const resetLooks = () => useLooks.setState({ byBrain: {} });

export function useLookState(brainId: string) {
  const state = useLooks((s) => s.byBrain[brainId] ?? EMPTY);
  const update = useCallback(
    (change: (was: LookState) => LookState) =>
      useLooks.setState((s) => {
        const was = s.byBrain[brainId] ?? EMPTY;
        const next = change(was);
        return next === was
          ? s
          : { byBrain: { ...s.byBrain, [brainId]: next } };
      }),
    [brainId],
  );
  return { state, update };
}

/** The map without the keys that go; the same one when all stay. */
function only<V>(
  map: ReadonlyMap<string, V>,
  stays: (key: string) => boolean,
): ReadonlyMap<string, V> {
  const left = [...map].filter(([key]) => stays(key));
  return left.length === map.size ? map : new Map(left);
}

/**
 * The state for the list as it is now: opened when `shown` with something to look at, closed when the list is empty,
 * without what waits no more. The words typed on a way's own card stay.
 */
export function settled(
  was: LookState,
  rows: ReviewRow[],
  shown: boolean,
): LookState {
  const keys = new Set(rows.map((r) => r.key));
  const listed = (key: string) => keys.has(key);
  const opened = !rows.length
    ? null
    : was.opened
      ? only(was.opened, listed)
      : shown
        ? firstTicks(rows)
        : null;
  const next: LookState = {
    opened,
    ticks: only(was.ticks, listed),
    drafts: only(was.drafts, (key) => isWayPath(key) || listed(key)),
    words: only(was.words, listed),
  };
  return next.opened === was.opened &&
    next.ticks === was.ticks &&
    next.drafts === was.drafts &&
    next.words === was.words
    ? was
    : next;
}
