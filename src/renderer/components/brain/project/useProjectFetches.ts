import { useEffect, useState } from 'react';
import type { FetchState } from '../../../../shared/projectFetch';
import { api } from '../../../api';

/** No fetch known (yet). */
export const NO_FETCHES: Record<string, FetchState> = {};

/**
 * How each repository's fetch of a connection's project goes, by identity: read on mount and again on every
 * `project:fetchChanged` of that connection. Null until the first read answered (the join screen waits for it);
 * empty without a connection, or when the read fails. The Project view and the join screen both use it.
 */
export function useProjectFetches(
  connectionId: string | null,
): Record<string, FetchState> | null {
  const [states, setStates] = useState<Record<string, FetchState> | null>(null);
  useEffect(() => {
    setStates(connectionId ? null : NO_FETCHES);
    if (!connectionId) return;
    let live = true;
    const load = () =>
      void api()
        .invoke('project:fetchStates', connectionId)
        .then(
          (s) => live && setStates(s),
          // Not known: the screens say what the brain's pages and this computer say.
          () => live && setStates((now) => now ?? NO_FETCHES),
        );
    load();
    const off = api().on('project:fetchChanged', (e) => {
      if (e.connectionId === connectionId) load();
    });
    return () => {
      live = false;
      off();
    };
  }, [connectionId]);
  return states;
}

/** How many fetches wait or run. */
export const fetchingCount = (states: Record<string, FetchState>): number =>
  Object.values(states).filter(
    (s) => s.state === 'waiting' || s.state === 'fetching',
  ).length;
