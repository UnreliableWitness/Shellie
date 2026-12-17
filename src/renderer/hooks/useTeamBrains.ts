import { useEffect, useMemo, useState } from 'react';
import type { DiscoveredBrain } from '../../shared/brainShare';
import { api } from '../api';
import { useBrains } from './useBrains';

/** A shared brain of a project's team that this person has not joined. */
export type TeamBrain = { connectionId: string; brain: DiscoveredBrain };

/**
 * The team brain of each project, in the order of `connectionIds`, at most one per project. A project with a brain
 * of its own gets none, and one that cannot be searched is left out without hiding the others. Archived brains count
 * as one of its own on purpose: someone who left a shared brain and archived it would be asked again for good.
 */
export function useTeamBrains(connectionIds: readonly string[]): TeamBrain[] {
  const key = connectionIds.join('\n');
  const [found, setFound] = useState<Record<string, DiscoveredBrain>>({});
  const local = useBrains();
  useEffect(() => {
    let live = true;
    setFound({});
    for (const id of key === '' ? [] : key.split('\n'))
      api()
        .invoke('brain:discover', id)
        .then(
          (d) => {
            if (live && d[0]) setFound((f) => ({ ...f, [id]: d[0] }));
          },
          () => undefined,
        );
    return () => {
      live = false;
    };
  }, [key]);
  return useMemo(
    () =>
      connectionIds.flatMap((connectionId) => {
        const brain = found[connectionId];
        return brain && !local.some((b) => b.connectionId === connectionId)
          ? [{ connectionId, brain }]
          : [];
      }),
    // `key` stands for `connectionIds`: a new array of the same ids is the same list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, found, local],
  );
}
