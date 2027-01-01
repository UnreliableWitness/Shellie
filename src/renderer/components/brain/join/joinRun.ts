import { sameName } from '../../../../shared/text';
import { useEffect, useSyncExternalStore } from 'react';
import type { Brain, BrainView } from '../../../../shared/brain';
import { parseJoinLink, parseRepoJoin } from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import { pathTextKey } from '../../../../shared/samePath';
import { api } from '../../../api';
import { useActiveBrains, watchBrainList } from '../../../hooks/useBrains';
import { useStore } from '../../../store';
import { guideRunEnded } from '../guide/guideCount';
import { lastPart } from '../guide/TeamsParts';

/** What is joined: the brain in a Teams folder, or the one a link or repo address leads to. */
export type JoinPlace =
  | { way: 'teams'; folder: string }
  | { way: 'git'; link: string };
type Way = JoinPlace['way'];

/**
 * A join, from the press until it ended. It belongs to its place, not to the screen: leaving changes nothing about it,
 * and a guide that opens shows it. One that failed is kept until a guide showed why. Memory only; a typed token is
 * never in it.
 */
type JoinRun = {
  place: JoinPlace;
  /** The brain's name, for a guide that opens before it looked. */
  name: string;
  read: number;
  of: number;
  /** Why it failed; null while it is at work. */
  error: string | null;
  seen: boolean;
  /** A followed join taken for ended: progress takes it up again. */
  lost?: true;
};
type Project = { connectionId: string; project: string };

/** What main says when that project's brain is being joined already (`joinOnce`). */
const JOINING_ALREADY = 'This brain is being joined already';
/** As long as main gives a clone. */
const SILENCE_MS = 10 * 60_000;
const FAILED = 'That join did not finish. Try again.';
const LOST = 'Shellie did not hear how this join ended. Try again.';

const runs = new Map<string, JoinRun>();
/** The joins that ended in this window: progress that comes in after the end starts nothing. */
const ended = new Set<string>();
const listeners = new Set<() => void>();
const guides = new Set<{ key: string; joined: (brain: Brain) => void }>();
/** The joins this window follows without a call of its own; `project` when it is known. */
type Follower = { stop: () => void; restart: () => void; project?: Project };
const followers = new Map<string, Follower>();

/** Whether a join is at work. */
export const joinsRun = (): boolean =>
  [...runs.values()].some((r) => r.error === null);

export const joinKey = (p: JoinPlace) =>
  p.way === 'teams' ? `teams:${pathTextKey(p.folder)}` : `git:${p.link.trim()}`;

