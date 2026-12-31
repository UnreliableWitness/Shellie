import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isInside } from '../paths';

/** What a run may touch. The folders are absolute paths. */
export type FolderRules = {
  /** Where relative paths start. */
  base: string;
  read: string[];
  /** Also readable. */
  write: string[];
  /** Names of files and folders that are never written, at any depth. `.config/git` is a `git` right in a `.config`. */
  neverWrite?: string[];
};

export type Judged = { ok: true; file: string } | { ok: false; why: string };

/** What `judge` asks of the disk, so the Windows rules can be tested anywhere. */
export type Disk = {
  isWindows: boolean;
  path: typeof path;
  realpath: (file: string) => Promise<string>;
  lstat: (file: string) => Promise<{ isSymbolicLink(): boolean }>;
  readlink: (file: string) => Promise<string>;
};
export const realDisk: Disk = {
  isWindows: process.platform === 'win32',
  path,
  // The promise version asks the system, so it also undoes short names and another case.
  realpath: (file) => fs.realpath(file),
  lstat: (file) => fs.lstat(file),
  readlink: (file) => fs.readlink(file),
};

const LINKS_MAX = 40;
const PATH_MAX = 4096;
const OUTSIDE = 'That is outside the folders of this work.';

/** Names Windows gives to devices, with any ending: `CON`, `nul.txt`. */
const DEVICE =
  /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[\d\u00b9\u00b2\u00b3]|lpt[\d\u00b9\u00b2\u00b3])\s*(\.|$)/i;

/**
 * True for a path that means something else on Windows than it says: a hidden stream, a device, a name whose last dot
 * or space Windows drops, or another computer. It is told from the text alone, because only asking for a path on
 * another computer already sends that computer the person's sign-in.
 */
export function isWindowsTrick(asked: string, folders: string[]): boolean {
  const p = asked.replaceAll('/', '\\');
  // The run's own folder may be on a share.
  if (
    p.startsWith('\\\\') &&
    !folders.some((folder) => isInside(folder, p, path.win32))
  )
    return true;
  return p
    .replace(/^[a-z]:\\/i, '')
    .split('\\')
    .some(
      (name) =>
        name !== '.' &&
        name !== '..' &&
        (/[<>:"|?*\p{Cc}]/u.test(name) ||
          /[. ]$/.test(name) ||
          DEVICE.test(name)),
    );
}

const isMissing = (e: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

/** The real path of a file, or of its nearest folder that exists plus the rest. Null when it cannot be told. */
async function realOf(file: string, disk: Disk): Promise<string | null> {
  const p = disk.path;
  const rest: string[] = [];
  for (let at = file; ; at = p.dirname(at)) {
    try {
      return p.join(await disk.realpath(at), ...rest);
    } catch (e) {
      if (!isMissing(e)) return null;
    }
    // A link to something that is not there: writing to it would make that, wherever it is.
    if (await disk.lstat(at).catch(() => null)) return null;
    if (p.dirname(at) === at) return null;
    rest.unshift(p.basename(at));
  }
}

type Folder = { given: string; real: string };

/**
 * `file` with every link on its way replaced by what it leads to, each target judged by its text before anything
 * there is asked for: following a link to another computer sends that computer the person's sign-in. Null when a link
 * is refused. The way to the run's own folders is trusted: Shellie chose those.
 */
async function withoutLinks(
  file: string,
  folders: Folder[],
  disk: Disk,
): Promise<string | null> {
  const p = disk.path;
  const texts = folders.flatMap((f) => [f.given, f.real]);
  let next = file;
  for (let links = 0; links <= LINKS_MAX; links++) {
    let start = p.parse(next).root;
    let rest = p.relative(start, next);
    for (const { given, real } of folders)
      for (const folder of [given, real])
        if (isInside(folder, next, p)) {
          start = real;
          rest = p.relative(folder, next);
        }
    const names = rest.split(p.sep).filter((name) => name !== '');
    let at = start;
    let target: string | null = null;
    for (const [i, name] of names.entries()) {
      at = p.join(at, name);
      try {
        if (!(await disk.lstat(at)).isSymbolicLink()) continue;
        target = await disk.readlink(at);
      } catch (e) {
        // Below what is not there are no links.
        if (isMissing(e)) break;
        return null;
      }
      if (isWindowsTrick(target, texts)) return null;
      next = p.resolve(p.dirname(at), target, ...names.slice(i + 1));
      break;
    }
    if (target === null) return p.join(start, ...names);
  }
  return null;
}

/** One form for the ways a disk may read the same name: case, look-alike letters, characters that are not shown. */
const sameName = (name: string): string =>
  name
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .normalize('NFKC')
    .toUpperCase()
    .toLowerCase();

/** The first of `names` that `file` has below one of `folders`; anywhere in it when it is in none of them. */
function closedName(
  names: string[],
  folders: string[],
  file: string,
  p: typeof path,
): string | undefined {
  const around = folders.filter((folder) => isInside(folder, file, p));
  const paths = (
    around.length > 0 ? around.map((f) => p.relative(f, file)) : [file]
  ).map((below) => below.split(p.sep).map(sameName));
  return names.find((name) => {
    const wanted = name.split('/').map(sameName);
    return paths.some((parts) =>
      parts.some((_, i) => wanted.every((w, j) => parts[i + j] === w)),
    );
  });
}

/**
 * Says whether a run may read or write a path, and which real file it is. The path comes from a model that may have
 * read hostile text. The caller has to use `file` and not the path that was asked, so what is used is what was judged.
 * Nothing guards against a link that is put there in between: only the run writes in these folders, and its tools
 * cannot make links.
 */
export async function judge(
  rules: FolderRules,
  use: 'read' | 'write',
  asked: string,
  disk: Disk = realDisk,
): Promise<Judged> {
  const p = disk.path;
  const no = (why: string): Judged => ({ ok: false, why });
  if (asked === '') return no('The path is empty.');
  if (asked.includes('\0'))
    return no('The path has a character that is not allowed.');
  if (asked.length > PATH_MAX) return no('The path is too long.');

  const foldersOf = async (given: string[]): Promise<Folder[]> =>
    (
      await Promise.all(
        given
          .filter((f) => p.isAbsolute(f))
          .map(async (f) => ({ given: f, real: await realOf(f, disk) })),
      )
    ).filter((f): f is Folder => f.real !== null);
  const [read, write] = await Promise.all([
    foldersOf(rules.read),
    foldersOf(rules.write),
  ]);
  const all = [...read, ...write];

  const plain = p.resolve(rules.base, asked);
  let unlinked: string | null = plain;
  if (disk.isWindows) {
    // The real folders too: a folder on a mapped drive really is on a share, and files found there are asked by that.
    const texts = all.flatMap((f) => [f.given, f.real]);
    if (isWindowsTrick(asked, texts))
      return no(
        'That path cannot be used: give a plain one, without a colon, a device name, another computer, or a name that ends in a dot or a space.',
      );
    unlinked = await withoutLinks(plain, all, disk);
  }
  const file = unlinked === null ? null : await realOf(unlinked, disk);
  if (file === null || !all.some((f) => isInside(f.real, file, p)))
    return no(OUTSIDE);
  if (use === 'read') return { ok: true, file };

  if (!write.some((f) => isInside(f.real, file, p)))
    return no('That may be read but not written.');
  const names = rules.neverWrite ?? [];
  const folders = write.flatMap((f) => [f.given, f.real]);
  const closed =
    closedName(names, folders, plain, p) ?? closedName(names, folders, file, p);
  if (closed !== undefined)
    return no(`This file may not be changed: ${closed} is protected.`);
  return { ok: true, file };
}
