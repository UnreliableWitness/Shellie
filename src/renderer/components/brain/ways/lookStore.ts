import { create } from 'zustand';
import { isWayPath, type WayWords } from '../../../../shared/ways';
import { firstTicks, type ReviewRow, type Ticks } from './reviewRows';
import { changeDraft, type WayDraft } from './wayWords';

/** What a person did on a brain's Ways of working tab and did not send yet. */
export type LookState = {
  /** The rows the look opened with and their ticks; null until a person can see any, and once all of them were sent. */
  opened: Ticks | null;
  /** What a person ticked and unticked since. */
  ticks: Ticks;
  /** The words in an open form, by page or staged way. */
  drafts: ReadonlyMap<string, WayDraft>;
  /** What was made of the words of ways that wait, by staged way. */
  words: ReadonlyMap<string, WayWords>;
  /** The rows that were sent, to keep or to drop, until they are off the list. */
  sent: ReadonlySet<string>;
};
const EMPTY: LookState = {
  opened: null,
  ticks: new Map(),
  drafts: new Map(),
  words: new Map(),
  sent: new Set(),
};

/**
 * Per brain, for the life of the window: leaving the Brain screen must not tick again what was unticked, nor make a way
 * that came in during the look one that was seen. Memory only: after a restart the look opens anew.
 */
const useLooks = create<{ byBrain: Record<string, LookState> }>(() => ({
  byBrain: {},
}));

export const resetLooks = () => useLooks.setState({ byBrain: {} });

/** One part of a brain's look: who uses it renders only when that part changes, not at each key typed in some form. */
export const useLook = <T>(brainId: string, pick: (look: LookState) => T): T =>
  useLooks((s) => pick(s.byBrain[brainId] ?? EMPTY));

/** The look as it is now, for who acts on it. */
export const lookNow = (brainId: string): LookState =>
  useLooks.getState().byBrain[brainId] ?? EMPTY;

export const updateLook = (
  brainId: string,
  change: (was: LookState) => LookState,
) =>
  useLooks.setState((s) => {
    const was = s.byBrain[brainId] ?? EMPTY;
    const next = change(was);
    return next === was ? s : { byBrain: { ...s.byBrain, [brainId]: next } };
  });

/**
 * The words being changed of one way, by its page or staged way; null when they are not. The second changes them, or
 * starts from what was made of them, else from `from`; null ends it.
 */
export function useWayDraft(
  brainId: string,
  key: string,
  from: WayWords,
): [WayDraft | null, (patch: Partial<WayDraft> | null) => void] {
  const draft = useLook(brainId, (l) => l.drafts.get(key) ?? null);
  return [
    draft,
    (patch) =>
      updateLook(brainId, (was) => ({
        ...was,
        drafts: changeDraft(was.drafts, key, was.words.get(key) ?? from, patch),
      })),
  ];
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
 * The state for the list as it is now: opened when `shown` with something to look at, without the rows that are
 * listed no more. An empty list takes only those that were sent: pages that cannot be read for a moment take their rows
 * off it, and what a person said of them must stand when they are back. A tick on a row that can only be left out now is
 * taken back, so it is not there again should the row be possible once more. The words typed on a way's own card stay.
 */
export function settled(
  was: LookState,
  rows: ReviewRow[],
  shown: boolean,
): LookState {
  const keys = new Set(rows.map((r) => r.key));
  const stays = (key: string) =>
    rows.length ? keys.has(key) : !was.sent.has(key);
  let opened = was.opened && only(was.opened, stays);
  if (!rows.length && !opened?.size) opened = null;
  else if (!opened && rows.length && shown) opened = firstTicks(rows);
  const sent = [...was.sent].filter(stays);
  let ticks = only(was.ticks, stays);
  const undone = rows.filter((r) => r.lost && ticks.get(r.key) === true);
  if (undone.length)
    ticks = new Map([...ticks, ...undone.map((r) => [r.key, 'open'] as const)]);
  const next: LookState = {
    opened,
    ticks,
    drafts: only(was.drafts, (key) => isWayPath(key) || stays(key)),
    words: only(was.words, stays),
    sent: sent.length === was.sent.size ? was.sent : new Set(sent),
  };
  return next.opened === was.opened &&
    next.ticks === was.ticks &&
    next.drafts === was.drafts &&
    next.words === was.words &&
    next.sent === was.sent
    ? was
    : next;
}
