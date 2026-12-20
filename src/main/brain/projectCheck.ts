/**
 * Health's check of the project page and the repository pages: their form, one project page per brain, repository
 * relations that name repository pages, the tracker against the brain's connection, and one page per repository.
 * Pure: the caller reads the few pages it needs. On screen the words are "project page" and "repository page".
 */

import {
  FIELD_WORDS,
  isShelliePagePath,
  PROJECT_PAGE,
  PROJECT_TYPE,
  readProjectPage,
  readRepositoryPage,
  RELATIONS,
  REPOSITORY_PAGE_PREFIX,
  REPOSITORY_TYPE,
  repositoryDisplayName,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { Connection } from '../../shared/types';
import { organizationOf } from '../services/azureRepos';
import type { OntologyCheck, OntologyIssue } from './ontology/validate';
import type { WikiPage } from './pages';

export type ProjectCheckFacts = {
  /** The brain's connection; null when it has none (a removed connection). */
  connection: Pick<
    Connection,
    'provider' | 'organizationUrl' | 'project' | 'github'
  > | null;
};

/** A page the check reads: its parsed front matter and its text as on disk. */
export type ProjectCheckPage = Pick<WikiPage, 'path' | 'type' | 'data'> & {
  text: string;
};

const isShellieType = (type: string | null): boolean =>
  type === PROJECT_TYPE || type === REPOSITORY_TYPE;

/** Whether the check looks at a page: one at Shellie's names, or one saying it is Shellie's kind. Cheap: no I/O. */
export const isProjectCheckCandidate = (
  p: Pick<WikiPage, 'path' | 'type'>,
): boolean => isShelliePagePath(p.path) || isShellieType(p.type);

type Tracker = ProjectFacts['tracker'];

/** Names compared as the trackers do: case does not count, accents do. */
const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** A tracker in words: `contoso/Shop on Azure DevOps`, `board 3 of acme on GitHub`. */
function trackerWords(t: Tracker): string {
  if (t.kind === 'azure-devops')
    return `${organizationOf(t.organization) ?? t.organization}/${t.project} on Azure DevOps`;
  return t.board === null
    ? `${t.owner} on GitHub`
    : `board ${t.board} of ${t.owner} on GitHub`;
}

/** The connection as the page would say it; null for a GitHub connection without its owner (nothing to compare). */
function connectionTracker(
  c: NonNullable<ProjectCheckFacts['connection']>,
): { tracker: Tracker; words: string } | null {
  if (c.provider === 'github') {
    if (!c.github) return null;
    const tracker: Tracker = {
      kind: 'github',
      owner: c.github.owner,
      board: c.github.board?.number ?? null,
    };
    return { tracker, words: trackerWords(tracker) };
  }
  const org = organizationOf(c.organizationUrl);
  const tracker: Tracker = {
    kind: 'azure-devops',
    organization: org ?? '',
    project: c.project,
  };
  return {
    tracker,
    words: org
      ? trackerWords(tracker)
      : `${c.project} at ${c.organizationUrl} on Azure DevOps`,
  };
}

/** Whether the page's tracker says something else than the connection. A page without a board says less, not else. */
function differs(page: Tracker, brain: Tracker): boolean {
  if (page.kind !== brain.kind) return true;
  if (page.kind === 'github' && brain.kind === 'github')
    return (
      !sameName(page.owner, brain.owner) ||
      (page.board !== null && page.board !== brain.board)
    );
  if (page.kind === 'github' || brain.kind === 'github') return true;
  // A page may give its organization as its address (https://dev.azure.com/contoso): the name in it counts.
  const pageOrganization =
    organizationOf(page.organization) ?? page.organization;
  return (
    // An organization the connection's address does not name cannot be compared.
    (brain.organization !== '' &&
      !sameName(pageOrganization, brain.organization)) ||
    !sameName(page.project, brain.project)
  );
}

/**
 * Whether a connection is the tracker a project page names, by the same comparison as the check: the organization
 * as a name (an address on the page counts as its name) and the project, or the owner and the board number. Stricter
 * than the check, since a connection to use must be the page's own: a page without a board is a connection without
 * one, and a connection whose organization cannot be read is no one's.
 */
export function isTrackerOf(
  page: Tracker,
  c: NonNullable<ProjectCheckFacts['connection']>,
): boolean {
  const conn = connectionTracker(c);
  if (!conn) return false;
  const t = conn.tracker;
  if (t.kind === 'azure-devops' && t.organization === '') return false;
  if (page.kind === 'github' && t.kind === 'github' && page.board !== t.board)
    return false;
  return !differs(page, t);
}

/** A relation's values that name a repository page; any other value is a form problem the reader names. */
const repositoryPaths = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter(
        (x): x is string =>
          typeof x === 'string' && x !== PROJECT_PAGE && isShelliePagePath(x),
      )
    : [];

/** How a sentence names the page at a path: its title, else its file name without Shellie's prefix and `.md`. */
function pageNameOf(
  path: string,
  data?: Record<string, unknown> | null,
): string {
  const title = data?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  const p = slashes(path);
  if (p.startsWith(REPOSITORY_PAGE_PREFIX))
    return p.slice(REPOSITORY_PAGE_PREFIX.length).replace(/\.md$/i, '');
  return p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, '');
}

/** A brain-relative path with forward slashes, as Shellie's page names are written. */
const slashes = (path: string) => path.replaceAll('\\', '/');

