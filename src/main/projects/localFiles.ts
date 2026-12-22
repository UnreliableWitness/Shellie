/**
 * The files a repository's `copy` list names, for a repository Shellie keeps itself: a fresh clone never has them
 * (they are not in git), so this computer keeps them beside the clones, in `<project>/local/<repo>/<entry>`, and
 * tasks copy them from there. They are secrets: nothing here logs, shows or sends what is in them, they are readable
 * by this user only (where the platform allows), and no link is ever followed, neither in the folder nor out of it.
 */
import { randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import type { KeptEntry } from '../../shared/projectReport';
import type { Repo } from '../../shared/types';
import { entrySegments } from '../copyEntry';
import { pathExists, removeTree, renameWithRetry } from '../fsRetry';
import { isInside, samePath } from '../paths';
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
 * Shellie's own names in the local folder, never copied or named: a copy under way, and the mark of a folder that is
 * only there because a file inside it was chosen, so the folder itself does not count as kept.
 */
const TEMPORARY = '.shellie-tmp-';
const PARTIAL = '.shellie-partial';
const isOwnName = (name: string) =>
  name === PARTIAL || name.startsWith(TEMPORARY);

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
  // A link in the way is not written through, whatever it leads to.
  const there = await fs.lstat(dest).catch(() => null);
  if (there?.isSymbolicLink()) return 1;
  if (found === 'folder') {
    await fs.mkdir(dest, { recursive: true, mode: FOLDER_MODE });
    let links = 0;
    for (const name of await fs.readdir(src))
      if (!isOwnName(name))
        links += await copyTree(path.join(src, name), path.join(dest, name));
    return links;
  }
  if (found !== 'file') return 0;
  await fs.copyFile(src, dest);
  await fs.chmod(dest, ((await fs.stat(dest)).mode & 0o700) | 0o600);
  return 0;
}

/** Where an entry's file or folder comes from: `base` is the local folder (`kept`) or the clone. */
type Source =
  | { state: 'found'; base: string; kept: boolean; folder: boolean }
  /** `outside`: never kept; `link`: a link is in its place, in the local folder (`kept`) or the clone. */
  | { state: 'missing' | 'outside' }
  | { state: 'link'; kept: boolean };

/**
 * What is kept for `entry`; only when nothing is, the clone's own (put there by hand before Shellie kept local
 * files, or tracked). A link in the local folder is an answer of its own: the clone is not asked then.
 */
export async function sourceOf(
  local: string,
  clone: string,
  entry: string,
): Promise<Source> {
  const parts = entrySegments(entry);
  if (!parts) return { state: 'outside' };
  for (const base of [local, clone]) {
    const kept = base === local;
    const found = await (kept ? lookKept(local, parts) : look(clone, parts));
    if (found === 'link') return { state: 'link', kept };
    if (found !== 'file' && found !== 'folder') continue;
    if (kept && (await isPartial(path.join(local, ...parts)))) continue;
    return { state: 'found', base, kept, folder: found === 'folder' };
  }
  return { state: 'missing' };
}

const isPartial = (folder: string) => pathExists(path.join(folder, PARTIAL));

/** The folder to read `entry` from for a repository: its local folder when that has it, else its own folder. */
export async function rootOf(
  repo: Pick<Repo, 'managed' | 'path'>,
  entry: string,
): Promise<string> {
  const local = localFilesOf(repo);
  const source = local && (await sourceOf(local, repo.path, entry));
  return source && source.state === 'found' ? source.base : repo.path;
}

/** A link on the way to `entry` in the worktree. */
export const linkInWorktree = async (worktree: string, entry: string) =>
  (await look(worktree, entrySegments(entry) ?? [])) === 'link';

export type Kept =
  | { state: 'copied'; dest: string; links: number }
  /** `outside`: an entry that is never kept; `link`: a link is in the way, here or in the worktree. */
  | { state: 'missing' | 'outside' | 'link' };

/** Copies what `sourceOf` finds for `entry` into the worktree. */
export async function copyKept(
  local: string,
  clone: string,
  entry: string,
  worktree: string,
): Promise<Kept> {
  const source = await sourceOf(local, clone, entry);
  if (source.state !== 'found') return { state: source.state };
  if (await linkInWorktree(worktree, entry)) return { state: 'link' };
  const parts = entrySegments(entry)!;
  const dest = path.join(worktree, ...parts);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  return {
    state: 'copied',
    dest,
    links: await copyTree(path.join(source.base, ...parts), dest),
  };
}

/**
 * Keeps the file or folder a person chose as `entry`. It is copied beside its place and moved there whole, so a copy
 * that stops half way is never used. What is kept already is refused, or with `replace` goes once the new copy is
 * complete. `links`: how many links inside a chosen folder were left out.
 */
