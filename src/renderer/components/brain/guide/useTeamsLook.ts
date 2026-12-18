import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeamsLook } from '../../../../shared/brainShare';
import { api } from '../../../api';

const EVERY_MS = 3000;

/** Asks now, then every 3 s while `active` and the window is visible; one question at a time. */
export function useTeamsLook(active: boolean): {
  look: TeamsLook | null;
  error: string | null;
  again: () => void;
} {
  const [look, setLook] = useState<TeamsLook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const askRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!active) {
      askRef.current = () => undefined;
      return;
    }
    let live = true;
    let busy = false;
    const ask = () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      api()
        .invoke('brain:teams:look')
        .then(
          (l) => {
            if (!live) return;
            setLook(l);
            setError(null);
          },
          (e: unknown) => {
            if (live) setError(e instanceof Error ? e.message : String(e));
          },
        )
        .finally(() => {
          busy = false;
        });
    };
    askRef.current = ask;
    const onVisible = () => ask();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(ask, EVERY_MS);
    ask();
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      askRef.current = () => undefined;
    };
  }, [active]);
  const again = useCallback(() => askRef.current(), []);
  return { look, error, again };
}
