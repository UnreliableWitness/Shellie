import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import { holds, type Audit, type AuditPart } from '../../../shared/botAudit';
import { listPageFiles } from '../../brain/pages';
import { GitError, type GitClient } from '../../services/GitClient';
import { inside, limited } from '../prepare';

type Git = Pick<GitClient, 'run'>;

/** The tree of a folder at a commit that is there; `''` when the commit has no such folder. */
async function treeOf(
  git: Git,
  repoPath: string,
  commit: string,
  folder: string,
): Promise<string> {
  const id = async (args: string[]) =>
    (await git.run(repoPath, args, limited)).trim();
  try {
    // After `<commit>:` git reads a path only, whatever the folder is called.
    const found = await id([
      'rev-parse',
      '--verify',
      '--quiet',
      `${commit}:${folder}`,
    ]);
    // A submodule is a commit here, mostly one this repo does not have: no folder of this repo either way.
    return (await id(['cat-file', '-t', found])) === 'tree' ? found : '';
  } catch (e) {
    // A git that answered "no"; one that hung, was stopped or did not start says nothing about the folder.
    if (e instanceof GitError && e.code !== null) return '';
    throw e;
  }
}

/** What each folder held at a commit, as git's tree id: it changes when anything beneath the folder does. */
export async function treesOf(
  git: Git,
  repoPath: string,
  commit: string,
  folders: string[],
): Promise<Record<string, string>> {
  // Asked first and not caught: with the repo or the commit gone every folder would read as gone, and two such looks
  // as unchanged.
  const root = (
    await git.run(
      repoPath,
      ['rev-parse', '--verify', `${commit}^{tree}`],
      limited,
    )
  ).trim();
  const trees: [string, string][] = [];
  for (const folder of folders)
    trees.push([
      folder,
      folder === '' ? root : await treeOf(git, repoPath, commit, folder),
    ]);
  return Object.fromEntries(trees);
}

/** Everything a commit holds; a submodule is one entry of its own, not a file. */
export async function filesAt(
  git: Git,
  repoPath: string,
  commit: string,
  signal?: AbortSignal,
): Promise<{ file: string; submodule: boolean }[]> {
  // The listing of a large repo is more than git's usual 16 MB of output; Windows keeps that cap.
  const listing = await git.run(repoPath, ['ls-tree', '-r', '-z', commit], {
    ...limited,
    ownGroup: true,
    signal,
  });
  return listing
    .split('\0')
    .filter((entry) => entry !== '')
    .map((entry) => ({
      file: entry.slice(entry.indexOf('\t') + 1),
      submodule: entry.startsWith('160000 '),
    }));
}

/** Texts and pictures: nothing a look would read for what is wrong. */
const NOT_CODE = /\.(md|txt|png|jpe?g|gif|svg|ico|woff2?|lock)$/i;
const UNCOVERED_ROWS = 20;

/** The code no part covers, counted by top folder (`''`: files in the root), most first. */
export async function uncovered(
  git: Git,
  repos: { name: string; path: string; commit: string }[],
  parts: AuditPart[],
  signal?: AbortSignal,
): Promise<Audit['uncovered']> {
  const rows: Audit['uncovered'] = [];
  for (const repo of repos) {
    // A part left out still covers: a person said no to it, nobody forgot it.
    const folders = parts
      .filter((p) => p.repo === repo.name)
      .flatMap((p) => p.folders);
    const counts = new Map<string, number>();
    for (const { file, submodule } of await filesAt(
      git,
      repo.path,
      repo.commit,
      signal,
    )) {
      if (submodule || NOT_CODE.test(file)) continue;
      if (folders.some((folder) => holds(folder, file))) continue;
      const slash = file.indexOf('/');
      const top = slash < 0 ? '' : file.slice(0, slash);
      counts.set(top, (counts.get(top) ?? 0) + 1);
    }
    for (const [folder, files] of counts)
      rows.push({ repo: repo.name, folder, files });
  }
  return rows.sort((x, y) => y.files - x.files).slice(0, UNCOVERED_ROWS);
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** A mark of each brain page's text, to tell when it was rewritten; `''` when there is no such page. */
export async function pageMarks(
  brainDir: string,
  pages: string[],
): Promise<Record<string, string>> {
  const marks: [string, string][] = [];
  for (const page of pages) {
    const file = inside(brainDir, page);
    const text = file
      ? await fsp.readFile(file, 'utf8').catch(() => null)
      : null;
    marks.push([
      page,
      text === null
        ? ''
        : // A checkout on Windows may write other line ends: the same page.
          hash(text.replaceAll('\r\n', '\n')),
    ]);
  }
  return Object.fromEntries(marks);
}

/** The marks of all pages of the brain. Not of its index: nearly every change of the brain changes it. */
export async function allPageMarks(
  brainDir: string,
): Promise<Record<string, string>> {
  const pages = await listPageFiles(brainDir).catch(() => []);
  return pageMarks(
    brainDir,
    pages.map((p) => `wiki/${p}`),
  );
}

/** One mark for them all: another one once a page is rewritten, comes or goes. */
export const oneMark = (marks: Record<string, string>): string =>
  hash(
    JSON.stringify(Object.entries(marks).sort(([a], [b]) => (a < b ? -1 : 1))),
  );
