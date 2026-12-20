/**
 * Removing a repository: what it would lose and what refuses it. A repository Shellie fetched (`managed`, inside
 * `<data>/workspaces`) has its folder deleted, with the worktrees of finished tasks beside it
 * (`<folder>.worktrees`); any other is only forgotten. Also what "Let Shellie keep it" reads of an own folder.
 *
 * What the screen showed is remembered under a token (`ShownWork`); when the person confirms, main reads the folder
 * again and refuses when it holds more than was shown, so nothing is lost that the person did not see.
 */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  NO_WORK,
  type RemovalCheck,
  type WorkAtRisk,
} from '../../shared/repoRemoval';
import type { Repo, Task } from '../../shared/types';
import { activeWorkspaces, usesRepo } from '../../shared/workspaces';
import { removeTree } from '../fsRetry';
import { isInside, worktreeRoot } from '../paths';
import type { GitClient } from '../services/GitClient';
import { loadShellieConfig } from '../services/ShellieConfig';
import { isInsideWorkspaces } from './projectFolder';

export type RemovalDeps = {
  /** The data folder: only a folder inside `<root>/workspaces` is ever deleted. */
  root: string;
  git: Pick<GitClient, 'run'>;
  tasks: () => readonly Task[];
  /** The folders open terminals run in. */
  terminalCwds: () => readonly string[];
  /** Why something else running uses the repository now (a bot's run of its project), else null. */
  busy?: (repo: Repo) => string | null;
  /** The `copy:` sources of a folder's `.shellie.yml` (tests pass their own). */
  copySources?: (folder: string) => Promise<string[]>;
};

/** A removal deletes this repository's folder: Shellie fetched it, and it is inside the workspaces folder. */
export const deletesFolder = (
  root: string,
  repo: Pick<Repo, 'managed' | 'path'>,
) => repo.managed && isInsideWorkspaces(root, repo.path);

const lines = (out: string) => out.split('\n').filter((l) => l.trim() !== '');

/** Reads only: no index refresh, so a read never takes a lock an editor holds. */
const read = (git: Pick<GitClient, 'run'>, cwd: string, args: string[]) =>
  git.run(cwd, ['--no-optional-locks', ...args]);

const SETTINGS = '.shellie.yml';
/** How many settings-like ignored names are named. */
const NAMES_SHOWN = 5;

const exists = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

const norm = (p: string) =>
  p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

const defaultCopySources = async (folder: string): Promise<string[]> =>
  (await loadShellieConfig(folder).catch(() => null))?.copy ?? [];

/** A file a task copies from the folder, or that holds settings: `.env`, `.env.*`, a `copy:` source. */
const looksLikeSettings = (entry: string, copy: string[]) => {
  const e = norm(entry);
  return /^\.env(\..+)?$/.test(path.posix.basename(e)) || copy.includes(e);
};

/**
 * Files with changes in a worktree (each untracked file counts), whether `.shellie.yml` is one of them, and the
 * untracked ones that look like settings (`copy`: the `copy:` sources), by name.
 */
async function changes(
  git: Pick<GitClient, 'run'>,
  folder: string,
  copy: string[] = [],
): Promise<{ count: number; settings: boolean; settingsNames: string[] }> {
  const status = lines(
    await read(git, folder, ['status', '--porcelain', '--untracked-files=all']),
  );
  return {
    count: status.length,
    settings: status.some((l) => l.slice(3) === SETTINGS),
    settingsNames: status
      .filter((l) => l.startsWith('??') && looksLikeSettings(l.slice(3), copy))
      .map((l) => norm(l.slice(3)))
      .slice(0, NAMES_SHOWN),
  };
}

/**
 * What exists only in this folder: files with uncommitted changes (untracked ones too, `.shellie.yml` named),
 * branches with commits on no remote, commits on a detached HEAD no branch holds, stashes, and files git ignores
 * (the settings-like ones named). With `worktrees` (a removal deletes them), also the finished tasks' worktrees beside
 * it: their uncommitted changes and detached commits. A folder that is gone has none. Reads only.
 */
