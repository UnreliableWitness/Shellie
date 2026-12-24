import { promises as fs } from 'node:fs';
import nodePath from 'node:path';

/** A folder's real path, and whether the folder is there. */
export type RealFolder = { real: string; exists: boolean };

/**
 * Resolves folders through links, each once and without blocking the app. Of a folder that is gone, its nearest
 * parent that is there is resolved and the rest put back, so it still compares equal to another spelling of it. A
 * path that cannot be resolved for another reason keeps its spelling. A drive is asked first, and once: one that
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
      return { real: folder, exists: false };
    try {
      return { real: await fs.realpath(folder), exists: true };
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      const parent = p.dirname(folder);
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || parent === folder)
        return { real: folder, exists: false };
      const { real } = await resolve(parent);
      return { real: p.join(real, p.basename(folder)), exists: false };
    }
  };
  const resolve = (folder: string): Promise<RealFolder> => {
    let found = known.get(folder);
    if (!found) known.set(folder, (found = look(folder)));
    return found;
  };
  return (folder) => resolve(p.resolve(folder));
}
