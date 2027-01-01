import { useEffect, useMemo, useRef, useState } from 'react';
import type { FetchState } from '../../../shared/projectFetch';
import type { RepositoryRole } from '../../../shared/projectPages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { useStore } from '../../store';
import { useProjectFetches } from '../brain/project/useProjectFetches';

/** A repository the project began with, and where it is on this computer. */
export type Mine = {
  name: string;
  role: RepositoryRole;
  identity: string;
  /** Its id here once it can be used. */
  repoId: string | null;
  fetch: FetchState | undefined;
  /** Whether it is known where it is. */
  known: boolean;
};

/** The repositories a GitHub project began with, as their downloads go and as this computer has them. */
export function useProjectHere({ id, github }: Connection): Mine[] {
  const states = useProjectFetches(id);
  const repos = useStore((s) => s.repos);
  const [here, setHere] = useState<Record<string, string | null>>({});
  const began = useMemo(
    () =>
      github
        ? (
            github.startsWith ??
            (github.repository
              ? [{ name: github.repository, role: 'work' as const }]
              : [])
          ).map((r) => ({
            ...r,
            identity:
              remoteIdentity(`https://github.com/${github.owner}/${r.name}`) ??
              '',
          }))
        : [],
    [github],
  );
  const asked = useRef(0);
  const owner = github?.owner;
  // Again when this computer's repositories change: a folder was chosen, or one was removed.
  useEffect(() => {
    if (!owner) return;
    const n = ++asked.current;
    void Promise.all(
      began.map((r) =>
        api()
          .invoke('addProject:state', owner, r.name)
          .then(
            (s) =>
              [
                r.name,
                s.projectId === id ? (s.here?.repoId ?? null) : null,
              ] as const,
            () => [r.name, null] as const,
          ),
      ),
    ).then((all) => {
      if (n === asked.current) setHere(Object.fromEntries(all));
    });
    return () => {
      asked.current++;
    };
  }, [owner, id, began, repos]);
  return began.map((r) => {
    const fetch = states?.[r.identity];
    return {
      ...r,
      fetch,
      repoId: fetch?.state === 'done' ? fetch.repoId : (here[r.name] ?? null),
      known: states !== null && (fetch !== undefined || r.name in here),
    };
  });
}
