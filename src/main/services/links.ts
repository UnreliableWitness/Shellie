import fsp from 'node:fs/promises';
import path from 'node:path';
import { removeTree } from '../fsRetry';

/**
 * Removes every link in a worktree Shellie laid down, a junction on Windows too, never what it leads to, and names
 * them. The repository's own come back as plain files when git writes them again (`core.symlinks=false`). Git on Windows
 * takes a junction for a folder, so this comes before any git that cleans or adds.
 */
export async function removeLinks(work: string): Promise<string[]> {
  const found: string[] = [];
  const todo = [''];
  while (todo.length > 0) {
    const dir = todo.pop() as string;
    for (const e of await fsp.readdir(path.join(work, dir), {
      withFileTypes: true,
    })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      const at = path.join(work, rel);
      // Windows also lists a file or folder it keeps in another way (deduplicated, in the cloud) as a link.
      const is = e.isSymbolicLink() ? await fsp.lstat(at) : e;
      if (is.isSymbolicLink()) {
        await removeTree(at);
        found.push(rel);
      } else if (is.isDirectory()) todo.push(rel);
    }
  }
  return found.sort();
}
