import { useEffect, useState } from 'react';
import { isUnderWay, type FetchState } from '../../../../shared/projectFetch';
import { api } from '../../../api';

/** No fetch known (yet). */
export const NO_FETCHES: Record<string, FetchState> = {};

/**
 * How each repository's fetch of a connection's project goes, by identity: read on mount, then as every
 * `project:fetchChanged` of that connection carries it. Null until the first read answered or an event came (the
 * join screen waits for it); empty without a connection, or when the read fails. The Project view and the join screen
 * both use it.
 */
export function useProjectFetches(
  connectionId: string | null,
): Record<string, FetchState> | null {
  const [states, setStates] = useState<Record<string, FetchState> | null>(null);
  useEffect(() => {
    setStates(connectionId ? null : NO_FETCHES);
    if (!connectionId) return;
    let live = true;
    // An event is newer than the first read: a read answered after one is dropped.
    let heard = false;
    void api()
      .invoke('project:fetchStates', connectionId)
      .then(
        (s) => live && !heard && setStates(s),
        // Not known: the screens say what the brain's pages and this computer say.
        () => live && setStates((now) => now ?? NO_FETCHES),
      );
    const off = api().on('project:fetchChanged', (e) => {
      if (e.connectionId !== connectionId) return;
      heard = true;
      setStates(e.states);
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
  Object.values(states).filter(isUnderWay).length;
