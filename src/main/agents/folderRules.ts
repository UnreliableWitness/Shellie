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
  /** Names of files and folders that are never written, at any depth. */
  neverWrite?: string[];
};

export type Judged = { ok: true; file: string } | { ok: false; why: string };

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

/** The real path of a file, or of its nearest folder that exists plus the rest. Null when it cannot be told. */
async function realOf(file: string): Promise<string | null> {
  const rest: string[] = [];
  for (let at = file; ; at = path.dirname(at)) {
    try {
      // The promise version asks the system, so it also undoes short names and another case.
      return path.join(await fs.realpath(at), ...rest);
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null;
    }
    // A link to something that is not there: writing to it would make that, wherever it is.
    if (await fs.lstat(at).catch(() => null)) return null;
    if (path.dirname(at) === at) return null;
    rest.unshift(path.basename(at));
  }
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
): string | undefined {
  const around = folders.filter((folder) => isInside(folder, file));
  const parts = (
    around.length > 0 ? around.map((f) => path.relative(f, file)) : [file]
  ).flatMap((p) => p.split(path.sep).map(sameName));
  return names.find((name) => parts.includes(sameName(name)));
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
  platform: NodeJS.Platform = process.platform,
): Promise<Judged> {
  const no = (why: string): Judged => ({ ok: false, why });
  if (asked === '') return no('The path is empty.');
  if (asked.includes('\0'))
    return no('The path has a character that is not allowed.');
  if (asked.length > PATH_MAX) return no('The path is too long.');

  const absolute = (folders: string[]) =>
    folders.filter((f) => path.isAbsolute(f));
  const write = absolute(rules.write);
  const all = [...absolute(rules.read), ...write];
  if (platform === 'win32' && isWindowsTrick(asked, [rules.base, ...all]))
    return no(
      'That path cannot be used: give a plain one, without a colon, a device name, another computer, or a name that ends in a dot or a space.',
    );

  const plain = path.resolve(rules.base, asked);
  const file = await realOf(plain);
  if (file === null) return no(OUTSIDE);
  const realFolders = async (folders: string[]) =>
    (await Promise.all(folders.map(realOf))).filter((f) => f !== null);
  if (!(await realFolders(all)).some((folder) => isInside(folder, file)))
    return no(OUTSIDE);
  if (use === 'read') return { ok: true, file };

  const writeReal = await realFolders(write);
  if (!writeReal.some((folder) => isInside(folder, file)))
    return no('That may be read but not written.');
  const names = rules.neverWrite ?? [];
  const closed =
    closedName(names, write, plain) ?? closedName(names, writeReal, file);
  if (closed !== undefined) return no(`Nothing in ${closed} may be written.`);
  return { ok: true, file };
}
