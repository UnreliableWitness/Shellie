import { useEffect, useState } from 'react';
import { api } from '../api';
import { anyFetching } from '../onboardingState';
import { useStore } from '../store';

/**
 * Whether a repository of a joined project waits or is being fetched, while there is no repository here yet: Get
 * started counts it as added. Asks nothing once a repository is here.
 */
export function useFetching(): boolean {
  const noRepos = useStore((s) => s.repos.length === 0);
  const ids = useStore((s) => s.connections.map((c) => c.id).join('\n'));
  const [fetching, setFetching] = useState(false);
  useEffect(() => {
    if (!noRepos || !ids) {
      setFetching(false);
      return;
    }
    const connectionIds = ids.split('\n');
    let live = true;
    const load = () =>
      void Promise.all(
        connectionIds.map((id) =>
          api()
            .invoke('project:fetchStates', id)
            .catch(() => ({})),
        ),
      ).then((all) => {
        if (live) setFetching(all.some(anyFetching));
      });
    load();
    const off = api().on('project:fetchChanged', load);
    return () => {
      live = false;
      off();
    };
  }, [noRepos, ids]);
  return fetching;
}
