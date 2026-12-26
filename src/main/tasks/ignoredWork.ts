import fs from 'node:fs/promises';
import path from 'node:path';
import { MOMENT_FILES } from '../brain/ways/momentFiles';
import { TASK_FILE } from '../docs/worktreeFiles';
import type { GitClient } from '../services/GitClient';

/**
 * Folders that package tools fill, known by name: they can hold whole clones of a dependency, and more files than can
 * be looked at.
 */
export const PACKAGE_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  'bower_components',
  '.venv',
  'venv',
  '.build',
]);

/** Folders for what a build or a test run makes: when a file in them was written says nothing. */
const BUILT_FOLDERS: ReadonlySet<string> = new Set([
  'dist',
  'build',
  'out',
  'target',
  'obj',
  'coverage',
  '.cache',
  '.gradle',
  '.next',
  '.nyc_output',
  '.pytest_cache',
  '.turbo',
  '.vite',
  '__pycache__',
]);

/** What Shellie writes itself, also after the setup. */
const OURS: ReadonlySet<string> = new Set(
  [TASK_FILE, ...MOMENT_FILES].map((f) => path.normalize(f)),
);

/** The most files and folders looked at; with more, it is not known. */
const LOOKED_AT_MAX = 2000;

/**
 * Whether what git ignores in a worktree may be somebody's work: a repository of its own, or a file written after the
 * setup ended (`setupEnd`, null when that is not known) that is not in a folder of packages or of what is built. Also
 * true when there is too much to look at. It throws when it cannot look.
 */
export async function hasIgnoredWork(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  setupEnd: number | null,
): Promise<boolean> {
  const status = await git.run(worktree, [
    '--no-optional-locks',
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignored=matching',
  ]);
  const todo = status
    .split('\0')
    .filter((line) => line.startsWith('!! '))
    // A folder that is ignored as a whole ends with a slash.
    .map((line) => ({ rel: line.slice(3).replace(/\/$/, ''), built: false }));
  let looked = 0;
  for (let at = todo.pop(); at; at = todo.pop()) {
    looked += 1;
    if (looked > LOOKED_AT_MAX) return true;
    const name = path.basename(at.rel);
    if (name === '.git') return true;
    const file = path.join(worktree, at.rel);
    // A link is judged as the file it is, never followed.
    const st = await fs.lstat(file);
    if (st.isDirectory()) {
      if (PACKAGE_FOLDERS.has(name)) continue;
      const built = at.built || BUILT_FOLDERS.has(name);
      for (const child of await fs.readdir(file))
        todo.push({ rel: path.join(at.rel, child), built });
    } else if (
      !at.built &&
      !OURS.has(path.normalize(at.rel)) &&
      // A copy can keep the time of its original; `ctime` is when it came to be here. One of the
      // millisecond in which the setup ended counts as later.
      (setupEnd === null || Math.max(st.mtimeMs, st.ctimeMs) > setupEnd)
    )
      return true;
  }
  return false;
}
