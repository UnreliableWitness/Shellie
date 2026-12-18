import { useEffect, useMemo, useState } from 'react';
import type { TeamsBrain } from '../../shared/brainShare';
import { api } from '../api';
import { useStore, type Screen } from '../store';
import { useBrains } from './useBrains';

/** A shared brain of a project's team that this person has not joined: in a git repo, or in a Teams folder. */
export type TeamBrain = {
  connectionId: string;
  brain:
    | { way: 'git'; name: string; joinLink: string }
    | { way: 'teams'; name: string; folder: string };
};

/** The join screen on such a brain, opened by a "Your team has a brain" card. */
export const joinScreenOf = (
  { brain }: TeamBrain,
  from?: 'get-started',
): Screen => ({
  kind: 'brain-join',
  ...(brain.way === 'git'
    ? { link: brain.joinLink }
    : { folder: brain.folder }),
  via: 'card',
  ...(from && { from }),
});

/**
 * The team brain of each project, in the order of `connectionIds`, at most one per project. A project with a brain
 * of its own gets none, and one that cannot be searched is left out without hiding the others. Archived brains count
 * as one of its own on purpose: someone who left a shared brain and archived it would be asked again for good.
 * A brain in a Teams folder (looked for only while `teamsSharing` is on) is offered once the search found none in git:
 * an offer never changes into another one.
 */
export function useTeamBrains(connectionIds: readonly string[]): TeamBrain[] {
  const key = connectionIds.join('\n');
  /** By project; null: searched, and none found. */
  const [found, setFound] = useState<Record<string, TeamBrain['brain'] | null>>(
    {},
  );
  const [inFolders, setInFolders] = useState<TeamsBrain[]>([]);
  const teams = useStore((s) => s.settings?.teamsSharing === true);
  const local = useBrains();
  useEffect(() => {
    let live = true;
    setFound({});
    for (const id of key === '' ? [] : key.split('\n')) {
      const answer = (brain: TeamBrain['brain'] | null) =>
        live && setFound((f) => ({ ...f, [id]: brain }));
      api()
        .invoke('brain:discover', id)
        .then(
          ([d]) =>
            answer(
              d ? { way: 'git', name: d.name, joinLink: d.joinLink } : null,
            ),
          () => answer(null),
        );
    }
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => {
    let live = true;
    setInFolders([]);
    if (teams && key !== '')
      api()
        .invoke('brain:teams:look')
        .then(
          (l) => live && setInFolders(l.brains),
          () => undefined,
        );
    return () => {
      live = false;
    };
  }, [key, teams]);
  return useMemo(
    () =>
      connectionIds.flatMap((connectionId) => {
        if (local.some((b) => b.connectionId === connectionId)) return [];
        const git = found[connectionId];
        if (git) return [{ connectionId, brain: git }];
        const b =
          git === null &&
          inFolders.find(
            (x) => x.ready && x.connectionId === connectionId && !x.alreadyHave,
          );
        return b
          ? [
              {
                connectionId,
                brain: { way: 'teams' as const, name: b.name, folder: b.path },
              },
            ]
          : [];
      }),
    // `key` stands for `connectionIds`: a new array of the same ids is the same list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, found, inFolders, local],
  );
}
