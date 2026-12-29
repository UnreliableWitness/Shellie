/**
 * Shellie's own pages in a brain: the project page and the repository pages. A leaf module (no imports) so
 * brain.ts, projectPages.ts and main can all use one definition.
 */

/**
 * Where Shellie's pages live: file names no brain uses, so path rules can protect them without touching a brain's own
 * pages. Which kind a page is still comes from its `type:`.
 */
export const PROJECT_PAGE = 'wiki/shellie-project.md';
export const REPOSITORY_PAGE_PREFIX = 'wiki/shellie-repo-';
/** A repository page's path: the prefix, a lower-case stem, `.md`. */
export const REPOSITORY_PAGE_PATH =
  /^wiki\/shellie-repo-[a-z0-9][a-z0-9-]*\.md$/;

/** Whether a brain-relative path (`/` or `\\`) is Shellie's project page or one of its repository pages. */
export function isShelliePagePath(path: string): boolean {
  const p = path.replaceAll('\\', '/');
  return p === PROJECT_PAGE || REPOSITORY_PAGE_PATH.test(p);
}

/** The `type:` of the pages: named so a brain's own kinds (a `project`, a `repository`) never clash. */
export const PROJECT_TYPE = 'shellieProject';
export const REPOSITORY_TYPE = 'shellieRepository';

/** A page per service that runs, and per system the services use: Shellie writes them from Application Insights. */
export const SERVICE_PAGE_PREFIX = 'wiki/shellie-service-';
export const SYSTEM_PAGE_PREFIX = 'wiki/shellie-system-';
const RUNNING_PAGE_PATH =
  /^wiki\/shellie-(?:service|system)-[a-z0-9][a-z0-9-]*\.md$/;
export const SERVICE_TYPE = 'shellieService';
export const SYSTEM_TYPE = 'shellieSystem';

/** Whether a brain-relative path (`/` or `\\`) is a service's or a system's page. */
export const isRunningPagePath = (path: string): boolean =>
  RUNNING_PAGE_PATH.test(path.replaceAll('\\', '/'));

/** Whether a path is that of any page only Shellie writes, or a person through it. */
export const isShellieOwnPath = (path: string): boolean =>
  isShelliePagePath(path) || isRunningPagePath(path);

/**
 * Shellie's own page kinds, by the `type:` in a page's front matter (never by its file name). A person changes the
 * project and its repositories, through Shellie; Shellie alone writes the services and systems. Agents are denied all of
 * them and refused after a run.
 */
export const SHELLIE_PAGE_TYPES = [
  PROJECT_TYPE,
  REPOSITORY_TYPE,
  SERVICE_TYPE,
  SYSTEM_TYPE,
] as const;
export type ShelliePageType = (typeof SHELLIE_PAGE_TYPES)[number];
export const isShelliePageType = (t: unknown): t is ShelliePageType =>
  (SHELLIE_PAGE_TYPES as readonly unknown[]).includes(t);

/** Whether a page is one of Shellie's: at one of Shellie's names, or saying it is Shellie's kind. Cheap: no I/O. */
export const isShelliePage = (p: {
  path: string;
  type: string | null;
}): boolean => isShellieOwnPath(p.path) || isShelliePageType(p.type);

/** How a sentence names each kind. */
export const SHELLIE_KIND_WORDS: Record<ShelliePageType, string> = {
  shellieProject: 'the project page',
  shellieRepository: 'a repository page',
  shellieService: 'the page of a service',
  shellieSystem: 'the page of a system',
};

/** The front-matter keys that relate a repository page to other repository pages. */
export const RELATIONS = [
  'callsRepository',
  'dependsOnRepository',
  'usesRepositoryAsReference',
  'showsHowToUseRepository',
] as const;
