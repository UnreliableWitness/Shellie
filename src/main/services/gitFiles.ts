/**
 * Whether git may be run in a worktree a bot or a dream could write in. Git takes settings from a folder's own files, so
 * these are looked at first. Everything here reads files only and never starts git.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { sameName } from '../../shared/claudeProtected';
import { sameFolder } from '../paths';

/** What a person is told when a run left git's own files other than they were. */
export const GIT_TOUCHED =
  'The run changed git’s own files, so nothing of it was kept';

const text = (file: string): Promise<string | null> =>
  fsp.readFile(file, 'utf8').catch(() => null);

/**
 * Where a path in one of git's own files leads from `base`, or null for one git would not write. Git writes `..` only at
 * the start; further on it could lead elsewhere for git, which follows links, than it does here.
 */
export function leadsTo(
  base: string,
  said: string,
  p: typeof path = path,
  /** Another folder that is known to be in use: a path may be on the share that one is on too. */
  known: string = base,
): string | null {
  const to = said.replace(/[\r\n]+$/, '');
  const names = to.split(p.sep === '\\' ? /[\\/]/ : '/');
  const down = names.findIndex((n) => n !== '..');
  if (to === '' || (down >= 0 && names.includes('..', down))) return null;
  const at = p.resolve(base, to);
  if (p.sep === '\\') {
    // From the folder or drive that a program happens to be in, which is another for git.
    if (/^([a-z]:(?![\\/])|[\\/](?![\\/]))/i.test(to)) return null;
    // Another computer: only asking there sends it the person's sign-in.
    const root = (x: string) => p.parse(p.resolve(x)).root.toLowerCase();
    if (
      root(at).startsWith('\\\\') &&
      ![base, known].some((x) => root(x) === root(at))
    )
      return null;
  }
  return at;
}

/** The git folder a worktree's `.git` file names; null when it is no such file (a link is not one). */
async function namedGitDir(
  dotGit: string,
  known?: string,
): Promise<string | null> {
  const st = await fsp.lstat(dotGit).catch(() => null);
  if (!st?.isFile()) return null;
  const to = /^gitdir: ([^\r\n]+)\r?\n?$/.exec((await text(dotGit)) ?? '')?.[1];
  return to
    ? leadsTo(await fsp.realpath(path.dirname(dotGit)), to, path, known)
    : null;
}

/** The git folder that a worktree's own git folder says it shares with the others. */
async function sharedBy(own: string, known?: string): Promise<string | null> {
  const said = await text(path.join(own, 'commondir'));
  return said === null
    ? null
    : leadsTo(await fsp.realpath(own), said, path, known);
}

/** The git folders of `repoPath`, the person's own (a clone, a worktree or bare): its own, and the one all share. */
async function gitDirsOf(
  repoPath: string,
): Promise<{ own: string; common: string }> {
  const dotGit = path.join(repoPath, '.git');
  const st = await fsp.stat(dotGit).catch(() => null);
  if (!st) return { own: repoPath, common: repoPath };
  if (st.isDirectory()) return { own: dotGit, common: dotGit };
  const own = (await namedGitDir(dotGit)) ?? dotGit;
  return { own, common: (await sharedBy(own)) ?? own };
}

/** The git folder of the worktree `dir` and the shared one it is in; null unless all three name each other. */
async function worktreeDirs(
  dir: string,
  known?: string,
): Promise<{ own: string; common: string } | null> {
  const own = await namedGitDir(path.join(dir, '.git'), known);
  if (!own || path.basename(path.dirname(own)) !== 'worktrees') return null;
  const common = path.dirname(path.dirname(own));
  const back = await text(path.join(own, 'gitdir'));
  const at =
    back === null ? null : leadsTo(await fsp.realpath(own), back, path, dir);
  const shared = await sharedBy(own, known);
  return at &&
    sameFolder(path.dirname(at), dir) &&
    shared &&
    sameFolder(shared, common)
    ? { own, common }
    : null;
}

/** The shared git folder of the repository that `dir` is a linked worktree of; null when it is not one as git made it. */
export const worktreeOwner = async (dir: string): Promise<string | null> =>
  (await worktreeDirs(dir).catch(() => null))?.common ?? null;

/** The settings in a config file, each as its section and its line. */
function settingsIn(config: string | null): string[] {
  let section = '';
  return (config ?? '').split(/\r?\n/).flatMap((row) => {
    const line = row.trim();
    if (line === '') return [];
    if (/^\[[^\]]*\]$/.test(line)) {
      section = line.toLowerCase();
      return [];
    }
    return [`${section} ${line}`];
  });
}

/** What a sparse checkout sets for one worktree: git writes these itself, and they only say which files are there. */
const SPARSE =
  /^\[(core\] sparsecheckout(cone)?|index\] sparse) = (true|false)$/i;

/**
 * Whether a worktree has no settings of its own but those git gave it: it copies the repository's when that keeps
 * settings per worktree, as every sparse checkout does.
 */
async function ownSettingsHold(own: string, froms: string[]): Promise<boolean> {
  const file = path.join(own, 'config.worktree');
  const st = await fsp.lstat(file).catch(() => null);
  if (!st) return true;
  if (!st.isFile()) return false;
  const given = new Set<string>();
  for (const from of froms)
    for (const x of settingsIn(await text(path.join(from, 'config.worktree'))))
      given.add(x);
  return settingsIn(await fsp.readFile(file, 'utf8')).every(
    (x) => SPARSE.test(x) || given.has(x),
  );
}

/** Whether anything below the root of `root` is named `.git`, in any spelling a disk may take for it. Links are not followed. */
async function gitBelow(root: string): Promise<boolean> {
  const todo = [root];
  while (todo.length > 0) {
    const dir = todo.pop() as string;
    const entries = await fsp
      .readdir(dir, { withFileTypes: true })
      .catch((e: NodeJS.ErrnoException) => {
        // Gone since it was listed.
        if (e.code === 'ENOENT' && dir !== root) return [];
        throw e;
      });
    for (const e of entries)
      if (sameName(e.name) === '.git') {
        // The root's own is looked at by itself; another spelling beside it is not that one.
        if (dir !== root || e.name !== '.git') return true;
      } else if (e.isDirectory()) todo.push(path.join(dir, e.name));
  }
  return false;
}

/**
 * Whether `dir` is a worktree of `repoPath` as git made it, with no other repository in it. Asked before git runs in
 * a folder an agent had. It needs nothing recorded before the run, so it also answers for a folder of an earlier start:
 * what it compares with lies in the repository, where such a run cannot write.
 */
export async function isOwnWorktree(
  repoPath: string,
  dir: string,
  /** False only when it was found so before and no run could write there since: the folders below are not walked. */
  walk = true,
): Promise<boolean> {
  try {
    const at = await worktreeDirs(dir, repoPath);
    if (!at) return false;
    const repo = await gitDirsOf(repoPath);
    return (
      sameFolder(at.common, repo.common) &&
      (await ownSettingsHold(at.own, [repo.own, repo.common])) &&
      !(walk && (await gitBelow(dir)))
    );
  } catch {
    // What cannot be read is not trusted.
    return false;
  }
}
