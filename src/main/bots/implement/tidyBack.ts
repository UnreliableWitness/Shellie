import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Build, Tidy, TidyLeft } from '../../../shared/botBuild';
import { GitError } from '../../services/GitClient';
import { checkedCommits, isAsChecked, looksOf, type CheckDeps } from './check';

/**
 * Going back to what was checked before the agent tidied up. A person may be working in the same worktree, so it is
 * only done from exactly what the agent left, and with commands that refuse where they would write over something. What
 * was not committed is committed first, so git has all of it for as long as it has the branch.
 */

type Tidied = Pick<Build, 'taskId' | 'before' | 'rounds' | 'tidy'>;
type Looked = Awaited<ReturnType<typeof looksOf>>[number];

/** A larger file is told apart by its size and its time. */
const READ_AT_MOST = 20 * 1024 * 1024;

/** Exactly what is there, unlike what the check compares; null for what cannot be set aside as a file. */
async function exactly(at: string): Promise<string | null> {
  const stat = await fs.lstat(at).catch(() => null);
  if (!stat) return 'gone';
  if (stat.isSymbolicLink()) return `link ${await fs.readlink(at)}`;
  if (!stat.isFile()) return null;
  if (stat.size > READ_AT_MOST) return `large ${stat.size} ${stat.mtimeMs}`;
  return createHash('sha256')
    .update(await fs.readFile(at))
    .digest('hex');
}

const filesOf = (x: Looked) => x.now.dirty.filter((f) => !f.own);

/** What is in the task now, but for what is known to be somebody else's; null when that cannot be told. */
export async function tidyLeft(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<TidyLeft[] | null> {
  const left: TidyLeft[] = [];
  for (const x of await looksOf(d, build, signal)) {
    const { head, branch } = x.now;
    if (head === null || branch === null) return null;
    const root = x.place.worktreePath;
    left.push({
      repoId: x.repo.id,
      head,
      branch,
      tip: (
        await d.git.run(root, ['rev-parse', `refs/heads/${x.place.branch}`], {
          signal,
        })
      ).trim(),
      files: await Promise.all(
        filesOf(x).map(async ({ file }) => ({
          file,
          content: await exactly(path.join(root, file)),
        })),
      ),
    });
  }
  return left;
}

const SET_ASIDE = 'Shellie: not committed when tidying up ended';

const isSame = (a: TidyLeft, b: TidyLeft): boolean =>
  a.head === b.head &&
  a.branch === b.branch &&
  a.tip === b.tip &&
  a.files.length === b.files.length &&
  a.files.every((f, i) => {
    const g = b.files[i];
    return f.content !== null && f.file === g.file && f.content === g.content;
  });

/**
 * Puts every repository back at the commit that was checked. Null when something else is there than the agent left, or
 * git refuses: then nothing of it is lost, and what is there has to be checked anew. It can be called again after it
 * was cut off.
 */
export async function putBack(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<Tidy['aside'] | null> {
  const left = build.tidy?.left;
  const now = await tidyLeft(d, build, signal);
  if (!left || !now || left.length !== now.length) return null;
  const checked = checkedCommits(build);
  const looks = await looksOf(d, build, signal);
  const todo: {
    x: Looked;
    was: TidyLeft;
    to: string;
    /** `aside`: an earlier call got as far as committing what was not. */
    at: 'left' | 'aside' | 'back';
  }[] = [];
  // All of them before the first is touched.
  for (const [i, x] of looks.entries()) {
    const was = left.find((l) => l.repoId === x.repo.id);
    const to = checked.get(x.repo.id);
    if (!was || !to) return null;
    const is = now[i];
    const isBack =
      is.head === to && is.branch === x.place.branch && is.files.length === 0;
    const isAside =
      is.files.length === 0 &&
      (
        await d.git.run(x.place.worktreePath, ['log', '-1', '--format=%P %s'], {
          signal,
        })
      ).trim() === `${was.head} ${SET_ASIDE}`;
    if (!isSame(was, is) && !isBack && !isAside) return null;
    todo.push({ x, was, to, at: isBack ? 'back' : isAside ? 'aside' : 'left' });
  }
  const aside: Tidy['aside'] = [];
  try {
    for (const { x, was, to, at } of todo) {
      const git = (args: string[]) =>
        d.git.run(
          x.place.worktreePath,
          // Shellie's own housekeeping: no hook of the project runs for it.
          ['-c', 'core.hooksPath=/dev/null', ...args],
          { signal },
        );
      const { branch } = x.place;
      if (at === 'left') {
        // Never a commit on a branch that is not the task's.
        if (was.branch !== branch && was.branch !== '')
          await git(['switch', '--quiet', '--detach']);
        if (was.files.length > 0) {
          await git([
            '--literal-pathspecs',
            'add',
            '--all',
            '--',
            ...was.files.map((f) => f.file),
          ]);
          await git(['commit', '--quiet', '--no-gpg-sign', '-m', SET_ASIDE]);
        }
      }
      const last =
        at === 'back' ? was.head : (await git(['rev-parse', 'HEAD'])).trim();
      if (at !== 'back') {
        if (was.branch !== branch) await git(['switch', '--quiet', branch]);
        // `--keep` refuses to write over a file somebody changed since.
        await git(['reset', '--quiet', '--keep', to]);
      }
      // A branch the agent left has work of its own; else its last commit is under this one.
      for (const commit of new Set([
        last,
        ...(was.branch === branch ? [] : [was.tip]),
      ]))
        if (commit !== to)
          aside.push({
            repo: x.repo.name,
            commit,
            files: commit === last ? was.files.length : 0,
          });
    }
  } catch (e) {
    if (e instanceof GitError) {
      signal.throwIfAborted();
      return null;
    }
    throw e;
  }
  return (await isAsChecked(d, build, signal)) ? aside : null;
}

/** How many files differ between what the last check held for and now. */
export async function tidiedFiles(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<number> {
  const checked = checkedCommits(build);
  let files = 0;
  for (const { place, repo } of await looksOf(d, build, signal)) {
    const from = checked.get(repo.id);
    if (!from) continue;
    const diff = await d.git.run(
      place.worktreePath,
      ['diff', '--name-only', '--no-renames', '-z', from, 'HEAD'],
      { signal },
    );
    files += diff.split('\0').filter(Boolean).length;
  }
  return files;
}
