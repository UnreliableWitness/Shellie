/**
 * Removing a repository: what it would lose and what refuses it. A repository Shellie fetched (`managed`, inside
 * `<data>/workspaces`) has its folder deleted, with the worktrees of finished tasks beside it
 * (`<folder>.worktrees`); any other is only forgotten. Also what "Let Shellie keep it" reads of an own folder.
 *
 * What the screen showed is remembered under a token (`ShownWork`); when the person confirms, main reads the folder
 * again and refuses when it holds more than was shown, so nothing is lost that the person did not see.
 */
import { promises as fs } from 'node:fs';
import type { RemovalCheck } from '../../shared/workAtRisk';
import type { Repo, Task } from '../../shared/types';
import { activeWorkspaces, usesRepo } from '../../shared/workspaces';
import { removeTree } from '../fsRetry';
import { isInside, worktreeRoot } from '../paths';
import type { GitClient } from '../services/GitClient';
import {
  isKeptFolder,
  keptFiles,
  localFilesOf,
  removeKept,
} from './localFiles';
import { isInsideWorkspaces } from './projectFolder';
import { seenRefusal, workAtRisk, type ShownWork } from './workAtRisk';

export type RemovalDeps = {
  /** The data folder: only a folder inside `<root>/workspaces` is ever deleted. */
  root: string;
  git: Pick<GitClient, 'run'>;
  tasks: () => readonly Task[];
  /** The folders open terminals run in. */
  terminalCwds: () => readonly string[];
  /** Why something else running uses the repository now (a bot's run of its project), else null. */
  busy?: (repo: Repo) => string | null;
  /** The `copy:` sources of a folder's effective settings. */
  copySources: (folder: string) => Promise<string[]>;
};

/** A removal deletes this repository's folder: Shellie fetched it, and it is inside the workspaces folder. */
export const deletesFolder = (
  root: string,
  repo: Pick<Repo, 'managed' | 'path'>,
) => repo.managed && isInsideWorkspaces(root, repo.path);

/** The open tasks that work in the repository, as their home or as a second workspace. */
const openCount = (
  d: { tasks: () => readonly Task[] },
  repo: Pick<Repo, 'id'>,
): number =>
  d.tasks().filter((t) => t.status !== 'done' && usesRepo(t, repo.id)).length;

/** The refusal of open tasks on the repository, as `RepoRegistry.remove` has it, in a plain sentence; else null. */
export function openTasksRefusal(
  d: { tasks: () => readonly Task[] },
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
  // Every worktree of an unfinished task: its home and its second workspaces (another repository's task may have one
  // of this repository's worktrees, or work in a folder inside this one).
  const folders = (t: Task) => [
    t.worktreePath,
    ...activeWorkspaces(t).map((w) => w.worktreePath),
  ];
  if (d.tasks().some((t) => t.status !== 'done' && folders(t).some(within)))
    return `A task that is not finished works in the folder of ${repo.name}. Finish it first.`;
  if (d.terminalCwds().some(within))
    return `A terminal is open in the folder of ${repo.name}. Close it first.`;
  return null;
}

/** Everything that refuses a removal now; null when nothing does. */
export function removalRefusal(d: RemovalDeps, repo: Repo): string | null {
  return (
    openTasksRefusal(d, repo) ??
    (deletesFolder(d.root, repo)
      ? (inUse(d, repo) ?? d.busy?.(repo) ?? null)
      : null)
  );
}

/** What deleting the clone loses, or null when it cannot be read. */
export const removalWork = (d: RemovalDeps, repo: Repo) =>
  workAtRisk(d, repo.path, { worktrees: true }).catch((e: unknown) => {
    console.warn('[repos] what removing would lose could not be read', e);
    return null;
  });

/** The local files kept for `repo`, by path; none for an own folder. */
export const removalFiles = async (
  repo: Pick<Repo, 'managed' | 'path'>,
): Promise<string[]> => {
  const local = localFilesOf(repo);
  return local ? keptFiles(local) : [];
};

/** Why a confirmed removal must not go on: the question (`seen`) did not show all it would lose now; else null. */
export async function removalSeenRefusal(
  d: RemovalDeps,
  repo: Repo,
  shown: ShownWork,
  seen: string | undefined,
): Promise<string | null> {
  const key = `remove:${repo.id}`;
  const refusal = seenRefusal(shown.get(seen, key), await removalWork(d, repo));
  if (refusal) return refusal;
  const files = shown.files(seen, key);
  return (await removalFiles(repo)).some((f) => !files.includes(f))
    ? `Shellie keeps more local files for ${repo.name} than it showed. Look at it again.`
    : null;
}

/** What removing `repo` would do and lose, and what refuses it now; what is shown is remembered in `shown`. Reads only. */
export async function removalCheck(
  d: RemovalDeps,
  repo: Repo,
  shown: ShownWork,
): Promise<RemovalCheck> {
  const key = `remove:${repo.id}`;
  const refusal = removalRefusal(d, repo);
  if (!deletesFolder(d.root, repo))
    return {
      deletesFolder: false,
      refusal,
      work: null,
      seen: shown.remember(key, null),
    };
  const files = await removalFiles(repo);
  const localFiles = files.length > 0 && { localFiles: files };
  // A removal that stopped half way: part of the folder is gone, so git cannot say what is in it.
  if (repo.removing)
    return {
      deletesFolder: true,
      refusal,
      work: null,
      unfinished: true,
      ...localFiles,
      seen: shown.remember(key, null, files),
    };
  const work = await removalWork(d, repo);
  return {
    deletesFolder: true,
    refusal,
    work,
    ...(work === null && { unreadable: true }),
    ...localFiles,
    seen: shown.remember(key, work, files),
  };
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
  const outside = `The worktrees of ${repo.name} are outside Shellie's workspaces folder; they are left as they are`;
  if (!isInsideWorkspaces(root, beside)) throw new Error(outside);
  const real = await fs.realpath(beside).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  });
  if (real === null) return;
  await removeInsideWorkspaces(root, real, outside, () => removeTree(real));
}

/** `remove()`, only when `real` is inside the workspaces folder as the disk has it now; else throws `outside`. */
async function removeInsideWorkspaces(
  root: string,
  real: string,
  outside: string,
  remove: () => Promise<void>,
): Promise<void> {
  const realRoot = await fs.realpath(root).catch(() => root);
  if (!isInsideWorkspaces(realRoot, real)) throw new Error(outside);
  await remove();
}

/**
 * Deletes the local files kept for a clone (`localFilesOf`), only inside the workspaces folder, compared as the disk
 * has it now. Nothing there, or a link in its place: nothing happens.
 */
export async function removeLocalFiles(
  root: string,
  repo: Pick<Repo, 'name' | 'managed' | 'path'>,
): Promise<void> {
  const local = localFilesOf(repo);
  if (!local || !(await isKeptFolder(local))) return;
  await removeInsideWorkspaces(
    root,
    await fs.realpath(local),
    `The local files of ${repo.name} are outside Shellie's workspaces folder; they are left as they are`,
    () => removeKept(local),
  );
}
