import { promises as fs } from 'node:fs';
import path from 'node:path';
import { nameIn, sameName } from '../../shared/claudeProtected';
import { isInside } from '../paths';
import { choicesOf, globTrails, type Trail, type Trails } from './glob';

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
   * What is closed inside the folders: patterns as `globMatcher` has them, that start in `folder`, an absolute path. All
   * below a path that fits is closed too. `write` is what only Shellie changes. What is closed for reading is closed
   * for writing as well.
   *
   * A path is judged by its real path, by the path that was asked and by each link it goes through. So close a place by
   * its real path: one that is only named through a link stays open by its real path, unless that link itself is one of
   * the folders of the run.
   */
  closed?: { folder: string; read?: string[]; write?: string[] }[];
  /**
   * The same in the words of an agent whose rules are no such patterns, for a file named from `base` with `/`. It is asked
   * about files only: for a folder it says nothing of what is in it.
   */
  isClosed?: (use: Use, file: string) => boolean;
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
const NOT_READ = 'This file may not be read.';
const NOT_CHANGED = 'This file may not be read or changed.';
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
 * `isCut`: the way goes on with `..` after it. So it tells what was passed, but it is not the file, and it stays the
 * folder or link that it is.
 */
type Passed = { file: string; isCut: boolean };
type Way = {
  file: string;
  /** What the path was after each link. */
  passed: Passed[];
  /** The links it went through: the folder of each, and the names from the link on. */
  links: { folder: string; names: string[]; isCut: boolean }[];
  /** The path itself is a link, and not only a folder it is in. */
  isLink: boolean;
};

/** The names before the first `..`: what comes after it is somewhere else. */
const untilUp = (names: string[]): string[] =>
  names.includes('..') ? names.slice(0, names.indexOf('..')) : names;

/**
 * `file` with every link on its way replaced by what it leads to. On Windows each target is judged by its text before
 * anything there is asked for: following a link to another computer sends that computer the person's sign-in. Null
 * when a link is refused. The way to the run's own folders is trusted: Shellie chose those.
 */
async function withoutLinks(
  file: string,
  folders: Folder[],
  disk: Disk,
): Promise<Way | null> {
  const p = disk.path;
  const texts = folders.flatMap((f) => [f.given, f.real]);
  const passed: Passed[] = [];
  const met: Way['links'] = [];
  let isLink = false;
  let start = p.parse(file).root;
  let names = p.relative(start, file).split(p.sep);
  for (let links = 0; links <= LINKS_MAX; links++) {
    names = names.filter((name) => name !== '' && name !== '.');
    passed.push({
      file: p.join(start, ...untilUp(names)),
      isCut: names.includes('..'),
    });
    if (!names.includes('..')) {
      const next = p.join(start, ...names);
      for (const { given, real } of folders)
        for (const folder of [given, real])
          if (isInside(folder, next, p)) {
            start = real;
            names = p
              .relative(folder, next)
              .split(p.sep)
              .filter((name) => name !== '');
          }
    }
    let at = start;
    let target: string | null = null;
    for (const [i, name] of names.entries()) {
      if (name === '..') {
        at = p.dirname(at);
        continue;
      }
      const folder = at;
      at = p.join(at, name);
      const after = names.slice(i + 1);
      try {
        if (!(await disk.lstat(at)).isSymbolicLink()) continue;
        target = await disk.readlink(at);
      } catch (e) {
        if (!isMissing(e) || after.includes('..')) return null;
        // Below what is not there are no links.
        at = p.join(at, ...after);
        break;
      }
      if (disk.isWindows && isWindowsTrick(target, texts)) return null;
      isLink ||= after.length === 0;
      met.push({
        folder,
        names: [name, ...untilUp(after)],
        isCut: after.includes('..'),
      });
      if (disk.isWindows) {
        // Windows takes `..` out of the text of a target. The others go up from where a link before it leads.
        const next = p.resolve(folder, target, ...after);
        start = p.parse(next).root;
        names = p.relative(start, next).split(p.sep);
      } else {
        start = p.isAbsolute(target) ? p.parse(target).root : folder;
        names = [...target.split(p.sep), ...after];
      }
      break;
    }
    if (target === null) return { file: at, passed, links: met, isLink };
  }
  return null;
}

/** The first of `names` that `file` has below one of `folders`; anywhere in it when it is in none of them. */
function closedName(
  names: string[],
  folders: string[],
  file: string,
  p: typeof path,
): string | undefined {
  const around = folders.filter((folder) => isInside(folder, file, p));
  const paths =
    around.length > 0 ? around.map((f) => p.relative(f, file)) : [file];
  for (const below of paths) {
    const name = nameIn(names, below.split(p.sep));
    if (name !== undefined) return name;
  }
  return undefined;
}

