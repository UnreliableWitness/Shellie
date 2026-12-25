/**
 * What a brain's git files say of its refs, read without starting git: each git process costs about a tenth of a second
 * on Windows, and most looks at a shared brain find it as it was. Null everywhere means "ask git".
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { SERVER, type GitRun } from './gitUtil';

/** The files do not say: one could not be read (locked for a moment on Windows), or refs are kept another way. */
class Unknown extends Error {}

/** No file there: also a folder in its place (`a` beside `a/b`), or a file where its folder would be. */
const NO_FILE = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);

/**
 * A git file's text; null only when there is none. One that cannot be read now is `Unknown`, never missing: what git
 * keeps elsewhere for a missing file (`packed-refs`) can be older.
 */
async function text(file: string): Promise<string | null> {
  try {
    return (await fs.readFile(file, 'utf8')).trim();
  } catch (e) {
    if (NO_FILE.has((e as NodeJS.ErrnoException).code ?? '')) return null;
    throw new Unknown(undefined, { cause: e });
  }
}

/** The commit id a ref file or line holds; anything else (another ref's name, half a file) is `Unknown`. */
function commitId(s: string): string {
  if (/^[0-9a-f]{40,64}$/.test(s)) return s;
  throw new Unknown();
}

const orNull = (e: unknown): null => {
  if (e instanceof Unknown) return null;
  throw e;
};

/** The git dir of a folder (a worktree's own, which its `.git` file names); null when it has none of its own. */
export async function gitDirOnDisk(dir: string): Promise<string | null> {
  const dotGit = path.join(dir, '.git');
  const st = await fs.stat(dotGit).catch(() => null);
  if (!st) return null;
  if (st.isDirectory()) return dotGit;
  const named = /^gitdir:\s*(.+)$/m.exec(
    (await text(dotGit).catch(orNull)) ?? '',
  )?.[1];
  return named ? path.resolve(dir, named.trim()) : null;
}

/** The commit `ref` is at, null when there is no such ref; rejects with `Unknown` when the files do not say. */
async function readRef(gitDir: string, ref: string): Promise<string | null> {
  // a worktree keeps its HEAD and these to itself, and shares its branches
  if (/^refs\/(bisect|worktree|rewritten)\//.test(ref)) throw new Unknown();
  const common = await text(path.join(gitDir, 'commondir'));
  const refs = common ? path.resolve(gitDir, common) : gitDir;
  // a ref's own file is newer than its line in packed-refs
  const loose = await text(path.join(refs, ref));
  if (loose !== null) return commitId(loose);
  const line = ((await text(path.join(refs, 'packed-refs'))) ?? '')
    .split('\n')
    .find((l) => l.trimEnd().endsWith(` ${ref}`));
  if (line) return commitId(line.split(' ')[0]);
  // the reftable format keeps every ref in this folder
  const tables = await fs.stat(path.join(refs, 'reftable')).then(
    () => true,
    (e: NodeJS.ErrnoException) => !NO_FILE.has(e.code ?? ''),
  );
  if (tables) throw new Unknown();
  return null;
}

/** The commit a full ref name (`refs/…`) is at; null when there is none or the files do not say. */
export const refOnDisk = (
  gitDir: string,
  ref: string,
): Promise<string | null> => readRef(gitDir, ref).catch(orNull);

/** Whether there is surely no such ref: false also when the files do not say. */
export const noRefOnDisk = (gitDir: string, ref: string): Promise<boolean> =>
  readRef(gitDir, ref).then(
    (id) => id === null,
    () => false,
  );

/** HEAD's commit as the git dir's files say it; null when they do not (another way of keeping refs). */
export async function headOnDisk(gitDir: string): Promise<string | null> {
  try {
    const head = await text(path.join(gitDir, 'HEAD'));
    if (head === null) return null;
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    return ref ? await readRef(gitDir, ref) : commitId(head);
  } catch (e) {
    return orNull(e);
  }
}

/**
 * Whether git could find a repository from `dir`: the folder or one above it has a `.git` entry (one that cannot be
 * looked at counts). A brain that is not shared through git has none, and git would only say so, at every look.
 */
async function inARepo(dir: string): Promise<boolean> {
  // Git looks from the real folder, not through a link to it.
  let at = await fs.realpath(dir).catch(() => null);
  while (at !== null) {
    const found = await fs.lstat(path.join(at, '.git')).then(
      () => true,
      (e: NodeJS.ErrnoException) => !NO_FILE.has(e.code ?? ''),
    );
    if (found) return true;
    const up = path.dirname(at);
    at = up === at ? null : up;
  }
  return false;
}

/** The commit the folder's HEAD is at: from git's own files, else from git; '' when there is none (no commit, no repo). */
export async function headOfFolder(git: GitRun, dir: string): Promise<string> {
  const gitDir = await gitDirOnDisk(dir);
  if (!gitDir && !(await inARepo(dir))) return '';
  return (
    (gitDir && (await headOnDisk(gitDir))) ||
    (await git.run(dir, ['rev-parse', '--verify', '-q', 'HEAD']).then(
      (out) => out.trim(),
      () => '',
    ))
  );
}

/**
 * Whether the brain's HEAD and the server's main, as last fetched, are the same commit: nothing to merge and nothing
 * unsent. False when they differ or the files do not say.
 */
export async function inStepOnDisk(dir: string): Promise<boolean> {
  const gitDir = await gitDirOnDisk(dir);
  if (!gitDir) return false;
  const [head, server] = await Promise.all([
    headOnDisk(gitDir),
    refOnDisk(gitDir, `refs/remotes/${SERVER}`),
  ]);
  return head !== null && head === server;
}

/**
 * Changes whenever HEAD or the index does (git replaces the index file: a new `ino`), so what git lists as tracked and
 * says of the history is the same while this is; null when it cannot be told.
 */
export async function trackedStamp(
  dir: string,
): Promise<{ head: string; index: string } | null> {
  const gitDir = await gitDirOnDisk(dir);
  if (!gitDir) return null;
  const [head, st] = await Promise.all([
    headOnDisk(gitDir),
    fs.stat(path.join(gitDir, 'index')).catch(() => null),
  ]);
  return head && st
    ? { head, index: `${st.ino}:${st.mtimeMs}:${st.size}` }
    : null;
}
