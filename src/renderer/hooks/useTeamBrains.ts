import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { TeamsBrain, TeamsLook } from '../../shared/brainShare';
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

const LOOK_EVERY_MS = 60_000;
const NONE: TeamsBrain[] = [];

/**
 * The brains in Teams folders, one look for the whole window however many components offer them: the first when
 * somebody needs it, then, while somebody still searches (`seekers`), once a minute and when the window shows. One look
 * at a time. Dropped when its last user is gone.
 */
const folders = {
  brains: NONE,
  subs: new Set<() => void>(),
  seekers: 0,
  /** When the last look began; null: none did. */
  askedAt: null as number | null,
  busy: false,
  /** Bumped when the last user leaves: an answer from before is dropped. */
  gen: 0,
  stop: null as (() => void) | null,
};

function lookInFolders() {
  if (folders.busy || document.visibilityState !== 'visible') return;
  if (folders.askedAt !== null && folders.seekers === 0) return;
  const { gen } = folders;
  folders.busy = true;
  folders.askedAt = Date.now();
  new Promise<TeamsLook>((resolve) => resolve(api().invoke('brain:teams:look')))
    .then(
      (l) => {
        if (gen !== folders.gen) return;
        folders.brains = l.brains;
        for (const f of folders.subs) f();
      },
      // What was found stays, and the next look tries again.
      () => undefined,
    )
    .finally(() => {
      if (gen === folders.gen) folders.busy = false;
    });
}

function watchFolders(fn: () => void): () => void {
  folders.subs.add(fn);
  if (!folders.stop) {
    const timer = setInterval(lookInFolders, LOOK_EVERY_MS);
    document.addEventListener('visibilitychange', lookInFolders);
    folders.stop = () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', lookInFolders);
    };
  }
  if (folders.askedAt === null) lookInFolders();
  return () => {
    folders.subs.delete(fn);
    // A page that takes the place of another subscribes in the same turn.
    queueMicrotask(() => {
      if (folders.subs.size > 0 || !folders.stop) return;
      folders.stop();
      folders.stop = null;
      folders.gen++;
      folders.brains = NONE;
      folders.askedAt = null;
      folders.busy = false;
    });
  };
}

/** Somebody searches on: at once when the last look is old. Returns the end of it. */
function seek(): () => void {
  folders.seekers++;
  if (folders.askedAt !== null && Date.now() - folders.askedAt >= LOOK_EVERY_MS)
    lookInFolders();
  return () => {
    folders.seekers--;
  };
}

const noFolders = () => () => undefined;

/**
 * The team brain of each project, in the order of `connectionIds`, at most one per project. A project with a brain
 * of its own gets none, and one that cannot be searched is left out without hiding the others. Archived brains count
 * as one of its own on purpose: someone who left a shared brain and archived it would be asked again for good.
 * A brain in a Teams folder (looked for only while `teamsSharing` is on) is offered once the search found none in git:
 * an offer never changes into another one. While nothing is offered for these projects it is looked for again.
 */
export function useTeamBrains(connectionIds: readonly string[]): TeamBrain[] {
  return useTeamBrainSearch(connectionIds).offers;
}

/** `useTeamBrains`, with whether a project's first search is still to answer (`looking`). */
export function useTeamBrainSearch(connectionIds: readonly string[]): {
  offers: TeamBrain[];
  looking: boolean;
} {
  const key = connectionIds.join('\n');
  /** By project; null: searched, and none found. */
  const [found, setFound] = useState<Record<string, TeamBrain['brain'] | null>>(
    {},
  );
  const teams = useStore((s) => s.settings?.teamsSharing === true);
  const looks = teams && key !== '';
  const inFolders = useSyncExternalStore(looks ? watchFolders : noFolders, () =>
    looks ? folders.brains : NONE,
  );
  const local = useBrains();
  /** The shared brains here: main offers one of them for no other project. */
  const here = local
    .filter((b) => b.sharing && !b.archived)
    .map((b) => `${b.id} ${b.sharing?.remoteUrl}`)
    .sort()
    .join('\n');
  useEffect(() => setFound({}), [key]);
  // Asked again when a brain was shared, joined or left, which may end an offer; what is shown stays until the answer.
  useEffect(() => {
    let live = true;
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
  }, [key, here]);
  const offers = useMemo(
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
  // Not before the search in git answered: until then nothing found in a folder is offered.
  const searching =
    looks &&
    offers.length === 0 &&
    connectionIds.some(
      (id) => found[id] === null && !local.some((b) => b.connectionId === id),
    );
  useEffect(() => (searching ? seek() : undefined), [searching]);
  const looking = connectionIds.some(
    (id) =>
      found[id] === undefined && !local.some((b) => b.connectionId === id),
  );
  return { offers, looking };
}
