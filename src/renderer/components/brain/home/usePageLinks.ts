import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import {
  isLinkRefusal,
  type PageLinksView,
} from '../../../../shared/pageLinks';
import { api } from '../../../api';
import { askBrain } from '../../../hooks/brainAnswers';
import { useLiveQuery } from '../../../hooks/useLiveQuery';

/** Batches of changes are asked for once. */
const THROTTLE_MS = 400;

export type PageLinks = {
  /** Null until it is read. */
  view: PageLinksView | null;
  /** The reading, or the last thing asked for, did not work. */
  failed: boolean;
  /** Why the last thing asked for did not work, as main said it; null when the reading failed or nothing did. */
  message: string | null;
  /** The failure is one of Shellie's own fixed refusals: asking again changes nothing, so there is no Try again. */
  refused: boolean;
  /** A call is on its way: the buttons wait for it. */
  busy: boolean;
  start(): void;
  stop(): void;
  undo(pass: string): void;
  remove(page: string, repository: string): void;
  answer(page: string, repository: string, yes: boolean): void;
  /** Does again what did not work. */
  retry(): void;
  /** Puts away the line of a refused call. */
  dismiss(): void;
};

/**
 * What the brain's Home shows about connecting pages to the parts (`brain:links:view`), read again when the brain
 * changes (main says so after each action and each batch), and the actions on it. A call that fails sets `failed` and
 * keeps main's sentence; `retry` does it again, `dismiss` puts away one of Shellie's fixed refusals.
 */
export function usePageLinks(brainId: string, active: boolean): PageLinks {
  const { value, error, reload } = useLiveQuery(
    active ? () => askBrain('brain:links:view', brainId) : null,
    (refetch) =>
      api().on('brain:changed', (e) => e.brainId === brainId && refetch()),
    [brainId, active],
    { throttleMs: THROTTLE_MS },
  );
  /** The message of the last call that failed, '' when it had none; null when none failed. */
  const [failedCall, setFailedCall] = useState<string | null>(null);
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
        setFailedCall(null);
        call().then(
          () => {
            inFlight.current = false;
            setBusy(false);
            reload();
          },
          (e: unknown) => {
            inFlight.current = false;
            setBusy(false);
            // The preload hands on main's sentence without Electron's wrapper.
            setFailedCall(errorMessage(e));
          },
        );
      };
      go();
    },
    [reload],
  );
  return {
    view: value,
    failed: failedCall !== null || error,
    message: failedCall || null,
    refused: failedCall !== null && isLinkRefusal(failedCall),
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
      if (failedCall !== null && again.current) again.current();
      else reload();
    },
    dismiss: () => setFailedCall(null),
  };
}
