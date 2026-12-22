/**
 * Shellie's pages as they are in a brain folder: reading them, the identity each repository page is for, and the one
 * rule that names a repository's page. Used by the Project view, its save, the join and the merge.
 */
import fs from 'node:fs/promises';
import {
  isPageNameOf,
  isShelliePagePath,
  PROJECT_PAGE,
  readProjectPage,
  repositoryPageName,
} from '../../../shared/projectPages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { splitFrontmatter } from '../pages';
import { absPath } from '../paths';

/** The pages Shellie owns as they are in the folder: the project page's text and each repository page's. */
export type ShelliePages = {
  project: string | null;
  repositories: Map<string, string>;
  /** The pages that are there and could not be opened, by path. */
  unread?: string[];
  /** The folder of pages could not be read, or the brain's folder is gone: nothing is known of its pages. */
  folderUnread?: boolean;
};

/** Shellie's pages in the brain folder (`wiki/shellie-project.md`, `wiki/shellie-repo-*.md`), read as they are now. */
export async function readShelliePages(dir: string): Promise<ShelliePages> {
  let folderUnread = false as boolean;
  const names = await fs
    .readdir(absPath(dir, 'wiki'))
    .catch(async (e: NodeJS.ErrnoException) => {
      // A brain without a wiki folder yet has no pages; a brain that is not there says nothing about its pages.
      folderUnread =
        e.code !== 'ENOENT' ||
        !(await fs.stat(dir).then(
          () => true,
          () => false,
        ));
      return [] as string[];
    });
  const repositories = new Map<string, string>();
  const unread: string[] = [];
  let project: string | null = null;
  for (const name of names.sort()) {
    const rel = `wiki/${name}`;
    if (!isShelliePagePath(rel)) continue;
    const text = await fs.readFile(absPath(dir, rel), 'utf8').catch(() => null);
    if (text === null) {
      unread.push(rel);
      continue;
    }
    if (rel === PROJECT_PAGE) project = text;
    else repositories.set(rel, text);
  }
  return {
    project,
    repositories,
    ...(unread.length > 0 && { unread }),
    ...(folderUnread && { folderUnread }),
  };
}

/** The ids of the bots the project page lists; none when there is no page or it cannot be read. */
export async function expectedBots(dir: string): Promise<string[]> {
  const { project } = await readShelliePages(dir);
  const read = project === null ? null : readProjectPage(project);
  return read?.ok ? read.facts.bots : [];
}

/** A page's front matter field as text, or '' when it has none. */
export const fieldOf = (text: string, key: string): string => {
  const v = splitFrontmatter(text).data?.[key];
  return typeof v === 'string' ? v : '';
};

/**
 * The identity of each repository page's address (see `remoteIdentity`), read from its front matter even when the
 * page does not fit the form; '' for a page whose address cannot be read. What `repositoryPageName` takes as `taken`.
 */
export function pageIdentities(
  pages: ReadonlyMap<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [rel, text] of pages) out.set(rel, identityOfPageText(text) ?? '');
  return out;
}

/** The identity of a repository page's address, read from its front matter; null when it cannot be read. */
export const identityOfPageText = (text: string): string | null =>
  remoteIdentity(fieldOf(text, 'address'));

/** How the view names a repository page Shellie cannot read. */
export const UNREADABLE = 'A repository page that cannot be read';

/** Why a repository's page path cannot be the one the view showed. */
export const TWO_PAGES =
  'Another page is for this repository. Keep one of them first.';

/** The pages whose address has this identity, sorted. A page whose address cannot be read is no repository's here. */
export function pagesOf(
  identity: string,
  taken: ReadonlyMap<string, string>,
): string[] {
  return [...taken]
    .filter(([, id]) => id === identity)
    .map(([rel]) => rel)
    .sort();
}

/**
 * The one rule by which a repository claims a page whose address cannot be read (broken by hand): the save claims it
 * only when it is the path the view showed for that repository (`wanted`) and a name the repository can get; the view
 * gives each such page to at most one repository with no page of its own (`claimBrokenPages`).
 */
const claims = (
  identity: string,
  taken: ReadonlyMap<string, string>,
  wanted: string | undefined,
): wanted is string =>
  wanted !== undefined &&
  taken.get(wanted) === '' &&
  isPageNameOf(identity, wanted);

/**
 * The view's claim of each page whose address cannot be read, by path: the repository (of those on this computer
 * with no page of their own, `identities`) whose plain name it is first, else the first by identity; each repository
 * claims at most one. The same every time; a repository left without a claim is proposed at its own name.
 */
export function claimBrokenPages(
  identities: Iterable<string>,
  taken: ReadonlyMap<string, string>,
): Map<string, string> {
  const free = [...identities]
    .filter((id) => pagesOf(id, taken).length === 0)
    .sort();
  const out = new Map<string, string>();
  const used = new Set<string>();
  const broken = [...taken]
    .filter(([, id]) => id === '')
    .map(([rel]) => rel)
    .sort();
  for (const rel of broken) {
    const can = free.filter((id) => !used.has(id) && isPageNameOf(id, rel));
    const plain = can.find((id) => repositoryPageName(id, new Map()) === rel);
    const who = plain ?? can[0];
    if (who === undefined) continue;
    out.set(rel, who);
    used.add(who);
  }
  return out;
}

/**
 * The page path of a repository, the one rule for the save (the view names by the same rule): a page broken by hand
 * when it is the view's path for it (`claims`); else the page the brain already has for it (wherever a split, an old
 * name or a hand edit left it); else `wanted` when no page is there and it is a name this identity can get (named
 * beside other proposals, it stays savable alone); else the name `repositoryPageName` gives it beside `taken`. `two`
 * when two pages are the repository's: which to keep is a person's choice.
 */
export function repositoryPagePath(
  identity: string,
  taken: ReadonlyMap<string, string>,
  wanted?: string,
): { rel: string; two: boolean } {
  const own = pagesOf(identity, taken);
  if (claims(identity, taken, wanted))
    return { rel: wanted, two: own.length > 0 };
  if (own.length) return { rel: own[0], two: own.length > 1 };
  if (
    wanted !== undefined &&
    !taken.has(wanted) &&
    isPageNameOf(identity, wanted)
  )
    return { rel: wanted, two: false };
  return { rel: repositoryPageName(identity, taken), two: false };
}
