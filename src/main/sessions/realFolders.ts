import { promises as fs } from 'node:fs';
import nodePath from 'node:path';

/** A folder's real path and whether it is there; `unknown`: it cannot be looked at (its drive, its permissions). */
export type RealFolder = {
  real: string;
  state: 'exists' | 'gone' | 'unknown';
  /** The real path of what is left of it: itself, else the nearest parent that is there; null when none is known. */
  nearest: string | null;
};

/**
 * Resolves folders through links, each once and without blocking the app. Of a folder that does not resolve,
 * its nearest parent that does is resolved and the rest put back, so it still compares equal to another spelling of
 * it. A drive is asked first, and once: one that
 * cannot be reached takes many seconds per call, which would keep Node's few file threads busy.
 */
export function realFolders(
  p: typeof nodePath = nodePath,
): (folder: string) => Promise<RealFolder> {
  const drives = new Map<string, Promise<boolean>>();
  const known = new Map<string, Promise<RealFolder>>();
  const reachable = (drive: string): Promise<boolean> => {
    let asked = drives.get(drive);
    if (!asked) {
      asked = fs.stat(drive).then(
        () => true,
        () => false,
      );
      drives.set(drive, asked);
    }
    return asked;
  };
  const look = async (folder: string): Promise<RealFolder> => {
    if (!(await reachable(p.parse(folder).root)))
      return { real: folder, state: 'unknown', nearest: null };
    try {
      const real = await fs.realpath(folder);
      return { real, state: 'exists', nearest: real };
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      const gone = code === 'ENOENT' || code === 'ENOTDIR';
      const parent = p.dirname(folder);
      if (parent === folder)
        return {
          real: folder,
          state: gone ? 'gone' : 'unknown',
          nearest: null,
        };
      const above = await resolve(parent);
      const real = p.join(above.real, p.basename(folder));
      return gone && above.state !== 'unknown'
        ? { real, state: 'gone', nearest: above.nearest }
        : { real, state: 'unknown', nearest: null };
    }
  };
  const resolve = (folder: string): Promise<RealFolder> => {
    let found = known.get(folder);
    if (!found) known.set(folder, (found = look(folder)));
    return found;
  };
  return (folder) => resolve(p.resolve(folder));
}
