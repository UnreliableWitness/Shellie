import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isInside } from '../paths';
import { globMatcher } from './glob';

/** What a run may touch. The folders are absolute paths. */
export type FolderRules = {
  /** Where relative paths start. */
  base: string;
  read: string[];
  /** Also readable. */
  write: string[];
  /** Names of files and folders that are never written, at any depth. `.config/git` is a `git` right in a `.config`. */
  neverWrite?: string[];
  /**
   * What is closed inside the folders: patterns (`globMatcher`) that start in `folder`, an absolute path. All below a
   * path that fits is closed too. `write` is what only Shellie changes. What is closed for reading is closed for
   * writing as well.
   */
  closed?: { folder: string; read?: string[]; write?: string[] }[];
  /** The run may remove single files where it may write. */
  canRemove?: true;
};

export type Use = 'read' | 'write' | 'remove';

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
/** A link on the way to a file: where it is, and what came after it in the path. */
type Link = { at: string; rest: string[] };

/**
 * `file` with every link on its way replaced by what it leads to, and those links. On Windows each target is judged by
 * its text before anything there is asked for: following a link to another computer sends that computer the person's
 * sign-in. Null when a link is refused. The way to the run's own folders is trusted: Shellie chose those.
 */
async function withoutLinks(
  file: string,
  folders: Folder[],
  disk: Disk,
): Promise<{ file: string; links: Link[] } | null> {
  const p = disk.path;
  const passed: Link[] = [];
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
      if (disk.isWindows && isWindowsTrick(target, texts)) return null;
      const after = names.slice(i + 1);
      passed.push({ at, rest: after });
      next = p.resolve(p.dirname(at), target, ...after);
      break;
    }
    if (target === null)
      return { file: p.join(start, ...names), links: passed };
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

/** The names in a path, each in the one form of `sameName`. */
const namesIn = (file: string, p: typeof path): string[] =>
  p
    .resolve(file)
    .split(p.sep)
    .filter((name) => name !== '')
    // Some letters become one with a slash in it, and that must not make two names of one.
    .map((name) => sameName(name).replaceAll('/', '\0'));

/** What `file` is called below `folder`; null when it is not in it. */
function namesBelow(
  folder: string,
  file: string,
  p: typeof path,
): string[] | null {
  const above = namesIn(folder, p);
  const names = namesIn(file, p);
  return above.every((name, i) => names[i] === name)
    ? names.slice(above.length)
    : null;
}

/** Whether a file is closed by one of `patterns`, itself or by a folder it is in. */
function closedBy(patterns: string[]): (names: string[]) => boolean {
  const matchers = patterns.map((pattern) => {
    const matcher = globMatcher(sameName(pattern));
    // It would match nothing, and so leave open what it was to close.
    const isEmpty = pattern
      .split('/')
      .some((name) => ['', '.', '..'].includes(name));
    if (!matcher || isEmpty || pattern.includes('\\'))
      throw new Error(`Not a pattern for what is closed: ${pattern}`);
    return matcher;
  });
  return (names) => {
    for (let n = Math.min(1, names.length); n <= names.length; n++) {
      const file = names.slice(0, n).join('/');
      if (matchers.some((isMatch) => isMatch(file))) return true;
    }
    return false;
  };
}

/** Throws when what `rules` close is not written well. */
export function checkClosed(rules: FolderRules, disk: Disk = realDisk) {
  return (rules.closed ?? []).map((c) => {
    if (!disk.path.isAbsolute(c.folder))
      throw new Error(`A closed folder has to be absolute: ${c.folder}`);
    return {
      folder: c.folder,
      isUnread: closedBy(c.read ?? []),
      isUnwritten: closedBy(c.write ?? []),
    };
  });
}

/**
 * Says why one of `paths` is closed for a use; null when none is. Letter case and look-alikes do not count on any
 * system: a Mac's disk takes another case for the same name too, and cannot tell so before the file is there.
 */
export async function closedPlaces(
  rules: FolderRules,
  disk: Disk = realDisk,
): Promise<(use: Use, paths: string[]) => string | null> {
  const p = disk.path;
  const places = await Promise.all(
    checkClosed(rules, disk).map(async (c) => ({
      ...c,
      real: await realOf(c.folder, disk),
    })),
  );
  return (use, paths) => {
    let isUnwritten = false;
    for (const place of places) {
      if (place.real === null)
        return 'Shellie cannot tell what is closed here.';
      for (const file of paths)
        for (const folder of [place.folder, place.real]) {
          const names = namesBelow(folder, file, p);
          if (!names) continue;
          if (place.isUnread(names))
            return use === 'read'
              ? 'This file may not be read.'
              : 'This file may not be read or changed.';
          isUnwritten ||= place.isUnwritten(names);
        }
    }
    return use !== 'read' && isUnwritten
      ? 'Only Shellie changes this file.'
      : null;
  };
}

/**
 * Says whether a run may read, write or remove a path, and which real file it is. The path comes from a model that may
 * have read hostile text. The caller has to use `file` and not the path that was asked, so what is used is what was
 * judged. Nothing guards against a link that is put there in between: only the run writes in these folders, and its tools
 * cannot make links.
 */
export async function judge(
  rules: FolderRules,
  use: Use,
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
  const hasClosed = (rules.closed ?? []).length > 0;
  let way: { file: string; links: Link[] } | null = { file: plain, links: [] };
  if (disk.isWindows) {
    // The real folders too: a folder on a mapped drive really is on a share, and files found there are asked by that.
    const texts = all.flatMap((f) => [f.given, f.real]);
    if (isWindowsTrick(asked, texts))
      return no(
        'That path cannot be used: give a plain one, without a colon, a device name, another computer, or a name that ends in a dot or a space.',
      );
  }
  if (disk.isWindows || hasClosed || use === 'remove')
    way = await withoutLinks(plain, all, disk);
  const file = way && (await realOf(way.file, disk));
  if (!way || file === null || !all.some((f) => isInside(f.real, file, p)))
    return no(OUTSIDE);
  /** Why it is closed: by its real path, the path that was asked, or the name of a link on the way. */
  const whyClosed = async (): Promise<string | null> => {
    if (!hasClosed) return null;
    const paths = [file, plain];
    for (const link of way.links) {
      const folder = await realOf(p.dirname(link.at), disk);
      if (folder === null) return OUTSIDE;
      paths.push(p.join(folder, p.basename(link.at), ...link.rest));
    }
    return (await closedPlaces(rules, disk))(use, paths);
  };
  if (use === 'read') {
    const why = await whyClosed();
    return why === null ? { ok: true, file } : no(why);
  }

  if (!write.some((f) => isInside(f.real, file, p)))
    return no('That may be read but not written.');
  const names = rules.neverWrite ?? [];
  const folders = write.flatMap((f) => [f.given, f.real]);
  const closed =
    closedName(names, folders, plain, p) ?? closedName(names, folders, file, p);
  if (closed !== undefined)
    return no(`This file may not be changed: ${closed} is protected.`);
  const why = await whyClosed();
  if (why !== null) return no(why);
  // `file` is what the link leads to, and that is not what was asked to go.
  if (use === 'remove' && way.links.some((link) => link.rest.length === 0))
    return no('That is a link, and only an ordinary file can be removed.');
  return { ok: true, file };
}
