import { useCallback, useEffect, useRef, useState } from 'react';
import type { RepositoryChoice, TeamBrain } from '../../../shared/addProject';
import type { GithubAuth } from '../../../shared/ipc';
import { api } from '../../api';

export type Owner = {
  owner: string;
  kind: RepositoryChoice['ownerKind'];
  auth: GithubAuth;
};
type Look = {
  of: Owner;
  state: 'looking' | 'ready' | 'failed';
  brains: TeamBrain[];
};

const NONE: TeamBrain[] = [];

/**
 * The projects the team shared under these owners. Each owner is asked once; `failed` when one did not answer, or did
 * not show everything, and `again` asks those anew.
 */
export function useTeamProjects(owners: readonly Owner[]) {
  const [looks, setLooks] = useState<Record<string, Look>>({});
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const look = useCallback((of: Owner, fresh: boolean) => {
    const key = of.owner.toLowerCase();
    const put = (l: Omit<Look, 'of'>) =>
      live.current && setLooks((all) => ({ ...all, [key]: { of, ...l } }));
    put({ state: 'looking', brains: NONE });
    api()
      .invoke('addProject:brains', of.auth, of.owner, of.kind, fresh)
      .then(
        (r) =>
          put({
            state: r.unread > 0 ? 'failed' : 'ready',
            brains: r.brains,
          }),
        () => put({ state: 'failed', brains: NONE }),
      );
  }, []);

  useEffect(() => {
    for (const o of owners) {
      const key = o.owner.toLowerCase();
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      look(o, false);
    }
  }, [owners, look]);

  const all = Object.values(looks);
  return {
    of: (owner: string): TeamBrain[] =>
      looks[owner.toLowerCase()]?.brains ?? NONE,
    brains: all.flatMap((l) => l.brains),
    /** Not before each of them was asked. */
    looking:
      all.some((l) => l.state === 'looking') ||
      owners.some((o) => !looks[o.owner.toLowerCase()]),
    /** This owner did not answer yet. */
    waits: (owner: string): boolean =>
      (looks[owner.toLowerCase()]?.state ?? 'looking') === 'looking',
    failed: all.some((l) => l.state === 'failed'),
    again: () => {
      for (const l of all) if (l.state === 'failed') look(l.of, true);
    },
  };
}
