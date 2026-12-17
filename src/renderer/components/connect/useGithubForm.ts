import { useEffect, useSyncExternalStore } from 'react';

/**
 * Which GitHub connect form in Settings is open. Main holds one sign-in, so only one form may be open at a time:
 * opening one closes any other, which would otherwise share or cancel that sign-in.
 */
let open: string | null = null;
const listeners = new Set<() => void>();

const set = (key: string | null) => {
  open = key;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Whether the form `key` is open, and a setter. A form whose owner leaves the page closes. */
export function useGithubForm(key: string): [boolean, (on: boolean) => void] {
  const current = useSyncExternalStore(subscribe, () => open);
  useEffect(
    () => () => {
      if (open === key) set(null);
    },
    [key],
  );
  return [
    current === key,
    (on) => {
      if (on) set(key);
      else if (open === key) set(null);
    },
  ];
}