export async function workAtRisk(
  d: Pick<RemovalDeps, 'git' | 'copySources'>,
  folder: string,
  o: { worktrees: boolean },
): Promise<WorkAtRisk> {
  if (!(await exists(folder))) return NO_WORK;
  const git = d.git;
  const copy = (await (d.copySources ?? defaultCopySources)(folder)).map(norm);
  const own = await changes(git, folder, copy);
  const unpushed: string[] = [];
  for (const ref of lines(
    await read(git, folder, [
      'for-each-ref',
      '--format=%(refname)',
      'refs/heads',
    ]),
  )) {
    const count = await read(git, folder, [
      'rev-list',
      '--count',
      ref,
      '--not',
      '--remotes',
    ]);
    if (Number(count.trim()) > 0)
      unpushed.push(ref.replace(/^refs\/heads\//, ''));
  }
  const stashes = lines(await read(git, folder, ['stash', 'list'])).length;

  // Detached HEADs: the folder's own, and with `worktrees` every worktree's (they share the clone's commits).
  const blocks = (await read(git, folder, ['worktree', 'list', '--porcelain']))
    .split(/\n\n+/)
    .map((b) => lines(b));
  const heads = new Set<string>();
  for (const [i, b] of blocks.entries()) {
    if (i > 0 && !o.worktrees) break;
    if (!b.includes('detached')) continue;
    const head = b.find((l) => l.startsWith('HEAD '))?.slice(5);
    if (head && /^[0-9a-f]{7,64}$/.test(head)) heads.add(head);
  }
  let detached = 0;
  if (heads.size)
    detached = Number(
      (
        await read(git, folder, [
          'rev-list',
          '--count',
          ...heads,
          '--not',
          '--branches',
          '--remotes',
        ])
      ).trim(),
    );

  const listed = lines(
    await read(git, folder, [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
    ]),
  );
  // `--directory` also lists a folder that only holds ignored entries listed themselves: counted once, by its entries.
  const ignored = listed.filter(
    (e) => !(e.endsWith('/') && listed.some((x) => x !== e && x.startsWith(e))),
  );
  const names = ignored
    .filter((e) => looksLikeSettings(e, copy))
    .map(norm)
    .slice(0, NAMES_SHOWN);

  const worktrees: WorkAtRisk['worktrees'] = [];
  if (o.worktrees) {
    const beside = worktreeRoot(folder);
    const dirs = await fs.readdir(beside).catch(() => [] as string[]);
    for (const name of dirs.sort()) {
      const dir = path.join(beside, name);
      // A folder without its own `.git` (half removed) is not read: git would walk up into the clone.
      if (!(await exists(path.join(dir, '.git')))) continue;
      const c = await changes(git, dir).catch(() => null);
      if (c && c.count > 0) worktrees.push({ name, uncommitted: c.count });
    }
    // A worktree of the clone in another folder (a person's own, or one Shellie did not put beside it): it stops
    // working when the clone goes, so it is always named, with its uncommitted changes.
    // Compared as the disk has them: git names worktrees by their real path (a temp folder behind a link on macOS).
    const real = (p: string) => fs.realpath(p).catch(() => p);
    const mine = [beside, folder, await real(beside), await real(folder)];
    for (const b of blocks.slice(1)) {
      const dir = b.find((l) => l.startsWith('worktree '))?.slice(9);
      if (!dir || !(await exists(path.join(dir, '.git')))) continue;
      const at = [dir, await real(dir)];
      if (mine.some((m) => at.some((d) => isInside(m, d)))) continue;
      const c = await changes(git, dir).catch(() => null);
      worktrees.push({
        name: path.basename(dir),
        uncommitted: c?.count ?? 0,
        elsewhere: true,
      });
    }
  }
  return {
    uncommitted: own.count,
    settingsFile: own.settings,
    ...(own.settingsNames.length > 0 && { settingsNames: own.settingsNames }),
    unpushed,
    detached,
    stashes,
    ignored: { count: ignored.length, names },
    worktrees,
  };
}

/** What the screens showed, by token, so the confirm can be compared with the folder as it is then. */
export class ShownWork {
  private readonly shown = new Map<
    string,
    { key: string; work: WorkAtRisk | null }
  >();

  /** Remembers what was shown for `key` (`remove:<id>`, `keep:<id>`); the token goes to the window. */
  remember(key: string, work: WorkAtRisk | null): string {
    const token = randomUUID();
    this.shown.set(token, { key, work });
    // Only the last few questions are kept.
    while (this.shown.size > 50)
      this.shown.delete(this.shown.keys().next().value!);
    return token;
  }

  /** What was shown under `token` for `key`; undefined for a token that is unknown or for something else. */
  get(token: string | undefined, key: string): WorkAtRisk | null | undefined {
    const s = token ? this.shown.get(token) : undefined;
    return s && s.key === key ? s.work : undefined;
  }
}

/**
 * Why a confirm must not go on: the question was not shown, the folder cannot be read now although it could then,
 * or it holds more than was shown. Null when the folder holds nothing the person did not see.
 */
export function seenRefusal(
  shown: WorkAtRisk | null | undefined,
  now: WorkAtRisk | null,
  moreThan: (now: WorkAtRisk, shown: WorkAtRisk) => boolean,
): string | null {
  if (shown === undefined)
    return 'Shellie did not show what this loses. Ask again.';
  if (now === null)
    return shown === null
      ? null
      : 'Shellie cannot read the folder now. Try again.';
  if (shown === null || moreThan(now, shown))
    return 'The folder holds more work than Shellie showed. Look at it again.';
  return null;
}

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
  // A removal that stopped half way: part of the folder is gone, so git cannot say what is in it.
  if (repo.removing)
    return {
      deletesFolder: true,
      refusal,
      work: null,
      unfinished: true,
      seen: shown.remember(key, null),
    };
  const work = await removalWork(d, repo);
  return {
    deletesFolder: true,
    refusal,
    work,
    ...(work === null && { unreadable: true }),
    seen: shown.remember(key, work),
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