/** The names in a path, each in the one form of `sameName`. */
const namesIn = (file: string, p: typeof path): string[] =>
  p
    .resolve(file)
    .split(p.sep)
    .filter((name) => name !== '')
    .map(closedForm);
/** Some letters become one with a slash in it, and that must not make two names of one. */
const closedForm = (name: string): string =>
  sameName(name).replaceAll('/', '\0');

/** The names of each choice of a pattern. Throws for one that would match nothing: it would leave open what it names. */
function namesOfPattern(pattern: string): string[][] {
  const marks = (text: string) => text.replace(/[^/{},*?]/g, '');
  const folded = sameName(pattern);
  const choices = choicesOf(folded)?.map((choice) => choice.split('/'));
  const isWrong = (name: string) =>
    ['', '.', '..'].includes(name) || /[{}[\]\\]|^!/.test(name);
  if (
    !choices ||
    choices.some((names) => names.some(isWrong)) ||
    // A look-alike of a mark is no mark to who wrote it.
    marks(folded) !== marks(pattern)
  )
    throw new Error(`Not a pattern for what is closed: ${pattern}`);
  return choices;
}

type Place = { folder: string; read: Trails; write: Trails };
/** Made once for a run: reading the patterns takes longer than using them. */
export type Closed = Place[];

/** What `rules` close. Throws when that is not written well. */
export const closedOf = (rules: FolderRules, disk: Disk = realDisk): Closed =>
  (rules.closed ?? []).map((c) => {
    if (!disk.path.isAbsolute(c.folder))
      throw new Error(`A closed folder has to be absolute: ${c.folder}`);
    const trails = (patterns: string[] = []) =>
      globTrails(patterns.flatMap(namesOfPattern));
    return { folder: c.folder, read: trails(c.read), write: trails(c.write) };
  });

/** Where a path is in a closed folder: how much of the way to it, and from there on how far in its patterns. */
type Spot = {
  place: Place;
  isCut: boolean;
  way: string[];
  done: number;
  read: Trail;
  write: Trail;
};

/** The spots one name further, without those of folders that the path is not in. */
function further(spots: Spot[], name: string): Spot[] {
  const next: Spot[] = [];
  for (const s of spots)
    if (s.done === s.way.length)
      next.push({
        ...s,
        read: s.place.read.step(s.read, name),
        write: s.place.write.step(s.write, name),
      });
    else if (s.way[s.done] === name) next.push({ ...s, done: s.done + 1 });
  return next;
}

/** Why a path with these spots is closed for a use; null when it is not. */
function whyAt(spots: Spot[], use: Use): string | null {
  const inside = spots.filter((s) => s.done === s.way.length);
  if (inside.some((s) => s.read.isHit))
    return use === 'read' ? NOT_READ : NOT_CHANGED;
  if (use === 'read') return null;
  if (inside.some((s) => s.write.isHit))
    return 'Only Shellie changes this file.';
  const isOnTheWay = (s: Spot) =>
    !s.isCut &&
    (s.done < s.way.length ||
      s.place.read.isOnTheWay(s.read) ||
      s.place.write.isOnTheWay(s.write));
  return use === 'write' && spots.some(isOnTheWay)
    ? 'That has to stay a folder: something closed belongs in it.'
    : null;
}

/**
 * The spots of `paths`. Letter case and look-alikes do not count on any system: a Mac's disk takes another case for the
 * same name too, and cannot tell so before the file is there. Where the closed folders really are is asked each time,
 * so a folder that is moved or replaced during a run does not open. Null when that cannot be told.
 */
async function spotsOf(
  closed: Closed,
  paths: Passed[],
  folders: Folder[],
  disk: Disk,
): Promise<Spot[] | null> {
  const p = disk.path;
  const starts: Spot[] = [];
  for (const place of closed) {
    // Most often it is one of the folders of the run, and those were just asked.
    const real =
      folders.find((f) => f.given === place.folder)?.real ??
      (await realOf(place.folder, disk));
    if (real === null) return null;
    for (const folder of new Set([place.folder, real]))
      starts.push({
        place,
        isCut: false,
        way: namesIn(folder, p),
        done: 0,
        read: place.read.start,
        write: place.write.start,
      });
  }
  const whole = new Set(paths.flatMap((x) => (x.isCut ? [] : [x.file])));
  const cut = new Set(paths.flatMap((x) => (x.isCut ? [x.file] : [])));
  return [...new Set([...whole, ...cut])].flatMap((file) =>
    namesIn(file, p).reduce(
      (spots, name) => (spots.length === 0 ? spots : further(spots, name)),
      whole.has(file) ? starts : starts.map((s) => ({ ...s, isCut: true })),
    ),
  );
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
  closed: Closed = closedOf(rules, disk),
): Promise<Judged> {
  const { judged } = await look(rules, use, asked, disk, closed);
  return judged;
}

