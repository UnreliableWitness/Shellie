import { useEffect, useState } from 'react';
import type { FetchState } from '../../../../shared/projectFetch';
import { api } from '../../../api';

/**
 * How each repository's fetch of a connection's project goes, by identity: read on mount and again on every
 * `project:fetchChanged` of that connection. Empty without a connection, or when the read fails.
 */
export function useProjectFetches(
  connectionId: string | null,
): Record<string, FetchState> {
  const [states, setStates] = useState<Record<string, FetchState>>({});
  useEffect(() => {
    setStates({});
    if (!connectionId) return;
    let live = true;
    const load = () =>
      void api()
        .invoke('project:fetchStates', connectionId)
        .then(
          (s) => live && setStates(s),
          () => undefined,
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
