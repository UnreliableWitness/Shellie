import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { GitClient } from '../services/GitClient';

/** The two ways an agent can leave git's own files other than git made them, in a test. */
export const TOUCHES = {
  'the worktree’s own file': (wt: string) => {
    // Replaced, not written over: on Windows git hides the file, and a hidden file cannot be opened to write.
    rmSync(path.join(wt, '.git'), { force: true });
    writeFileSync(path.join(wt, '.git'), 'gitdir: elsewhere\n');
  },
  'a repository in it': (wt: string) => {
    mkdirSync(path.join(wt, 'sub', '.GIT'), { recursive: true });
  },
} as const;

const touched = (wt: string): boolean =>
  existsSync(wt) &&
  (existsSync(path.join(wt, 'sub', '.GIT')) ||
    !existsSync(path.join(wt, '.git')) ||
    (lstatSync(path.join(wt, '.git')).isFile() &&
      readFileSync(path.join(wt, '.git'), 'utf8') === 'gitdir: elsewhere\n'));

/**
 * The git commands that ran in, or on, one of `folders()` while git's own files there were other than git made them.
 * Restored with `vi.restoreAllMocks`.
 */
export function gitInTouched(folders: () => string[]): string[][] {
  const seen: string[][] = [];
  const look = (cwd: string, args: string[]) => {
    for (const f of folders())
      if (
        (cwd === f || cwd.startsWith(f + path.sep) || args.includes(f)) &&
        touched(f)
      )
        seen.push(args);
  };
  const { run, worktreeRemove } = GitClient.prototype;
  vi.spyOn(GitClient.prototype, 'run').mockImplementation(function (
    this: GitClient,
    ...a
  ) {
    look(a[0], a[1]);
    return run.apply(this, a);
  });
  vi.spyOn(GitClient.prototype, 'worktreeRemove').mockImplementation(function (
    this: GitClient,
    ...a
  ) {
    look(a[0], ['worktree', 'remove', a[1]]);
    return worktreeRemove.apply(this, a);
  });
  return seen;
}
