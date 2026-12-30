import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeamsLook } from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';

const EVERY_MS = 3000;

/**
 * Whether `next` shows less than `shown`: OneDrive was ok and is not, git was ok and is not, a folder or brain that
 * was listed is gone, or a brain's folder was ready and is not.
 */
export function worseThan(next: TeamsLook, shown: TeamsLook): boolean {
  if (shown.oneDrive === 'ok' && next.oneDrive !== 'ok') return true;
  if (shown.git === 'ok' && next.git !== 'ok') return true;
  if (shown.folders.some((f) => !next.folders.some((n) => n.path === f.path)))
    return true;
  return shown.brains.some((b) => {
    const n = next.brains.find((x) => x.path === b.path);
    return !n || (b.ready && !n.ready);
  });
}

/**
 * Asks now, then every 3 s while `active` and the window is visible; one question at a time. A look that is worse
 * than the one shown is taken only when the next look says it too (one odd answer must not flip a step back); a
 * better or different one at once, and so is the one `again` asks for.
 */
export function useTeamsLook(active: boolean): {
  look: TeamsLook | null;
  error: string | null;
  again: () => void;
} {
  const [look, setLook] = useState<TeamsLook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef<TeamsLook | null>(null);
  const held = useRef(false);
  const force = useRef(false);
  const busy = useRef(false);
  const run = useRef<{ live: boolean } | null>(null);
  const askRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!active) {
      askRef.current = () => undefined;
      return;
    }
    const me = { live: true };
    run.current = me;
    const ask = () => {
      if (busy.current || document.visibilityState !== 'visible') return;
      busy.current = true;
      const asked = force.current;
      force.current = false;
      new Promise<TeamsLook>((resolve) =>
        resolve(api().invoke('brain:teams:look')),
      )
        .then(
          (l) => {
            if (run.current?.live !== true) return;
            const old = shown.current;
            if (!asked && old && worseThan(l, old) && !held.current) {
              held.current = true;
            } else {
              held.current = false;
              shown.current = l;
              setLook(l);
            }
            setError(null);
          },
          (e: unknown) => {
            if (run.current?.live === true) setError(errorMessage(e));
          },
        )
        .finally(() => {
          busy.current = false;
        });
    };
    askRef.current = ask;
    const onVisible = () => ask();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(ask, EVERY_MS);
    ask();
    return () => {
      me.live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      askRef.current = () => undefined;
    };
  }, [active]);
  const again = useCallback(() => {
    force.current = true;
    askRef.current();
  }, []);
  return { look, error, again };
}
