import { useEffect } from 'react';
import { useStore } from '../../store';

/**
 * Says that a view shows an ask's thread (by its key) for as long as `showing` holds: a run that ends there gets
 * no sign, and one that ended unseen is seen.
 */
export function useAskOnScreen(key: string, showing = true): void {
  useEffect(() => {
    if (!showing) return;
    useStore.getState().setAskOnScreen(key, true);
    return () => useStore.getState().setAskOnScreen(key, false);
  }, [key, showing]);
}
