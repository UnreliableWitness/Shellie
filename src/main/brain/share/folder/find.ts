/** Finding a brain's folder in the OneDrive accounts: names only, no file is opened. */
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  OneDriveAccount,
  OneDriveLibrary,
} from '../../../platform/Platform';
import { isFolder } from './layout';

const BRAIN_FOLDER = /^Shellie brain - (.+)$/;
const MAX_DEPTH = 3;
const MAX_VISITED = 2000;

/** The brain's name in a brain folder's; null for any other folder. */
export const brainNameOf = (folderName: string): string | null =>
  BRAIN_FOLDER.exec(folderName)?.[1] ?? null;

/** A name every file system takes: no characters Windows forbids, no doubled spaces, no trailing dots or spaces. */
function safeName(name: string): string {
  return (
    name
      // oxlint-disable-next-line no-control-regex -- Windows forbids control characters in names
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/ {2,}/g, ' ')
      .replace(/^ +| +$|\.+$/g, '')
      .replace(/[. ]+$/, '')
  );
}

/** A long name makes paths Windows and OneDrive refuse. Cut in characters, so none is split. */
const shortName = (name: string): string =>
  [...name]
    .slice(0, 60)
    .join('')
    .replace(/[. ]+$/, '');

export const brainFolderName = (brain: string): string =>
  // a name of only forbidden characters leaves nothing
  `Shellie brain - ${shortName(safeName(brain)) || 'brain'}`;

/** The sub-folders of `dir` by name; OneDrive's cloud-only folders (reparse points) count; null when it cannot be listed. */
async function listFolders(dir: string): Promise<string[] | null> {
  try {
    const out: string[] = [];
    for (const d of await fs.readdir(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.isFile()) continue;
      try {
        if (d.isDirectory() || (await isFolder(path.join(dir, d.name))))
          out.push(d.name);
      } catch {
        // this entry cannot be told (EACCES, ELOOP): skip it, keep the rest
      }
    }
    return out.sort();
  } catch {
    return null;
  }
}

/**
 * Top-level folders of the work accounts: channel shortcuts and the account's own folders. And the libraries, each a
 * channel's folder itself, in a folder named after the organization.
 */
export async function channelFolders(
  accounts: OneDriveAccount[],
  libraries: OneDriveLibrary[] = [],
): Promise<{ name: string; path: string; account: string }[]> {
  const out: { name: string; path: string; account: string }[] = [];
  for (const a of accounts) {
    if (a.kind !== 'work') continue;
    for (const name of (await listFolders(a.root)) ?? [])
      out.push({ name, path: path.join(a.root, name), account: a.name });
  }
  for (const l of libraries)
    out.push({ ...l, account: path.basename(path.dirname(l.path)) });
  return out;
}

/**
 * Folders named like a brain folder, at most `levels` (3) under each root and 2000 folders visited per root.
 * `name` is the brain's name from the folder name.
 */
export async function findBrainFolders(
  roots: string[],
  levels = MAX_DEPTH,
): Promise<{ path: string; name: string }[]> {
  const found: { path: string; name: string }[] = [];
  for (const root of roots) {
    let visited = 0;
    let level = [root];
    for (let depth = 1; depth <= levels && level.length > 0; depth++) {
      const next: string[] = [];
      for (const dir of level) {
        if (visited >= MAX_VISITED) break;
        for (const name of (await listFolders(dir)) ?? []) {
          if (visited >= MAX_VISITED) break;
          visited++;
          const p = path.join(dir, name);
          const brain = brainNameOf(name);
          if (brain !== null) found.push({ path: p, name: brain });
          else next.push(p);
        }
      }
      level = next;
    }
  }
  return found;
}

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** Whether `p` is inside any account's root, or a library (after realpath). */
export function isSynced(
  p: string,
  accounts: OneDriveAccount[],
  libraries: OneDriveLibrary[] = [],
): boolean {
  const target = real(p);
  const roots = [
    ...accounts.map((a) => a.root),
    ...libraries.map((l) => l.path),
  ];
  return roots.some((root) => {
    const rel = path.relative(real(root), target);
    return (
      rel === '' ||
      (rel !== '..' &&
        !rel.startsWith('..' + path.sep) &&
        !path.isAbsolute(rel))
    );
  });
}