/**
 * Judges a folder for reading, and says which names right in it are closed. For a real folder and an ordinary file in
 * it that is all there is to judge.
 */
export async function judgeFolder(
  rules: FolderRules,
  folder: string,
  disk: Disk,
  closed: Closed,
): Promise<{ judged: Judged; isClosed: (name: string) => boolean }> {
  const { judged, spots } = await look(rules, 'read', folder, disk, closed);
  return {
    judged,
    isClosed: (name) =>
      spots.length > 0 &&
      whyAt(further(spots, closedForm(name)), 'read') !== null,
  };
}

async function look(
  rules: FolderRules,
  use: Use,
  asked: string,
  disk: Disk,
  closed: Closed,
): Promise<{ judged: Judged; spots: Spot[] }> {
  const p = disk.path;
  let spots: Spot[] = [];
  const no = (why: string) => ({
    judged: { ok: false, why } satisfies Judged,
    spots,
  });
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
  let way: Way | null = { file: plain, passed: [], links: [], isLink: false };
  if (disk.isWindows) {
    // The real folders too: a folder on a mapped drive really is on a share, and files found there are asked by that.
    const texts = all.flatMap((f) => [f.given, f.real]);
    if (isWindowsTrick(asked, texts))
      return no(
        'That path cannot be used: give a plain one, without a colon, a device name, another computer, or a name that ends in a dot or a space.',
      );
  }
  if (disk.isWindows || closed.length > 0 || use === 'remove')
    way = await withoutLinks(plain, all, disk);
  const file = way && (await realOf(way.file, disk));
  if (!way || file === null || !all.some((f) => isInside(f.real, file, p)))
    return no(OUTSIDE);
  if (closed.length > 0) {
    const paths = [...way.passed];
    const add = (whole: string) => paths.push({ file: whole, isCut: false });
    add(file);
    add(plain);
    for (const { folder, names, isCut } of way.links) {
      // Its real folder undoes short names and another case.
      const real = await realOf(folder, disk);
      if (real === null) return no(OUTSIDE);
      paths.push({ file: p.join(real, ...names), isCut });
    }
    // A folder of the run that is a link has a place of its own beside the real one, and may be closed by that.
    for (const { given, real } of all)
      if (given !== real && isInside(real, file, p)) {
        const below = p.relative(real, file);
        add(p.join(given, below));
        // The top of a share may be closed to the person; then the name that was given has to do.
        const folder = await realOf(p.dirname(given), disk);
        if (folder !== null) add(p.join(folder, p.basename(given), below));
      }
    const found = await spotsOf(closed, paths, all, disk);
    if (!found) return no('Shellie cannot tell what is closed here.');
    spots = found;
  }
  const base = all.find((f) => f.given === rules.base)?.real ?? rules.base;
  const why =
    whyAt(spots, use) ??
    ([p.relative(rules.base, plain), p.relative(base, file)].some((name) =>
      rules.isClosed?.(use, name.split(p.sep).join('/')),
    )
      ? use === 'read'
        ? NOT_READ
        : NOT_CHANGED
      : null);
  const yes = { judged: { ok: true, file } satisfies Judged, spots };
  if (use === 'read') {
    const given = all.flatMap((f) => [f.given, f.real]);
    // For every run: git's settings can hold a sign-in, and `git_read` tells the history.
    const isGits = [plain, file].some((at) =>
      closedName(['.git'], given, at, p),
    );
    return why === null && !isGits ? yes : no(why ?? NOT_READ);
  }

  if (!write.some((f) => isInside(f.real, file, p)))
    return no('That may be read but not written.');
  const names = rules.neverWrite ?? [];
  const folders = write.flatMap((f) => [f.given, f.real]);
  const name =
    closedName(names, folders, plain, p) ?? closedName(names, folders, file, p);
  if (name !== undefined)
    return no(`This file may not be changed: ${name} is protected.`);
  if (why !== null) return no(why);
  // `file` is what the link leads to, and that is not what was asked to go.
  if (use === 'remove' && way.isLink)
    return no('That is a link, and only an ordinary file can be removed.');
  return yes;
}
