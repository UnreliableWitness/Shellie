/** What the Teams guides see: OneDrive, git, the channel folders, and the brains found in them. */
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FolderInspect,
  TeamsBrain,
  TeamsLook,
} from '../../../../shared/brainShare';
import type { OneDriveState } from '../../../platform/Platform';
import type { BrainStore } from '../../BrainStore';
import { connectionFor, haveBrain, type JoinDeps } from '../join';
import { NEWER_SHELLIE } from '../../../../shared/brainShare';
import { DAMAGED, gitAge } from './checks';
import {
  brainNameOf,
  channelFolders,
  findBrainFolders,
  isSynced,
} from './find';
import {
  isFolder,
  MARKER,
  markerNames,
  NewerFormatError,
  type SharedFolderInfo,
} from './layout';
import { NotHereYetError, notHereYet, type MarkerReads } from './markers';

/** How long a look waits for a marker: the guide asks again in a few seconds. */
export const LOOK_READ_MS = 3000;

type KnownDeps = {
  brains: Pick<BrainStore, 'list'>;
  connections: Pick<JoinDeps['connections'], 'list'>;
};
export type TeamsDeps = KnownDeps & {
  markers: MarkerReads;
  oneDrive: () => Promise<OneDriveState>;
  git: () => Promise<Pick<TeamsLook, 'git' | 'gitVersion'>>;
  readMs?: number;
};
type At = { path: string; name: string };

/** A found brain folder as the windows take it; `marker` is null for one that could not be used. */
export function teamsBrain(
  d: KnownDeps,
  at: At,
  marker: SharedFolderInfo | null,
  ready = true,
): TeamsBrain {
  const connectionId = marker ? (connectionFor(d, marker)?.id ?? null) : null;
  return {
    path: at.path,
    name: marker?.name ?? at.name,
    project: marker?.project ?? null,
    connectionId,
    alreadyHave:
      !!marker &&
      connectionId !== null &&
      haveBrain(d, connectionId, marker.project),
    ready,
  };
}

/** Never rejects: one brain folder in trouble must not hide the others. */
async function readBrain(d: TeamsDeps, at: At): Promise<TeamsBrain> {
  try {
    const m = await d.markers.read(at.path, d.readMs ?? LOOK_READ_MS);
    return teamsBrain(d, at, m, m !== null);
  } catch (e) {
    // any other error: it was read, and is damaged or too new
    return teamsBrain(d, at, null, !(e instanceof NotHereYetError));
  }
}

/** The git check, asked once per run of the app when it is good (the guide looks every few seconds). */
export function gitOnce(
  probe: () => Promise<{ state: string; detail: string | null }>,
): TeamsDeps['git'] {
  let good: Pick<TeamsLook, 'git' | 'gitVersion'> | null = null;
  return async () => {
    if (good) return good;
    const { state, detail } = await probe();
    const age = state === 'ok' ? gitAge(detail ?? '') : null;
    if (!age) return { git: 'missing', gitVersion: null };
    if (age.old) return { git: 'old', gitVersion: age.version };
    return (good = { git: 'ok', gitVersion: age.version });
  };
}

const oneDriveOf = (s: OneDriveState): TeamsLook['oneDrive'] => {
  if (!s.installed) return 'missing';
  // not known: no reason to send the person to start it
  if (s.running === false) return 'stopped';
  return s.accounts.some((a) => a.kind === 'work') ? 'ok' : 'personalOnly';
};

export async function lookAtTeams(d: TeamsDeps): Promise<TeamsLook> {
  const [state, git] = await Promise.all([d.oneDrive(), d.git()]);
  const work = state.accounts.filter((a) => a.kind === 'work');
  const [folders, found] = await Promise.all([
    channelFolders(work),
    findBrainFolders(work.map((a) => a.root)),
  ]);
  return {
    oneDrive: oneDriveOf(state),
    ...git,
    folders: folders.filter((f) => brainNameOf(f.name) === null),
    brains: await Promise.all(found.map((at) => readBrain(d, at))),
  };
}

/** Whether `p` is a folder this person may add files to, as far as the system tells. */
export const canAddTo = (p: string): Promise<boolean> =>
  fs.access(p, constants.W_OK).then(
    () => true,
    () => false,
  );

/** The brain folder `p` is, or else those right inside it (the channel's folder was picked). */
async function brainsAt(p: string): Promise<At[]> {
  const name = brainNameOf(path.basename(p));
  if (name !== null || (await markerNames(p)).includes(MARKER))
    return [{ path: p, name: name ?? path.basename(p) }];
  return findBrainFolders([p], 1);
}

const NONE = 'There is no shared brain in this folder.';
const ANOTHER = 'This folder holds another brain.';

/**
 * Where the brain `id` is when the person picked `picked`: that folder, or one right inside it. Rejects with why it is
 * not there, in plain words.
 */
export async function folderOfBrain(
  markers: MarkerReads,
  picked: string,
  id: string,
  ms: number,
): Promise<string> {
  const p = path.resolve(picked);
  if (!(await isFolder(p).catch(notHereYet))) throw new Error(NONE);
  const at = await brainsAt(p).catch(notHereYet);
  try {
    // the first that is it: another brain's file may still hang
    return await Promise.any(
      at.map(async (b) => {
        const m = await markers.read(b.path, ms, { first: true });
        if (m?.id === id) return b.path;
        throw new Error(m ? ANOTHER : NONE);
      }),
    );
  } catch (e) {
    const why: unknown[] = e instanceof AggregateError ? e.errors : [e];
    // one that could not be read may be the brain's
    const unread =
      why.find((x) => x instanceof NotHereYetError) ??
      why.find((x) => x instanceof NewerFormatError);
    if (unread instanceof NewerFormatError)
      throw new Error(NEWER_SHELLIE, { cause: unread });
    if (unread) throw unread;
    const said = (words: string) =>
      why.some((x) => x instanceof Error && x.message === words);
    const other = why.filter(
      (x) => !(x instanceof Error && [NONE, ANOTHER].includes(x.message)),
    );
    if (other.length) throw new Error(DAMAGED, { cause: other[0] });
    throw new Error(said(ANOTHER) ? ANOTHER : NONE);
  }
}

export async function inspectFolder(
  d: TeamsDeps,
  picked: string,
): Promise<FolderInspect> {
  const p = path.resolve(picked);
  if (!(await isFolder(p).catch(() => false)))
    return {
      synced: false,
      brain: null,
      duplicateMarker: false,
      writable: false,
    };
  const [state, writable, at] = await Promise.all([
    d.oneDrive(),
    canAddTo(p),
    brainsAt(p).catch(() => []),
  ]);
  const brains = await Promise.all(at.map((a) => readBrain(d, a)));
  const brain =
    brains.find((b) => b.connectionId !== null && !b.alreadyHave) ??
    brains[0] ??
    null;
  // whether there is a copy cannot be told: then the brain is not ready either
  const copy = brain ? await hasCopy(brain.path).catch(() => null) : false;
  return {
    synced: isSynced(p, state.accounts),
    brain: brain && copy === null ? { ...brain, ready: false } : brain,
    duplicateMarker: copy ?? false,
    writable,
  };
}

/** Whether OneDrive made a copy of the folder's marker: two files that each say which brain this is. Rejects when the folder cannot be listed. */
export const hasCopy = async (folder: string): Promise<boolean> =>
  (await markerNames(folder).catch(notHereYet)).some((n) => n !== MARKER);
