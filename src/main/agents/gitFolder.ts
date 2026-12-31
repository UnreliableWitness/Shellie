import { promises as fs, type Dirent, type Stats } from 'node:fs';
import path from 'node:path';
import { samePath } from '../paths';
import { leadsTo } from '../services/gitFiles';

const NONE = 'This folder has no git history.';
const BELOW =
  'This folder is inside a git repository and is not its top folder, so its history cannot be read here.';
const ELSEWHERE =
  'The git files of this folder lead to another place, so its history cannot be read here.';
const SUBMODULE =
  'This folder is a submodule of another repository, so its history cannot be read here.';
const BORROWS =
  'This repository borrows its history from another one, so it cannot be read here.';

/** Longer than any path that git writes in a file of its own. */
const SAID_MAX = 8192;

/** What is asked of the disk, so what Windows says of OneDrive's folders can be tested anywhere. */
export type Look = {
  lstat: (file: string) => Promise<Stats>;
  readdir: (folder: string) => Promise<Dirent[]>;
};
const realLook: Look = {
  lstat: (file) => fs.lstat(file),
  readdir: (folder) => fs.readdir(folder, { withFileTypes: true }),
};

const typeOf = (file: string, look: Look = realLook) =>
  look.lstat(file).catch(() => null);

/** The one line in a small file of git's own; null when it is not such a file. A link is not followed. */
async function lineIn(file: string): Promise<string | null> {
  const st = await typeOf(file);
  if (!st?.isFile() || st.size > SAID_MAX) return null;
  const line = (await fs.readFile(file, 'utf8')).replace(/[\r\n]+$/, '');
  // The last is what stands for bytes that are not text: git would read another name there.
  return line === '' || /[\r\n\0\ufffd]/.test(line) ? null : line;
}

/** Whether two paths are the same folder on the disk. */
const isSame = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all(
    [a, b].map((p) => fs.realpath(p).catch(() => null)),
  );
  return !!x && !!y && samePath(x, y);
};

/** Git may tidy up meanwhile. Any other trouble is not passed over: what cannot be looked at may be a link. */
const unlessGone =
  <T>(instead: T) =>
  (e: NodeJS.ErrnoException): T => {
    if (e.code === 'ENOENT') return instead;
    throw e;
  };

/** The links in a folder and below it. None is followed. */
export async function* linksBelow(
  folder: string,
  look: Look = realLook,
  /** Entries that are not looked at. */
  skip: (at: string) => boolean = () => false,
): AsyncGenerator<string, void> {
  const entries = await look.readdir(folder).catch(unlessGone<Dirent[]>([]));
  for (const e of entries) {
    const at = path.join(folder, e.name);
    if (e.isFile() || skip(at)) continue;
    let isFolder = e.isDirectory();
    if (!isFolder) {
      // A listing also calls a folder a link that OneDrive keeps in the cloud. The disk itself tells them apart.
      const st = await look.lstat(at).catch(unlessGone(null));
      if (st?.isSymbolicLink()) yield at;
      isFolder = st?.isDirectory() ?? false;
    }
    if (isFolder) yield* linksBelow(at, look, skip);
  }
}

/** Whether there is a link in a folder or anywhere below it. */
const hasLink = async (folder: string, look: Look): Promise<boolean> =>
  !(await linksBelow(folder, look).next()).done;

/** Why a git folder does not keep all it says in itself; null when it does. */
async function whyNotWhole(gitDir: string, look: Look): Promise<string | null> {
  for (const name of ['HEAD', 'objects', 'refs', 'packed-refs', 'reftable'])
    if ((await typeOf(path.join(gitDir, name), look))?.isSymbolicLink())
      return ELSEWHERE;
  if (await typeOf(path.join(gitDir, 'commondir'))) return ELSEWHERE;
  if (await typeOf(path.join(gitDir, 'objects', 'info', 'alternates')))
    return BORROWS;
  // Below `refs` are only the ids of commits, and those have to be in `objects`.
  return (await hasLink(path.join(gitDir, 'objects'), look)) ? ELSEWHERE : null;
}

/** The git folder of a linked worktree. It holds when the folder, its git folder and the shared one name each other. */
async function linkedGitDir(
  folder: string,
  look: Look,
): Promise<{ gitDir: string } | { why: string }> {
  const said = /^gitdir: (.+)$/.exec(
    (await lineIn(path.join(folder, '.git'))) ?? '',
  )?.[1];
  const named = said ? leadsTo(folder, said) : null;
  const gitDir = named && (await fs.realpath(named).catch(() => null));
  if (!gitDir) return { why: ELSEWHERE };
  const parent = path.dirname(gitDir);
  if (path.basename(parent) !== 'worktrees')
    return {
      why: /[\\/]modules[\\/]/.test(gitDir) ? SUBMODULE : ELSEWHERE,
    };
  const shared = path.dirname(parent);
  const [back, common] = await Promise.all(
    ['gitdir', 'commondir'].map(async (name) => {
      const line = await lineIn(path.join(gitDir, name));
      return line && leadsTo(gitDir, line);
    }),
  );
  if (
    !back ||
    !common ||
    path.basename(back) !== '.git' ||
    !(await isSame(path.dirname(back), folder)) ||
    !(await isSame(common, shared))
  )
    return { why: ELSEWHERE };
  if (
    (await typeOf(path.join(gitDir, 'HEAD')))?.isSymbolicLink() ||
    (await typeOf(path.join(gitDir, 'refs')))?.isSymbolicLink()
  )
    return { why: ELSEWHERE };
  const why = await whyNotWhole(shared, look);
  return why === null ? { gitDir } : { why };
}

/**
 * The git folder of `folder`, a real path that has to be the top folder of a repository or of a worktree linked to one.
 * Git follows what its own files name to wherever that is, so all that could lead to another repository is refused.
 */
export async function gitFolderOf(
  folder: string,
  look: Look = realLook,
): Promise<{ gitDir: string } | { why: string }> {
  const gitDir = path.join(folder, '.git');
  const st = await typeOf(gitDir);
  if (st?.isFile()) return linkedGitDir(folder, look);
  if (st?.isDirectory()) {
    const why = await whyNotWhole(gitDir, look);
    return why === null ? { gitDir } : { why };
  }
  if (st) return { why: ELSEWHERE };
  for (let at = folder; path.dirname(at) !== at;) {
    at = path.dirname(at);
    if (await typeOf(path.join(at, '.git'))) return { why: BELOW };
  }
  return { why: NONE };
}
