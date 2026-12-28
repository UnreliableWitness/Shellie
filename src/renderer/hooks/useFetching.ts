import { useEffect, useState } from 'react';
import type { FetchState } from '../../shared/projectFetch';
import { api } from '../api';
import { anyFetching } from '../onboardingState';
import { useStore } from '../store';

/**
 * Whether a repository of a joined project waits or is being fetched, while there is no repository here yet: Get
 * started counts it as added. Asks nothing once a repository is here. With `only` it is about that project alone.
 */
export function useFetching(only?: string): boolean {
  const noRepos = useStore(
    (s) => !s.repos.some((r) => !only || r.connectionId === only),
  );
  const ids = useStore(
    (s) => only ?? s.connections.map((c) => c.id).join('\n'),
  );
  const [fetching, setFetching] = useState(false);
  useEffect(() => {
    if (!noRepos || !ids) {
      setFetching(false);
      return;
    }
    const connectionIds = ids.split('\n');
    let live = true;
    // Each connection's fetches: read once, then as each `project:fetchChanged` carries that connection's.
    const byConnection = new Map<string, Record<string, FetchState>>();
    const show = () =>
      setFetching([...byConnection.values()].some(anyFetching));
    void Promise.all(
      connectionIds.map((id) =>
        api()
          .invoke('project:fetchStates', id)
          .catch(() => ({}))
          .then((states) => {
            // An event that came first is newer.
            if (!byConnection.has(id)) byConnection.set(id, states);
          }),
      ),
    ).then(() => {
      if (live) show();
    });
    const off = api().on('project:fetchChanged', (e) => {
      if (!connectionIds.includes(e.connectionId)) return;
      byConnection.set(e.connectionId, e.states);
      if (live) show();
    });
    return () => {
      live = false;
      off();
    };
  }, [noRepos, ids]);
  return fetching;
}
