import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import type { Lesson } from '../../../../shared/lessons';
import { api } from '../../../api';
import { askBrain } from '../../../hooks/brainAnswers';
import { useBrainQuery } from '../../../hooks/useBrains';
import { useWindowHidden } from '../../../hooks/useWindowHidden';
import { trackBrain, type BrainAction } from '../brainActions';
import { reviewRows } from '../../../../shared/waysReview';

/**
 * A brain's ways of working, its training and what waits for a look; read again when the brain changes, or once
 * it is `shown` again with the window in sight. The same object until something in it changes.
 */
export function useWays(brainId: string, on: boolean, shown = true) {
  const windowHidden = useWindowHidden();
  const { value, error, reload, reread } = useBrainQuery(
    on ? () => api().invoke('brain:ways:view', brainId) : null,
    brainId,
    !shown || windowHidden,
  );
  return useMemo(
    () => ({ value, error, reload, reread }),
    [value, error, reload, reread],
  );
}
export type Ways = ReturnType<typeof useWays>;

/** What tasks taught and waits for a person's yes, read again when the brain changes. */
export function useLessons(brainId: string, on: boolean): Lesson[] {
  const { value } = useBrainQuery(
    on ? () => askBrain('brain:lessons:list', brainId) : null,
    brainId,
    useWindowHidden(),
  );
  return value ?? NO_LESSONS;
}
const NO_LESSONS: Lesson[] = [];

/**
 * How many rows wait for a look, for the tab: from the ways themselves while the tab is `shown`, else from main, which
 * then sends a number and not every page. The last number stands until the next one is known.
 */
export function useWaysWaiting(
  brainId: string,
  on: boolean,
  view: Ways['value'],
  shown: boolean,
): number {
  const windowHidden = useWindowHidden();
  // Not asked beside the ways when the brain opens on their tab.
  const [asks, setAsks] = useState(!shown);
  if (!shown && !asks) setAsks(true);
  const { value: counted } = useBrainQuery(
    on && asks
      ? async () => ({ n: await askBrain('brain:ways:count', brainId) })
      : null,
    brainId,
    shown || windowHidden,
  );
  const [waiting, setWaiting] = useState(0);
  const listed = useRef(false);
  listed.current = shown && view !== null;
  useEffect(() => {
    // An answer that comes in once the list is there is of before it.
    if (counted && !listed.current) setWaiting(counted.n);
  }, [counted]);
  useEffect(() => {
    if (view) setWaiting(reviewRows(view.staged, view.ways).rows.length);
  }, [view]);
  return waiting;
}

/**
 * What a person does with the ways, one thing at a time, `busy` until the ways were read again. `run` counts the
 * action, says whether it worked and keeps why not in `error`, to show in place until `clear`.
 */
export function useWaysAct(reread: () => Promise<void>) {
  const [busy, setBusy] = useState<BrainAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const run = useCallback(
    async (
      action: BrainAction,
      call: () => Promise<unknown>,
    ): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      setBusy(action);
      setError(null);
      trackBrain(action);
      try {
        await call();
        await reread();
        return true;
      } catch (e) {
        setError(errorMessage(e));
        return false;
      } finally {
        running.current = false;
        setBusy(null);
      }
    },
    [reread],
  );
  const clear = useCallback(() => setError(null), []);
  return { busy, error, run, clear };
}
