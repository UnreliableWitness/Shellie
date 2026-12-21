/**
 * The files a repository's `copy` list names, for a repository Shellie keeps itself: a fresh clone never has them
 * (they are not in git), so this computer keeps them beside the clones, in `<project>/local/<repo>/<entry>`, and
 * tasks copy them from there. They are secrets: nothing here logs, shows or sends what is in them, they are readable
 * by this user only (where the platform allows), and no link is ever followed, neither in the folder nor out of it.
 */
import { randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import type { Repo } from '../../shared/types';
import { removeTree, renameWithRetry } from '../fsRetry';
import { isInside } from '../paths';
import { localFilesFolder } from './projectFolder';

const FOLDER_MODE = 0o700;

/**
 * Where the files of `repo` are kept: beside its clone's `repos` folder, so it is found also when the connection got
 * another project folder since. Null for a repository in a person's own folder.
 */
export function localFilesOf(
  repo: Pick<Repo, 'managed' | 'path'>,
): string | null {
  if (!repo.managed) return null;
  const repos = path.dirname(repo.path);
  const project = path.dirname(repos);
  const workspaces = path.dirname(project);
  if (
    path.basename(repos) !== 'repos' ||
    path.basename(workspaces) !== 'workspaces'
  )
    return null;
  try {
    return localFilesFolder(
      path.dirname(workspaces),
      path.basename(project),
      path.basename(repo.path),
    );
  } catch {
    return null;
  }
}

/**
 * A `copy` entry as path parts inside the repository, on either kind of slash; null for one that is never kept: empty,
 * absolute, with a `..` (also as Windows reads one, `.. `), a drive or stream (`:`), or git's own folder.
 */
export function entrySegments(entry: string): string[] | null {
  if (/^[\\/]/.test(entry) || /[:\0]/.test(entry)) return null;
  const parts = entry.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  if (parts.length === 0 || parts[0].toLowerCase() === '.git') return null;
  // Windows drops dots and spaces at the end of a name.
  return parts.some((s) => /^[. ]+$/.test(s)) ? null : parts;
}

type Found = 'missing' | 'link' | 'file' | 'folder' | 'other';

const kindOf = (st: Stats): Found =>
  // A junction on Windows is one too.
  st.isSymbolicLink()
    ? 'link'
    : st.isDirectory()
      ? 'folder'
      : st.isFile()
        ? 'file'
        : 'other';

/** What is at `base` and then each of `parts`: `link` as soon as one of them is a link, `missing` when one is not there. */
async function look(base: string, parts: string[]): Promise<Found> {
  let at = base;
  let found: Found = 'folder';
  for (const part of ['', ...parts]) {
    if (found !== 'folder') return 'other';
    at = path.join(at, part);
    try {
      found = kindOf(await fs.lstat(at));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
      throw e;
    }
    if (found === 'link') return found;
  }
  return found;
}

/** `look` in a repository's local folder, that folder and the project's `local` folder included. */
const lookKept = (local: string, parts: string[]) =>
  look(path.dirname(local), [path.basename(local), ...parts]);

/** Whether a repository's local folder is there, and is a folder of its own: no link leads to it. */
export const isKeptFolder = async (local: string): Promise<boolean> =>
  (await lookKept(local, [])) === 'folder';

/** Copies a file or folder for this user only; links in it are left out and counted. */
async function copyTree(src: string, dest: string): Promise<number> {
  const found = kindOf(await fs.lstat(src));
  if (found === 'link') return 1;
  if (found === 'folder') {
    await fs.mkdir(dest, { recursive: true, mode: FOLDER_MODE });
    let links = 0;
    for (const name of await fs.readdir(src))
      links += await copyTree(path.join(src, name), path.join(dest, name));
    return links;
  }
  if (found !== 'file') return 0;
  // A link in the way is not written through.
  const there = await fs.lstat(dest).catch(() => null);
  if (there?.isSymbolicLink()) return 1;
  await fs.copyFile(src, dest);
  await fs.chmod(dest, ((await fs.stat(dest)).mode & 0o700) | 0o600);
  return 0;
}

/** Whether a link is on the way to `entry`, in the local folder or in the worktree. */
export async function linkInTheWay(
  local: string,
  entry: string,
  worktree: string,
): Promise<boolean> {
  const parts = entrySegments(entry) ?? [];
  return (
    (await lookKept(local, parts)) === 'link' ||
    (await look(worktree, parts)) === 'link'
  );
}

export type Kept =
  | { state: 'copied'; dest: string; links: number }
  /** `outside`: an entry that is never kept; `link`: a link is in the way, here or in the worktree. */
  | { state: 'missing' | 'outside' | 'link' };

/** Copies what is kept for `entry` into the worktree. */
export async function copyKept(
  local: string,
  entry: string,
  worktree: string,
): Promise<Kept> {
  const parts = entrySegments(entry);
  if (!parts) return { state: 'outside' };
  const found = await lookKept(local, parts);
  if (found === 'link') return { state: 'link' };
  if (found !== 'file' && found !== 'folder') return { state: 'missing' };
  if ((await look(worktree, parts)) === 'link') return { state: 'link' };
  const dest = path.join(worktree, ...parts);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  return {
    state: 'copied',
    dest,
    links: await copyTree(path.join(local, ...parts), dest),
  };
}

/**
 * Keeps the file or folder a person chose as `entry`. It is copied beside its place and moved there whole, so a copy
 * that stops half way is never used. `links`: how many links inside a chosen folder were left out.
 */
export async function keepChosen(
  local: string,
  entry: string,
  chosen: string,
): Promise<{ ok: true; links: number } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  const parts = entrySegments(entry);
  if (!parts) return no(`${entry} is outside the repository.`);
  const found = await lookKept(local, parts);
  if (found === 'link')
    return no(`A link is in the way of ${entry}. Shellie does not follow it.`);
  if (found !== 'missing') return no(`${entry} is kept already.`);
  // The person's own pick may be a link itself: what it leads to is what they chose.
  const source = await fs.realpath(chosen);
  const project = await fs.realpath(path.dirname(path.dirname(local)));
  if (isInside(source, path.join(project, 'local')))
    return no('That folder holds the files Shellie keeps. Choose another.');
  const dest = path.join(local, ...parts);
  await fs.mkdir(path.dirname(dest), { recursive: true, mode: FOLDER_MODE });
  for (const folder of [path.dirname(local), local])
    await fs.chmod(folder, FOLDER_MODE);
  const tmp = path.join(path.dirname(dest), `.shellie-tmp-${randomUUID()}`);
  try {
    const links = await copyTree(source, tmp);
    await renameWithRetry(tmp, dest);
    return { ok: true, links };
  } catch (e) {
    await removeTree(tmp).catch(() => undefined);
    throw e;
  }
}

