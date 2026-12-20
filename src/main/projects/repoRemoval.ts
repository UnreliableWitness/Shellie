/**
 * Removing a repository: what it would lose and what refuses it. A repository Shellie fetched (`managed`, inside
 * `<data>/workspaces`) has its folder deleted, with the worktrees of finished tasks beside it
 * (`<folder>.worktrees`); any other is only forgotten. Also what "Let Shellie keep it" reads of an own folder.
 */
import { promises as fs } from 'node:fs';
import type { RemovalCheck, WorkAtRisk } from '../../shared/repoRemoval';
import type { Repo, Task } from '../../shared/types';
import { removeTree } from '../fsRetry';
import { isInside, worktreeRoot } from '../paths';
import type { GitClient } from '../services/GitClient';
import { isInsideWorkspaces } from './projectFolder';

export type RemovalDeps = {
  /** The data folder: only a folder inside `<root>/workspaces` is ever deleted. */
  root: string;
  git: Pick<GitClient, 'run'>;
  tasks: () => readonly Pick<Task, 'repoId' | 'status' | 'worktreePath'>[];
  /** The folders open terminals run in. */
  terminalCwds: () => readonly string[];
};

/** A removal deletes this repository's folder: Shellie fetched it, and it is inside the workspaces folder. */
export const deletesFolder = (
  root: string,
  repo: Pick<Repo, 'managed' | 'path'>,
) => repo.managed && isInsideWorkspaces(root, repo.path);

const lines = (out: string) => out.split('\n').filter((l) => l.trim() !== '');

/**
 * What exists only in this folder: files with uncommitted changes (untracked ones too), local branches with commits
 * on no remote, and stashes. A folder that is gone has none. Reads only.
 */
export async function workAtRisk(
  git: Pick<GitClient, 'run'>,
  folder: string,
): Promise<WorkAtRisk> {
  const none: WorkAtRisk = { uncommitted: 0, unpushed: [], stashes: 0 };
  try {
    await fs.access(folder);
  } catch {
    return none;
  }
  const status = await git.run(folder, [
    'status',
    '--porcelain',
    '--untracked-files=normal',
  ]);
  const refs = lines(
    await git.run(folder, [
      'for-each-ref',
      '--format=%(refname)',
      'refs/heads',
    ]),
  );
  const unpushed: string[] = [];
  for (const ref of refs) {
    const count = await git.run(folder, [
      'rev-list',
      '--count',
      ref,
      '--not',
      '--remotes',
    ]);
    if (Number(count.trim()) > 0)
      unpushed.push(ref.replace(/^refs\/heads\//, ''));
  }
  const stashes = lines(await git.run(folder, ['stash', 'list'])).length;
  return { uncommitted: lines(status).length, unpushed, stashes };
}

const openCount = (
  d: { tasks: () => readonly Pick<Task, 'repoId' | 'status'>[] },
  repo: Pick<Repo, 'id'>,
): number =>
  d.tasks().filter((t) => t.repoId === repo.id && t.status !== 'done').length;

/** The refusal of open tasks on the repository, as `RepoRegistry.remove` has it, in a plain sentence; else null. */
export function openTasksRefusal(
  d: { tasks: () => readonly Pick<Task, 'repoId' | 'status'>[] },
  repo: Pick<Repo, 'id' | 'name'>,
): string | null {
  const n = openCount(d, repo);
  return n === 0
    ? null
    : `${repo.name} has ${n} open task${n === 1 ? '' : 's'}. Finish ${n === 1 ? 'it' : 'them'} first.`;
}

/**
 * Why the folder of a repository cannot be deleted now: an unfinished task (of any repository) works in it or in the
 * worktrees beside it, or a terminal is open there. Null when nothing holds it.
 */
export function inUse(
  d: RemovalDeps,
  repo: Pick<Repo, 'id' | 'name' | 'path'>,
): string | null {
  const within = (p: string) =>
    isInside(repo.path, p) || isInside(worktreeRoot(repo.path), p);
  if (d.tasks().some((t) => t.status !== 'done' && within(t.worktreePath)))
    return `A task that is not finished works in the folder of ${repo.name}. Finish it first.`;
  if (d.terminalCwds().some(within))
    return `A terminal is open in the folder of ${repo.name}. Close it first.`;
  return null;
}

/** What removing `repo` would do and lose, and what refuses it now. Reads only. */
export async function removalCheck(
  d: RemovalDeps,
  repo: Repo,
): Promise<RemovalCheck> {
  const deletes = deletesFolder(d.root, repo);
  const refusal =
    openTasksRefusal(d, repo) ?? (deletes ? inUse(d, repo) : null);
  if (!deletes) return { deletesFolder: false, refusal, work: null };
  const work = await workAtRisk(d.git, repo.path).catch((e: unknown) => {
    console.warn('[repos] what removing would lose could not be read', e);
    return null;
  });
  return { deletesFolder: true, refusal, work };
}

/**
 * Deletes the worktrees folder beside a managed clone (`<folder>.worktrees`, the finished tasks' worktrees), only
 * inside the workspaces folder, compared as the disk has it now. Nothing there: nothing happens.
 */
export async function removeWorktreeFolder(
  root: string,
  repo: Pick<Repo, 'name' | 'path'>,
): Promise<void> {
  const beside = worktreeRoot(repo.path);
  const outside = new Error(
    `The worktrees of ${repo.name} are outside Shellie's workspaces folder; they are left as they are`,
  );
  if (!isInsideWorkspaces(root, beside)) throw outside;
  const real = await fs.realpath(beside).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  });
  if (real === null) return;
  const realRoot = await fs.realpath(root).catch(() => root);
  if (!isInsideWorkspaces(realRoot, real)) throw outside;
  await removeTree(real);
}
