import { useSyncExternalStore } from 'react';
import type { Brain } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';

/**
 * A join of the brain in a Teams folder, from the press until it ended. It belongs to the folder, not to the screen:
 * leaving changes nothing about it, and a guide that opens shows it. One that failed is kept until a guide showed why.
 * Memory only.
 */
export type JoinRun = {
  folder: string;
  /** The brain's name, for a guide that opens before it looked. */
  name: string;
  read: number;
  of: number;
  /** Why it failed; null while it is at work. */
  error: string | null;
  seen: boolean;
};

const runs = new Map<string, JoinRun>();
const listeners = new Set<() => void>();
const onJoined = new Set<(folder: string, brain: Brain) => void>();

const set = (folder: string, run: JoinRun | null) => {
  if (run) runs.set(folder, run);
  else runs.delete(folder);
  for (const f of listeners) f();
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};

export const useJoinRun = (folder: string | null): JoinRun | undefined =>
  useSyncExternalStore(subscribe, () =>
    folder === null ? undefined : runs.get(folder),
  );

/** The folder a guide that opens without one goes on with. A failure that was seen does not come back. */
export const folderToOpen = (): string | null => {
  for (const r of runs.values())
    if (r.error !== null && r.seen) runs.delete(r.folder);
  return runs.keys().next().value ?? null;
};
export const joinSeen = (folder: string) => {
  const run = runs.get(folder);
  if (run?.error != null && !run.seen) set(folder, { ...run, seen: true });
};
/** Tells who still shows the folder's guide that its brain is here. */
export const whenJoined = (
  f: (folder: string, brain: Brain) => void,
): (() => void) => {
  onJoined.add(f);
  return () => {
    onJoined.delete(f);
  };
};
/** Tests only. */
export const forgetJoins = () => runs.clear();

/** The person's Join. One join of a folder at a time. */
export async function startJoin(
  folder: string,
  name: string,
  via: 'card' | 'folder',
): Promise<void> {
  if (runs.get(folder)?.error === null) return;
  set(folder, { folder, name, read: 0, of: 0, error: null, seen: false });
  const off = api().on('brain:joinProgress', (e) => {
    const run = runs.get(folder);
    if (e.folder === folder && run)
      set(folder, { ...run, read: e.read, of: e.of });
  });
  try {
    const brain = await api().invoke('brain:joinFolder', { folder, via });
    set(folder, null);
    for (const f of onJoined) f(folder, brain);
  } catch (e) {
    const run = runs.get(folder);
    if (run) set(folder, { ...run, error: errorMessage(e) });
  } finally {
    off();
  }
}
