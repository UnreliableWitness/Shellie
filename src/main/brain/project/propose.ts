/**
 * The Project view: the brain's project and repository pages as they are, and Shellie's proposal for what they lack,
 * worked out by code each time it is asked for (the computer's facts minus the brain's pages). Nothing is stored.
 */
import fs from 'node:fs/promises';
import { projectReady, type Brain } from '../../../shared/brain';
import {
  isPageNameOf,
  isShelliePagePath,
  PROJECT_PAGE,
  REPOSITORY_PAGE_PREFIX,
  readProjectPage,
  readRepositoryPage,
  repositoryDisplayName,
  repositoryPageName,
  type FormProblem,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import type {
  ProjectView,
  ProjectViewRepository,
  RepositoryHere,
} from '../../../shared/projectView';
import {
  checkAddress,
  cleanAddress,
  remoteIdentity,
} from '../../../shared/remoteIdentity';
import type { Connection, Repo } from '../../../shared/types';
import { organizationOf } from '../../services/azureRepos';
import { GitError, type GitClient } from '../../services/GitClient';
import { splitFrontmatter } from '../pages';
import { absPath } from '../paths';

export type { ProjectView } from '../../../shared/projectView';

/** A repository of the brain's connection on this computer. */
export type LocalRepo = Pick<
  Repo,
  'id' | 'name' | 'path' | 'baseBranch' | 'discovered'
>;

export type ProposeDeps = {
  /** The brain's folder. */
  dir: string;
  brain: Pick<Brain, 'project' | 'templatesVersion'>;
  /** The brain's connection; null when it is not on this computer. */
  connection:
    | (Pick<Connection, 'organizationUrl' | 'provider'> & {
        github?: {
          owner: string;
          board: { number: number; title?: string } | null;
        };
      })
    | null;
  /** The repositories of the brain's connection on this computer. */
  repos: LocalRepo[];
  /** The ids of the brain's bot pages. */
  bots: string[];
  /**
   * The `origin` remote of a folder, null when it has none; a rejection when it cannot be read. `signal` aborts when
   * the read took too long: the git it started is to be killed then.
   */
  remoteUrl: (path: string, signal: AbortSignal) => Promise<string | null>;
  /** How long one remote read may take (a dead network drive never answers); default 10 s. */
  timeoutMs?: number;
};

/** The pages Shellie owns as they are in the folder: the project page's text and each repository page's. */
export type ShelliePages = {
  project: string | null;
  repositories: Map<string, string>;
};

/** Shellie's pages in the brain folder (`wiki/shellie-project.md`, `wiki/shellie-repo-*.md`), read as they are now. */
export async function readShelliePages(dir: string): Promise<ShelliePages> {
  const names = await fs.readdir(absPath(dir, 'wiki')).catch(() => []);
  const repositories = new Map<string, string>();
  let project: string | null = null;
  for (const name of names.sort()) {
    const rel = `wiki/${name}`;
    if (!isShelliePagePath(rel)) continue;
    const text = await fs.readFile(absPath(dir, rel), 'utf8').catch(() => null);
    if (text === null) continue;
    if (rel === PROJECT_PAGE) project = text;
    else repositories.set(rel, text);
  }
  return { project, repositories };
}

/** A page's front matter field as text, or '' when it has none. */
const fieldOf = (text: string, key: string): string => {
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
  for (const [rel, text] of pages)
    out.set(rel, remoteIdentity(fieldOf(text, 'address')) ?? '');
  return out;
}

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

/**
 * `ProposeDeps.remoteUrl` on GitClient: `origin`'s URL, null when the folder has no `origin`. Any other failure (a
 * folder that is gone, a broken repository) rejects, and so does a read the view gave up on (its git is killed).
 */
export function gitRemoteUrl(
  git: Pick<GitClient, 'run'>,
): ProposeDeps['remoteUrl'] {
  return (folder, signal) =>
    git
      .run(folder, ['remote', 'get-url', 'origin'], {
        timeoutMs: 15_000,
        signal,
      })
      .then(
        (out) => out.trim() || null,
        (e: unknown) => {
          if (e instanceof GitError && /no such remote/i.test(e.stderr))
            return null;
          throw e;
        },
      );
}

/** How many remotes are read at once: each is a git process, and Windows starts them one at a time. */
export const REMOTE_READS_AT_ONCE = 8;

const TIMED_OUT = Symbol('timed out');

/** The read, or TIMED_OUT when it takes longer than `ms` (and `abort` is called, so the read can stop). */
function withTimeout<T>(
  read: Promise<T>,
  ms: number,
  abort: () => void,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      abort();
      resolve(TIMED_OUT);
    }, ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** `f` over `items`, at most `n` at once, results in the order of `items`. */
export async function mapLimited<T, R>(
  items: readonly T[],
  n: number,
  f: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export type RemoteRead =
  | { ok: true; address: string; identity: string }
  | { ok: false; reason: string };

/**
 * A folder's remote as a page may hold it: credentials dropped, refused with a reason when it cannot be one. Gives
 * up after `timeoutMs` (default 10 s); the fetch queue reads remotes through it too.
 */
export async function readRemote(
  d: Pick<ProposeDeps, 'remoteUrl' | 'timeoutMs'>,
  folder: string,
): Promise<RemoteRead> {
  const stop = new AbortController();
  let url: string | null | typeof TIMED_OUT;
  try {
    url = await withTimeout(
      d.remoteUrl(folder, stop.signal),
      d.timeoutMs ?? 10_000,
      () => stop.abort(),
    );
  } catch {
    return { ok: false, reason: 'Its remote could not be read.' };
  }
  if (url === TIMED_OUT)
    return { ok: false, reason: 'Its remote could not be read in time.' };
  if (url === null)
    return { ok: false, reason: 'This folder has no git address.' };
  const clean = cleanAddress(url);
  const identity = clean === null ? null : remoteIdentity(clean);
  if (clean === null || identity === null)
    return {
      ok: false,
      reason: 'Its remote is a folder or an address Shellie cannot read.',
    };
  const check = checkAddress(clean);
  if (!check.ok)
    return { ok: false, reason: `Its remote's address ${check.problem}.` };
  return { ok: true, address: check.clean, identity };
}

/** The board's title when the page names the board this computer's connection is bound to; else null. */
const boardTitleOf = (
  d: ProposeDeps,
  f: ProjectFacts | null,
): string | null => {
  const b = d.connection?.github?.board;
  return f?.tracker.kind === 'github' &&
    b?.title &&
    f.tracker.board === b.number &&
    f.tracker.owner.toLowerCase() === d.connection?.github?.owner.toLowerCase()
    ? b.title
    : null;
};

/** The tracker's sign-in, by name: what a computer needs to reach the project's work items. */
const trackerSignIn = (t: ProjectFacts['tracker']): string =>
  t.kind === 'github' ? `GitHub ${t.owner}` : `Azure DevOps ${t.organization}`;

/** The project's facts from the brain's connection, or why there are none. */
function proposedProject(
  d: ProposeDeps,
):
  | { facts: ProjectFacts; problems: [] }
  | { facts: null; problems: FormProblem[] } {
  const c = d.connection;
  const none = (message: string) => ({
    facts: null,
    problems: [{ field: 'tracker', message }],
  });
  if (!c) return none("The project's connection is not on this computer.");
  let tracker: ProjectFacts['tracker'];
  if (c.provider === 'github') {
    const owner = c.github?.owner;
    if (!owner) return none("The project's connection has no GitHub owner.");
    tracker = { kind: 'github', owner, board: c.github?.board?.number ?? null };
  } else {
    const organization = organizationOf(c.organizationUrl);
    if (!organization)
      return none("The project's connection has no Azure DevOps organization.");
    tracker = { kind: 'azure-devops', organization, project: d.brain.project };
  }
  return {
    facts: {
      name: d.brain.project,
      tracker,
      signIns: [trackerSignIn(tracker)],
      bots: [...d.bots].sort(),
    },
    problems: [],
  };
}

const emptyRelations = {
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
} satisfies Partial<RepositoryFacts>;

/** The name a page goes by when no clone of it is here: its title, else its file name without the prefix. */
const pageName = (rel: string, text: string): string =>
  fieldOf(text, 'title').trim() ||
  rel.slice(REPOSITORY_PAGE_PREFIX.length, -'.md'.length);

/**
 * What the Project view shows: the project page (or the proposal from the brain's connection), each repository page,
 * and a proposal for each repository of the connection on this computer whose remote has no page yet (`role` `work`
 * when the person added it, none when Shellie discovered it). Remotes are read at most eight at once, each given
 * at most `timeoutMs`. A repository that cannot be proposed is listed in `notProposed` with the reason.
 */
export async function projectView(d: ProposeDeps): Promise<ProjectView> {
  return (await projectViewWithFolders(d)).view;
}

/**
 * The view and, by identity, the folder of each repository on this computer (an added clone before a discovered one):
 * what a pass that reads the repositories is given.
 */
export async function projectViewWithFolders(
  d: ProposeDeps,
): Promise<{ view: ProjectView; folders: Map<string, string> }> {
  const [pages, remotes] = await Promise.all([
    readShelliePages(d.dir),
    mapLimited(d.repos, REMOTE_READS_AT_ONCE, async (r) => ({
      repo: r,
      remote: await readRemote(d, r.path),
    })),
  ]);

  // What this computer has of each identity: added when any clone of it was added by the person.
  const here = new Map<
    string,
    { name: string; here: RepositoryHere; folder: string; repoId: string }
  >();
  const notProposed: ProjectView['notProposed'] = [];
  for (const { repo, remote } of remotes) {
    if (!remote.ok) {
      notProposed.push({ folder: repo.path, reason: remote.reason });
      continue;
    }
    const was = here.get(remote.identity);
    if (!was || (was.here === 'discovered' && !repo.discovered))
      here.set(remote.identity, {
        name: repo.name,
        here: repo.discovered ? 'discovered' : 'added',
        folder: repo.path,
        repoId: repo.id,
      });
  }

  const project = (() => {
    if (pages.project === null)
      return { state: 'proposed' as const, ...proposedProject(d) };
    const read = readProjectPage(pages.project);
    return read.ok
      ? { state: 'there' as const, facts: read.facts, problems: [] }
      : { state: 'broken' as const, facts: null, problems: read.problems };
  })();

  const taken = pageIdentities(pages.repositories);
  // A page whose address cannot be read, at a name a clone here gets: that clone's page, broken, never proposed again.
  const claimed = claimBrokenPages(here.keys(), taken);
  const repositories: ProjectViewRepository[] = [];
  for (const [rel, text] of pages.repositories) {
    const read = readRepositoryPage(text);
    const local = here.get(taken.get(rel) || claimed.get(rel) || '');
    const id = taken.get(rel);
    // Two pages for one repository: both say so from the start, before any save.
    const twice = !!id && pagesOf(id, taken).length > 1;
    repositories.push({
      // A page Shellie cannot read is named for what it is, never by its file name.
      name: read.ok
        ? (local?.name ?? pageName(rel, text))
        : `${UNREADABLE}${id ? ` (${repositoryDisplayName(id)})` : ''}`,
      path: rel,
      state: read.ok ? 'there' : 'broken',
      facts: read.ok ? read.facts : null,
      summary: fieldOf(text, 'summary'),
      here: local?.here ?? 'not-here',
      ...(local && { repoId: local.repoId }),
      problems: [
        ...(twice ? [{ field: 'address', message: TWO_PAGES }] : []),
        ...(read.ok ? [] : read.problems),
      ],
    });
  }

  // One proposal per identity no page has, named in the order of identities so one computer always names them alike.
  const paged = new Set([...taken.values(), ...claimed.values()]);
  const proposed = new Map<string, { repo: LocalRepo; address: string }>();
  for (const { repo, remote } of remotes) {
    if (!remote.ok || paged.has(remote.identity)) continue;
    const was = proposed.get(remote.identity);
    if (!was || (was.repo.discovered && !repo.discovered))
      proposed.set(remote.identity, { repo, address: remote.address });
  }
  for (const identity of [...proposed.keys()].sort()) {
    const { repo, address } = proposed.get(identity)!;
    const rel = repositoryPageName(identity, taken);
    taken.set(rel, identity);
    repositories.push({
      name: repo.name,
      path: rel,
      state: 'proposed',
      facts: {
        address,
        role: repo.discovered ? null : 'work',
        defaultBranch: repo.baseBranch,
        needs: [],
        ...emptyRelations,
      },
      summary: '',
      here: repo.discovered ? 'discovered' : 'added',
      repoId: repo.id,
      problems: [],
    });
  }

  repositories.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  notProposed.sort((a, b) =>
    a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0,
  );
  return {
    view: {
      ready: projectReady(d.brain),
      project: {
        ...project,
        path: PROJECT_PAGE,
        boardTitle: boardTitleOf(d, project.facts),
      },
      repositories,
      notProposed,
    },
    folders: new Map([...here].map(([id, h]) => [id, h.folder])),
  };
}
