import { useLayoutEffect, useMemo } from 'react';
import type { WaysView } from '../../../../shared/ways';
import { END, isDecided, settled, updateLook, useLook } from './lookStore';
import {
  lookOrder,
  reviewRows,
  type ReviewRow,
} from '../../../../shared/waysReview';
import { rowStates, type Ticks } from './reviewRows';

const NO_TICKS: Ticks = new Map();
const NOTHING = { rows: [] as ReviewRow[], removed: [] as string[] };

/**
 * What waits for a person's look, how each stands and where the person is in it. Not the words in an open form: who
 * shows one reads those itself, so typing draws nothing else again.
 */
export function useProposals(
  brainId: string,
  view: WaysView | null,
  /** The tab is in front: the look opens the first time it is, with something to look at. */
  shown: boolean,
) {
  const staged = view?.staged;
  const ways = view?.ways;
  const { rows: listed, removed } = useMemo(
    () => (staged && ways ? reviewRows(staged, ways) : NOTHING),
    [staged, ways],
  );
  const rows = useMemo(() => lookOrder(listed), [listed]);
  const opened = useLook(brainId, (l) => l.opened);
  const ticks = useLook(brainId, (l) => l.ticks);
  const words = useLook(brainId, (l) => l.words);
  const sent = useLook(brainId, (l) => l.sent);
  const at = useLook(brainId, (l) => l.at);
  const read = view !== null;
  // Before it is painted: a row never shows a choice nobody made.
  useLayoutEffect(() => {
    if (read) updateLook(brainId, (was) => settled(was, rows, shown));
  }, [brainId, read, rows, shown, opened, ticks, words, sent, at]);
  const states = useMemo(
    () => rowStates(rows, opened ?? NO_TICKS, ticks),
    [rows, opened, ticks],
  );
  /** The row the person looks at; null past the last. */
  const row =
    at === END ? null : (rows.find((r) => r.key === at) ?? rows[0] ?? null);
  /** Those a person still has to say something about; not one that waits for another. */
  const toDo = rows.filter(
    (r) => !isDecided(ticks, r.key) && states.get(r.key) !== 'held',
  );
  return {
    /** In the order a person walks through them. */
    rows,
    /** In the order they came in: how they are sent. */
    listed,
    /** Waiting ways whose page a person removed: dropped with the rest. */
    removed,
    states,
    words,
    row,
    toDo,
  };
}
export type Proposals = ReturnType<typeof useProposals>;