/** Which of Shellie's kinds a page at a path must be: null for a path that is not one of Shellie's names. */
const kindAt = (path: string) =>
  !isShelliePagePath(path)
    ? null
    : slashes(path) === PROJECT_PAGE
      ? PROJECT_TYPE
      : REPOSITORY_TYPE;

/**
 * Whether the project check reads a page's form: it is at one of Shellie's names and says it is that kind, or has no
 * front matter Shellie can read (the reader says why).
 */
const formChecked = (p: ProjectCheckPage): boolean => {
  const kind = kindAt(p.path);
  return kind !== null && (p.data === null || p.type === kind);
};

const label = (type: string) =>
  type === PROJECT_TYPE ? 'the project page' : 'a repository page';

/**
 * What does not fit in the brain's project and repository pages, as ontology issues on the page they are about.
 * Nothing for a brain without these pages; never a finding that a brain has no project page.
 */
export function projectCheck(
  pages: ProjectCheckPage[],
  facts: ProjectCheckFacts,
): OntologyIssue[] {
  const issues: OntologyIssue[] = [];
  const add = (page: string, detail: string) =>
    issues.push({ page, record: null, detail });
  const own = pages
    .filter(isProjectCheckCandidate)
    .map((p) => ({ ...p, path: slashes(p.path) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byPath = new Map(own.map((p) => [p.path, p]));
  const projectAtItsName = byPath.get(PROJECT_PAGE)?.type === PROJECT_TYPE;

  let project: ProjectFacts | null = null;
  const repositories: { path: string; facts: RepositoryFacts }[] = [];

  for (const p of own) {
    const expected = kindAt(p.path);
    if (expected === null) {
      // Shellie's kind at another name: Shellie does not read it.
      if (p.type === PROJECT_TYPE)
        add(
          p.path,
          projectAtItsName
            ? 'This is a second project page. A brain has one project page; keep one of them.'
            : "This page says it is the project page, but it does not have the project page's name, so Shellie does not read it.",
        );
      else
        add(
          p.path,
          "This page says it is a repository page, but it does not have a repository page's name, so Shellie does not read it.",
        );
      continue;
    }
    // A page with front matter that names no type, or another one, is not Shellie's. Without readable front matter
    // the reader says what is wrong with it.
    if (!formChecked(p)) {
      add(
        p.path,
        isShellieType(p.type)
          ? `This page has the name of ${label(expected)} but says it is ${label(p.type as string)}.`
          : `This page has the name of ${label(expected)} but does not say it is one, so Shellie does not read it.`,
      );
      continue;
    }
    if (expected === PROJECT_TYPE) {
      const read = readProjectPage(p.text);
      if (read.ok) project = read.facts;
      else for (const problem of read.problems) add(p.path, problem.message);
    } else {
      const read = readRepositoryPage(p.text);
      if (read.ok) repositories.push({ path: p.path, facts: read.facts });
      else for (const problem of read.problems) add(p.path, problem.message);
      // Also when the form has other problems: these issues stand in for the generic ones on these relations.
      for (const relation of RELATIONS)
        for (const target of repositoryPaths(p.data?.[relation])) {
          const to = byPath.get(target);
          const words = `"${FIELD_WORDS[relation]}"`;
          if (!to)
            add(
              p.path,
              `${words} names the repository ${pageNameOf(target)}, which has no page in this brain.`,
            );
          else if (to.type !== REPOSITORY_TYPE)
            add(
              p.path,
              `${words} names the page "${pageNameOf(target, to.data)}", which is not a repository page.`,
            );
        }
    }
  }

  if (project && facts.connection) {
    const brain = connectionTracker(facts.connection);
    if (brain && differs(project.tracker, brain.tracker))
      add(
        PROJECT_PAGE,
        `This page says the project is ${trackerWords(project.tracker)}, but this brain belongs to ${brain.words}.`,
      );
  }

  const seen = new Map<string, string>();
  for (const { path, facts: r } of repositories) {
    const identity = remoteIdentity(r.address) ?? r.address;
    const first = seen.get(identity);
    if (first)
      add(
        path,
        `This page is for the repository ${repositoryDisplayName(identity)}, and so is the page "${pageNameOf(first, byPath.get(first)?.data)}". Keep one of them.`,
      );
    else seen.set(identity, path);
  }
  return issues;
}

/** The fields and relations the project check owns on the pages it reads: the generic issues about them give way. */
const OWN_KEYS: ReadonlySet<string> = new Set(['role', ...RELATIONS]);

/**
 * The ontology's check with the project check's issues added. On the pages the project check reads, the generic
 * issues about Shellie's own fields and relations give way to the project check's, so one fault is one finding; any
 * other page keeps them. The same check back when the brain has none of these pages.
 */
export function withProjectCheck(
  check: OntologyCheck,
  pages: ProjectCheckPage[],
  facts: ProjectCheckFacts,
): OntologyCheck {
  if (!pages.some(isProjectCheckCandidate)) return check;
  const read = new Set(pages.filter(formChecked).map((p) => slashes(p.path)));
  return {
    ...check,
    issues: [
      ...check.issues.filter(
        (i) =>
          !(
            read.has(slashes(i.page)) &&
            i.about !== undefined &&
            OWN_KEYS.has(i.about)
          ),
      ),
      ...projectCheck(pages, facts),
    ],
  };
}