/** Every file kept in a repository's local folder, by its path there with forward slashes; names only, links left out. */
export async function keptFiles(local: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (parts: string[]) => {
    const entries = await fs.readdir(path.join(local, ...parts), {
      withFileTypes: true,
    });
    for (const e of entries)
      if (e.isDirectory()) await walk([...parts, e.name]);
      else if (e.isFile()) out.push([...parts, e.name].join('/'));
  };
  if (await isKeptFolder(local)) await walk([]);
  return out.sort();
}

/** What a repository still needs in its local folder: `outside` and `link` can never be copied as they are. */
export type LocalFileNeed = {
  entry: string;
  state: 'missing' | 'outside' | 'link';
  /** Whether it is a folder, as far as its name and the clone tell. */
  folder: boolean;
};

/** The `copy` entries with nothing kept for them; none for a repository in a person's own folder. */
export async function neededLocalFiles(
  repo: Pick<Repo, 'managed' | 'path'>,
  copy: string[],
): Promise<LocalFileNeed[]> {
  const local = localFilesOf(repo);
  if (!local) return [];
  const out: LocalFileNeed[] = [];
  const seen = new Set<string>();
  for (const entry of copy) {
    const parts = entrySegments(entry);
    const key = parts ? parts.join('/') : `outside:${entry}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!parts) {
      out.push({ entry, state: 'outside', folder: false });
      continue;
    }
    const found = await lookKept(local, parts);
    if (found === 'file' || found === 'folder') continue;
    out.push({
      entry,
      state: found === 'link' ? 'link' : 'missing',
      folder:
        /[\\/]$/.test(entry) ||
        !parts.at(-1)!.includes('.') ||
        (await look(repo.path, parts)) === 'folder',
    });
  }
  return out;
}

/** Deletes a repository's local folder; behind a link there is nothing of Shellie's to delete. */
export async function removeKept(local: string): Promise<void> {
  if (await isKeptFolder(local)) await removeTree(local);
}
