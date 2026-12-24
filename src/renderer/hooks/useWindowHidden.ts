import { useSyncExternalStore } from 'react';

const subscribe = (fn: () => void) => {
  document.addEventListener('visibilitychange', fn);
  return () => document.removeEventListener('visibilitychange', fn);
};

/** Whether the window is minimized or covered: what is only looked at need not be read then. */
export const useWindowHidden = (): boolean =>
  useSyncExternalStore(subscribe, () => document.hidden);