export async function keepChosen(
  local: string,
  entry: string,
  chosen: string,
  o: { replace?: boolean } = {},
): Promise<{ ok: true; links: number } | { ok: false; reason: string }> {
  const no = (reason: string) => ({ ok: false as const, reason });
  const parts = entrySegments(entry);
  if (!parts) return no(`${entry} is outside the repository.`);
  const dest = path.join(local, ...parts);
  const found = await lookKept(local, parts);
  if (found === 'link')
    return no(`A link is in the way of ${entry}. Shellie does not follow it.`);
  if (found === 'other') return no(`Something else is in place of ${entry}.`);
  const partial = found === 'folder' && (await isPartial(dest));
  if (found !== 'missing' && !partial && !o.replace)
    return no(`${entry} is kept already.`);
  // The person's own pick may be a link itself: what it leads to is what they chose.
  const source = await fs.realpath(chosen);
  const project = await fs.realpath(path.dirname(path.dirname(local)));
  const own = path.join(project, 'local', path.basename(local), ...parts);
  // One around its new place would be copied into itself.
  if (
    isInside(source, own) ||
    samePath(source, path.join(project, 'local')) ||
    samePath(source, path.join(project, 'local', path.basename(local)))
  )
    return no('That holds the files Shellie keeps. Choose another.');
  await makeParents(local, parts);
  const beside = () =>
    path.join(path.dirname(dest), `${TEMPORARY}${randomUUID()}`);
  const tmp = beside();
  try {
    const links = await copyTree(source, tmp);
    // What was chosen inside the folder before the folder itself stays.
    if (partial && (await fs.lstat(tmp)).isDirectory())
      await copyTree(dest, tmp);
    if (found === 'missing') await renameWithRetry(tmp, dest);
    else {
      const old = beside();
      await renameWithRetry(dest, old);
      try {
        await renameWithRetry(tmp, dest);
      } catch (e) {
        await renameWithRetry(old, dest);
        throw e;
      }
      // The new one is in place: an old one that stays is not used, and goes with the folder.
      await removeTree(old).catch(() => undefined);
    }
    return { ok: true, links };
  } catch (e) {
    await removeTree(tmp).catch(() => undefined);
    throw e;
  }
}

/** Makes the folders above an entry, for this user only; one made only for what is inside it gets the mark. */
async function makeParents(local: string, parts: string[]): Promise<void> {
  await fs.mkdir(local, { recursive: true, mode: FOLDER_MODE });
  for (const folder of [path.dirname(local), local])
    await fs.chmod(folder, FOLDER_MODE);
  let at = local;
  for (const part of parts.slice(0, -1)) {
    at = path.join(at, part);
    if (await pathExists(at)) continue;
    await fs.mkdir(at, { mode: FOLDER_MODE });
    await fs.writeFile(path.join(at, PARTIAL), '', { mode: 0o600 });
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
      if (isOwnName(e.name)) continue;
      else if (e.isDirectory()) await walk([...parts, e.name]);
      else if (e.isFile()) out.push([...parts, e.name].join('/'));
  };
  if (await isKeptFolder(local)) await walk([]);
  return out.sort();
}

/** What a repository still needs in its local folder: `outside` and `link` can never be copied as they are. */
export type LocalFileNeed = {
  entry: string;
  state: 'missing' | 'outside' | 'link';
  /** Whether it is a folder, as far as its name tells. */
  folder: boolean;
};

/** The entries of a `copy` list with where each comes from, each once; none for a person's own folder. */
async function sourcesOf(
  repo: Pick<Repo, 'managed' | 'path'>,
  copy: string[],
): Promise<{ entry: string; source: Source }[]> {
  const local = localFilesOf(repo);
  if (!local) return [];
  const once = new Map<string, string>();
  for (const entry of copy) {
    const key = entrySegments(entry)?.join('/') ?? `outside:${entry}`;
    if (!once.has(key)) once.set(key, entry);
  }
  return Promise.all(
    [...once.values()].map(async (entry) => ({
      entry,
      source: await sourceOf(local, repo.path, entry),
    })),
  );
}

/** The `copy` entries this computer has nothing for; none for a repository in a person's own folder. */
export async function neededLocalFiles(
  repo: Pick<Repo, 'managed' | 'path'>,
  copy: string[],
): Promise<LocalFileNeed[]> {
  return (await sourcesOf(repo, copy)).flatMap(
    ({ entry, source }): LocalFileNeed[] => {
      if (source.state === 'found') return [];
      if (source.state === 'outside')
        return [{ entry, state: 'outside' as const, folder: false }];
      return [
        {
          entry,
          // A link in the clone is no answer, but a kept file is: it is asked for.
          state:
            source.state === 'link' && source.kept
              ? ('link' as const)
              : ('missing' as const),
          folder:
            /[\\/]$/.test(entry) ||
            !entrySegments(entry)!.at(-1)!.includes('.'),
        },
      ];
    },
  );
}

/** The `copy` entries that are kept in the local folder, the ones a person can replace. */
export async function keptEntries(
  repo: Pick<Repo, 'managed' | 'path'>,
  copy: string[],
): Promise<KeptEntry[]> {
  return (await sourcesOf(repo, copy)).flatMap(({ entry, source }) =>
    source.state === 'found' && source.kept
      ? [{ entry, folder: source.folder }]
      : [],
  );
}

/** Deletes a repository's local folder; behind a link there is nothing of Shellie's to delete. */
export async function removeKept(local: string): Promise<void> {
  if (await isKeptFolder(local)) await removeTree(local);
}
