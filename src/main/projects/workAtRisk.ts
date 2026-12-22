/**
 * What exists only in a repository's folder (`workAtRisk`), what the screens showed of it (`ShownWork`), and whether
 * a confirm may go on (`seenRefusal`): read before a removal and before "Let Shellie keep it", and again when the
 * person confirms, so nothing is lost that the person did not see.
 */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { moreThan, NO_WORK, type WorkAtRisk } from '../../shared/workAtRisk';
import { pathExists } from '../fsRetry';
import { isInside, worktreeRoot } from '../paths';
import type { GitClient } from '../services/GitClient';
import { loadShellieConfig } from '../services/ShellieConfig';

/** What `workAtRisk` reads with. */
export type WorkDeps = {
  git: Pick<GitClient, 'run'>;
  /** The `copy:` sources of a folder's `.shellie.yml` (tests pass their own). */
  copySources?: (folder: string) => Promise<string[]>;
};

const lines = (out: string) => out.split('\n').filter((l) => l.trim() !== '');

/** Reads only: no index refresh, so a read never takes a lock an editor holds. */
const read = (git: Pick<GitClient, 'run'>, cwd: string, args: string[]) =>
  git.run(cwd, ['--no-optional-locks', ...args]);

const SETTINGS = '.shellie.yml';
/** How many settings-like ignored names are named. */
const NAMES_SHOWN = 5;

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
  d: WorkDeps,
  folder: string,
  o: { worktrees: boolean },
): Promise<WorkAtRisk> {
  if (!(await pathExists(folder))) return NO_WORK;
  const git = d.git;
  const copy = (await (d.copySources ?? defaultCopySources)(folder)).map(norm);
  // The reads that do not wait on each other run at once (each is a git process: slow to start on Windows).
  const [own, branchTips, unpushedTips, stashList, worktreeList, ignoredList] =
    await Promise.all([
      changes(git, folder, copy),
      read(git, folder, [
        'for-each-ref',
        '--format=%(objectname) %(refname)',
        'refs/heads',
      ]),
      // The ref tips among the commits no remote has: a branch has commits on no remote exactly when its tip is one.
      read(git, folder, [
        'rev-list',
        '--branches',
        '--not',
        '--remotes',
        '--simplify-by-decoration',
      ]),
      read(git, folder, ['stash', 'list']),
      read(git, folder, ['worktree', 'list', '--porcelain']),
      read(git, folder, [
        'ls-files',
        '--others',
        '--ignored',
        '--exclude-standard',
        '--directory',
      ]),
    ]);
  const notPushed = new Set(lines(unpushedTips).map((l) => l.trim()));
  const unpushed: string[] = [];
  for (const l of lines(branchTips)) {
    const space = l.indexOf(' ');
    if (notPushed.has(l.slice(0, space)))
      unpushed.push(l.slice(space + 1).replace(/^refs\/heads\//, ''));
  }
  const stashes = lines(stashList).length;

  // Detached HEADs: the folder's own, and with `worktrees` every worktree's (they share the clone's commits).
  const blocks = worktreeList.split(/\n\n+/).map((b) => lines(b));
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

  const listed = lines(ignoredList);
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
      if (!(await pathExists(path.join(dir, '.git')))) continue;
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
      if (!dir || !(await pathExists(path.join(dir, '.git')))) continue;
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
    { key: string; work: WorkAtRisk | null; files: readonly string[] }
  >();

  /**
   * Remembers what was shown for `key` (`remove:<id>`, `keep:<id>`), and the local files named with it; the token goes
   * to the window.
   */
  remember(
    key: string,
    work: WorkAtRisk | null,
    files: readonly string[] = [],
  ): string {
    const token = randomUUID();
    this.shown.set(token, { key, work, files });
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

  /** The local files shown under `token` for `key`; none for a token that is unknown or for something else. */
  files(token: string | undefined, key: string): readonly string[] {
    const s = token ? this.shown.get(token) : undefined;
    return s && s.key === key ? s.files : [];
  }
}

/**
 * Why a confirm must not go on: the question was not shown, the folder cannot be read now although it could then,
 * or it holds more than was shown. Null when the folder holds nothing the person did not see.
 */
export function seenRefusal(
  shown: WorkAtRisk | null | undefined,
  now: WorkAtRisk | null,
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