const set = (key: string, run: JoinRun | null) => {
  if (run) runs.set(key, run);
  else runs.delete(key);
  for (const f of listeners) f();
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const unfollow = (key: string) => {
  followers.get(key)?.stop();
  followers.delete(key);
};

/** "the Webshop brain", also for a brain whose name says brain already. */
export const theBrain = (name: string): string =>
  `the ${/\bbrain$/i.test(name) ? name : `${name} brain`}`;

const sameRepo = (a: string, b: string): boolean => {
  const x = parseRepoJoin(a);
  const y = parseRepoJoin(b);
  const id = (r: NonNullable<typeof x>) =>
    `${r.host}/${r.owner}/${r.name}`.toLowerCase();
  return x !== null && y !== null && id(x) === id(y);
};

/** Whether `b` is the brain of that place, joined. */
export const isBrainOf = (
  b: Pick<BrainView, 'sharing' | 'archived'>,
  place: JoinPlace,
): boolean => {
  const s = b.sharing;
  if (!s || b.archived) return false;
  if (place.way === 'teams')
    return (
      !!s.folder && pathTextKey(s.folder.path) === pathTextKey(place.folder)
    );
  const id = parseJoinLink(place.link)?.repositoryId;
  return id ? sameName(id, s.repositoryId) : sameRepo(place.link, s.remoteUrl);
};

const sameProject = (a: Project, b: Project) =>
  a.connectionId === b.connectionId && sameName(a.project, b.project);

/** A followed join is not waited for any more. */
const giveUp = (key: string, error: string) => {
  unfollow(key);
  const run = runs.get(key);
  if (run) set(key, { ...run, error, seen: false, lost: true });
  guideRunEnded(key, false);
};

/** It ended well: the guide that shows it goes on, and who is elsewhere is told. */
const succeed = (key: string, brain: Brain) => {
  unfollow(key);
  ended.add(key);
  set(key, null);
  guideRunEnded(key, true);
  const guide = [...guides].find((g) => g.key === key);
  if (guide) guide.joined(brain);
  else
    useStore
      .getState()
      .notify('info', `You have joined ${theBrain(brain.name)}.`);
};

/**
 * Follows a join main works on that this window has no call for (it was reloaded, or the project's brain is being
 * joined from elsewhere): it ended when the brain is there. Main tells nothing of one that failed, so silence ends it.
 */
function follow(key: string, place: JoinPlace, project?: Project) {
  unfollow(key);
  const look = (brains: BrainView[]) => {
    const made = brains.find(
      (b) =>
        isBrainOf(b, place) ||
        (project && !b.archived && sameProject(b, project)),
    );
    if (made && followers.get(key) === me) succeed(key, made);
  };
  // Subscribing asks for a fresh list: the first look.
  const off = watchBrainList(look);
  const wait = () => setTimeout(() => giveUp(key, LOST), SILENCE_MS);
  let timer = wait();
  const me: Follower = {
    stop: () => {
      off();
      clearTimeout(timer);
    },
    restart: () => {
      clearTimeout(timer);
      timer = wait();
    },
    project,
  };
  followers.set(key, me);
}

/** Hears how far the joins from Teams folders are, and takes up one this window did not start. */
export const followJoins = (): (() => void) =>
  api().on('brain:joinProgress', ({ folder, read, of }) => {
    const place: JoinPlace = { way: 'teams', folder };
    const key = joinKey(place);
    const run = runs.get(key);
    if (run ? run.error !== null && !run.lost : ended.has(key)) return;
    set(key, {
      place,
      name: run?.name ?? lastPart(folder).replace(/^Shellie brain - /i, ''),
      read,
      of,
      error: null,
      seen: false,
    });
    if (!run || run.lost) follow(key, place);
    else followers.get(key)?.restart();
  });

/** For a guide that opens: a failure that was seen does not come back. */
export const dropSeenJoins = () => {
  for (const [key, r] of runs) if (r.error !== null && r.seen) runs.delete(key);
};
/** The place a guide that opens without one goes on with. */
export const placeToOpen = <W extends Way>(
  way: W,
): Extract<JoinPlace, { way: W }> | null => {
  dropSeenJoins();
  for (const { place } of runs.values())
    if (place.way === way) return place as Extract<JoinPlace, { way: W }>;
  return null;
};

/** The join of the place a guide shows; `joined` runs when it ends well meanwhile. */
export function useJoinRun(
  place: JoinPlace | null,
  joined: (brain: Brain) => void,
): JoinRun | undefined {
  const key = place && joinKey(place);
  const run = useSyncExternalStore(subscribe, () =>
    key === null ? undefined : runs.get(key),
  );
  useEffect(followJoins, []);
  useEffect(() => {
    if (key === null) return;
    const me = { key, joined };
    guides.add(me);
    return () => {
      guides.delete(me);
    };
  }, [key, joined]);
  useEffect(() => {
    if (key !== null && run && run.error !== null && !run.seen)
      set(key, { ...run, seen: true });
  }, [key, run]);
  return run;
}

/** The person's own brain that is the one of the place: they joined it. */
export function useJoinedBrain(place: JoinPlace | null): BrainView | undefined {
  const brains = useActiveBrains();
  return place ? brains.find((b) => isBrainOf(b, place)) : undefined;
}

/**
 * A join main says it is working on (`brain:joinRunning`) that this window has no run for (it was reloaded): shown as
 * under way and followed until its brain is there.
 */
export function followRunningJoin(place: JoinPlace, name: string) {
  const key = joinKey(place);
  if (runs.get(key)?.error === null) return;
  ended.delete(key);
  set(key, { place, name, read: 0, of: 0, error: null, seen: false });
  follow(key, place);
}

/** Whether the last join of the place ended in a failure (it is shown until a guide saw it). */
export const runFailed = (place: JoinPlace): boolean =>
  runs.get(joinKey(place))?.error != null;

/** Tests only. */
export const forgetJoins = () => {
  for (const key of followers.keys()) unfollow(key);
  runs.clear();
  ended.clear();
};

/** The person's Join: `call` asks main. One join of a place at a time. */
export async function startJoin(
  place: JoinPlace,
  name: string,
  project: Project | null,
  call: () => Promise<Brain>,
): Promise<void> {
  const key = joinKey(place);
  if (runs.get(key)?.error === null) return;
  unfollow(key);
  ended.delete(key);
  const fresh = { place, name, read: 0, of: 0, error: null, seen: false };
  set(key, fresh);
  const off = followJoins();
  try {
    succeed(key, await call());
  } catch (e) {
    const error = errorMessage(e);
    if (error.includes(JOINING_ALREADY))
      follow(key, place, project ?? undefined);
    else {
      ended.add(key);
      set(key, { ...(runs.get(key) ?? fresh), error });
      guideRunEnded(key, false);
      // Who was refused because of this join waits for nothing now. Where the project is not known trying again is
      // safe: main joins a project once at a time.
      for (const [k, f] of followers)
        if (!f.project || !project || sameProject(f.project, project))
          giveUp(k, FAILED);
    }
  } finally {
    off();
  }
}
