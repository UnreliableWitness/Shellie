/**
 * Where Shellie keeps the repositories it fetches for a project: `<data>/workspaces/<project>/repos/<repo>`. Every
 * name in that path is a short slug that Windows accepts, never a name from a page used as it is. Pure.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { identityParts } from '../../shared/remoteIdentity';
import { isInside, samePath } from '../paths';

/** The folder under the data folder that holds every project's fetched repositories. */
export const WORKSPACES = 'workspaces';
const PROJECT_MAX = 24;
const REPOSITORY_MAX = 40;
// Short: a Windows path holds the data folder, workspaces, the project, tasks, the task, the repository and its files.
const TASK_MAX = 20;
const TASK_REPOSITORY_MAX = 24;

/** Names Windows refuses for a file or folder, also with an extension (`nul.txt`). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** What a valid slug looks like: lower-case letters and digits, with dots, dashes and underscores inside. */
const SLUG = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

/** Cuts `s` to `max` characters and takes dashes and dots off its ends. */
const trimTo = (s: string, max: number): string =>
  s.slice(0, max).replace(/^[-._]+|[-._]+$/g, '');

/**
 * `name` as a slug of at most `max` characters: accents dropped, lower case, anything else than a letter, a digit, a
 * dot, a dash or an underscore becomes one dash, no dot or dash at either end, never two dots in a row. A name Windows
 * refuses gets `-1` on its first part; an empty result is `fallback`.
 */
function slug(name: string, max: number, fallback: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-');
  let s = trimTo(plain.replace(/^[-._]+/, ''), max) || fallback;
  const [first, ...rest] = s.split('.');
  if (WINDOWS_RESERVED.test(first)) s = [`${first}-1`, ...rest].join('.');
  return s;
}

/** `base`, or `base-2`, `base-3`… cut to `max`, the first that is not in `taken` (any casing). */
function unique(base: string, taken: Set<string>, max: number): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const end = `-${n}`;
    const candidate = `${trimTo(base, max - end.length)}${end}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * A repository folder's slug. `.fetching` and `.worktrees` become `-fetching` and `-worktrees` after slugging (slugging
 * can make them from `x.fetching 1` or a full-width dot), so no repository folder, nor one with `-2` or a hash added,
 * ever has the name of another repository's temporary folder (`<name>.fetching-<hex>`) or worktree root
 * (`<name>.worktrees`).
 */
function repositorySlug(name: string, fallback: string): string {
  return noTemporaryForms(slug(name, REPOSITORY_MAX, fallback));
}

/** Turns `.fetching` and `.worktrees` in a slug into `-fetching` and `-worktrees`. */
function noTemporaryForms(s: string): string {
  return s.replace(/\.(fetching|worktrees)/g, '-$1');
}

/** A task folder's name from the task's slug: at most 20 characters, not one of `taken` (any casing). */
export function taskFolderName(slugged: string, taken: Set<string>): string {
  return unique(
    noTemporaryForms(slug(slugged, TASK_MAX, 'task')),
    taken,
    TASK_MAX,
  );
}

/** The name of a repository's worktree folder inside a task folder: at most 24 characters, not one of `taken`. */
export function taskRepositoryFolderName(
  name: string,
  taken: Set<string>,
): string {
  return unique(
    noTemporaryForms(slug(name, TASK_REPOSITORY_MAX, 'repository')),
    taken,
    TASK_REPOSITORY_MAX,
  );
}

/** `<root>/workspaces/<project>/tasks/<name>`; both names must be plain slugs, never a path. */
export function taskFolderPath(
  root: string,
  project: string,
  name: string,
): string {
  for (const part of [project, name])
    if (!SLUG.test(part) || part.includes('..'))
      throw new Error(`Not a folder name: ${part}`);
  return path.join(root, WORKSPACES, project, 'tasks', name);
}

/** A short, Windows-safe slug for a project's folder, not one of `taken` (the project folders already there). */
export function projectSlug(name: string, taken: Set<string>): string {
  return unique(slug(name, PROJECT_MAX, 'project'), taken, PROJECT_MAX);
}

/**
 * The folder for the repository with git identity `identity` (`remoteIdentity`) in project `project` (a slug from
 * `projectSlug`): `<root>/workspaces/<project>/repos/<name>`, `<name>` the repository's own name. When `taken` (the
 * names already used in that project's `repos` folder, any casing) has it, the owner is added, then a short hash of
 * the identity, so two repositories with one name from different owners get distinct folders. `taken` is not changed.
 */
export function repositoryFolder(
  root: string,
  project: string,
  identity: string,
  taken: Set<string>,
): string {
  if (!SLUG.test(project) || project.includes('..'))
    throw new Error(`Not a project folder name: ${project}`);
  const { owner, name: last } = identityParts(identity);
  const name = repositorySlug(last ?? '', 'repository');
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  const withOwner = owner ? repositorySlug(`${owner}-${name}`, name) : name;
  const hash = createHash('sha256').update(identity).digest('hex').slice(0, 6);
  const chosen = !used.has(name)
    ? name
    : !used.has(withOwner)
      ? withOwner
      : unique(
          `${trimTo(name, REPOSITORY_MAX - hash.length - 1)}-${hash}`,
          used,
          REPOSITORY_MAX,
        );
  return path.join(root, WORKSPACES, project, 'repos', chosen);
}

/**
 * `<root>/workspaces/<project>/local/<repo>`: the local files this computer keeps for the clone `repos/<repo>`. Both
 * names must be plain slugs, never a path.
 */
export function localFilesFolder(
  root: string,
  project: string,
  repoSlug: string,
): string {
  for (const part of [project, repoSlug])
    if (!SLUG.test(part) || part.includes('..'))
      throw new Error(`Not a folder name: ${part}`);
  return path.join(root, WORKSPACES, project, 'local', repoSlug);
}

/** Whether `target` is below `<root>/workspaces` (not that folder itself): the only place Shellie deletes a folder. */
export function isInsideWorkspaces(root: string, target: string): boolean {
  const workspaces = path.join(root, WORKSPACES);
  return (
    isInside(workspaces, target) &&
    !samePath(path.resolve(workspaces), path.resolve(target))
  );
}
