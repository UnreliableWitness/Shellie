import { useCallback, useRef, useState } from 'react';
import type { PageLinksView } from '../../../../shared/pageLinks';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/** Batches of changes are asked for once. */
const THROTTLE_MS = 400;

export type PageLinks = {
  /** Null until it is read. */
  view: PageLinksView | null;
  /** The reading, or the last thing asked for, did not work. */
  failed: boolean;
  /** A call is on its way: the buttons wait for it. */
  busy: boolean;
  start(): void;
  stop(): void;
  undo(pass: string): void;
  remove(page: string, repository: string): void;
  answer(page: string, repository: string, yes: boolean): void;
  /** Does again what did not work. */
  retry(): void;
};

/**
 * What the brain's Home shows about connecting pages to the parts (`brain:links:view`), read again when the brain
 * changes (main says so after each action and each batch), and the actions on it. A call that fails sets `failed`;
 * `retry` does it again.
 */
export function usePageLinks(brainId: string, active: boolean): PageLinks {
  const { value, error, reload } = useLiveQuery(
    active ? () => api().invoke('brain:links:view', brainId) : null,
    (refetch) =>
      api().on('brain:changed', (e) => e.brainId === brainId && refetch()),
    [brainId, active],
    { throttleMs: THROTTLE_MS },
  );
  const [failedCall, setFailedCall] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const again = useRef<(() => void) | null>(null);
  const run = useCallback(
    (call: () => Promise<unknown>) => {
      const go = () => {
        // One call at a time: a second press while one runs is ignored.
        if (inFlight.current) return;
        inFlight.current = true;
        again.current = go;
        setBusy(true);
        // A new call from any button clears what the last one left.
        setFailedCall(false);
        call().then(
          () => {
            inFlight.current = false;
            setBusy(false);
            reload();
          },
          () => {
            inFlight.current = false;
            setBusy(false);
            setFailedCall(true);
          },
        );
      };
      go();
    },
    [reload],
  );
  return {
    view: value,
    failed: failedCall || error,
    busy,
    start: () => run(() => api().invoke('brain:links:start', brainId)),
    stop: () => run(() => api().invoke('brain:links:stop', brainId)),
    undo: (pass) => run(() => api().invoke('brain:links:undo', brainId, pass)),
    remove: (page, repository) =>
      run(() => api().invoke('brain:links:remove', brainId, page, repository)),
    answer: (page, repository, yes) =>
      run(() =>
        api().invoke('brain:links:answer', brainId, page, repository, yes),
      ),
    retry: () => {
      if (failedCall && again.current) again.current();
      else reload();
    },
  };
}
