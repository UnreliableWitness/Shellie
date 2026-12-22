import { useEffect, useRef } from 'react';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/** Bursts of events (a sync, a save's two events) read once. */
const THROTTLE_MS = 200;
/** Coming back to the window reads again only what is older than this, as the Project view does. */
const FOCUS_READ_AFTER_MS = 30_000;

/**
 * Something of one repository that main reads from its brain's pages: read again when the repositories change or that
 * brain does (`brainId` absent: any brain; null: none), and with `focus` when the person comes back to the window.
 * While `hidden` a change is only remembered, and read once when the view shows again.
 */
export function useProjectRead<T>(
  load: () => Promise<T>,
  o: { brainId?: string | null; hidden?: boolean; focus?: boolean },
  deps: unknown[],
): { value: T | null; error: boolean; reload: () => void } {
  const { brainId, hidden = false, focus = false } = o;
  const hiddenNow = useRef(hidden);
  hiddenNow.current = hidden;
  const stale = useRef(false);
  const readAt = useRef(0);
  const query = useLiveQuery(
    () => {
      readAt.current = Date.now();
      return load();
    },
    (refetch) => {
      const heard = () => {
        if (hiddenNow.current) stale.current = true;
        else refetch();
      };
      const offs = [
        api().on('repos:changed', heard),
        api().on('brain:changed', (e) => {
          if (brainId === undefined || e.brainId === brainId) heard();
        }),
      ];
      const onFocus = () => {
        if (Date.now() - readAt.current >= FOCUS_READ_AFTER_MS) heard();
      };
      if (focus) window.addEventListener('focus', onFocus);
      return () => {
        offs.forEach((off) => off());
        window.removeEventListener('focus', onFocus);
      };
    },
    [...deps, brainId, focus],
    { throttleMs: THROTTLE_MS },
  );
  const { reload } = query;
  useEffect(() => {
    if (hidden || !stale.current) return;
    stale.current = false;
    reload();
  }, [hidden, reload]);
  return query;
}
