import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';
import { useBrainQuery } from '../../../hooks/useBrains';
import { trackBrain, type BrainAction } from '../brainActions';

/**
 * A brain's ways of working, its training and what waits for a look; read again when the brain changes. The Brain
 * screen reads it whatever tab is in front: the tab counts what waits.
 */
export const useWays = (brainId: string, on: boolean) =>
  useBrainQuery(
    on ? () => api().invoke('brain:ways:view', brainId) : null,
    brainId,
  );
export type Ways = ReturnType<typeof useWays>;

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
