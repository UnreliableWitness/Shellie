/**
 * The Project view: the brain's project and repository pages as they are, and Shellie's proposal for what they lack,
 * worked out by code each time it is asked for (the computer's facts minus the brain's pages). Nothing is stored.
 */
import { projectReady, type Brain } from '../../../shared/brain';
import {
  PROJECT_PAGE,
  repositoryPageStem,
  readProjectPage,
  readRepositoryPage,
  repositoryDisplayName,
  repositoryPageName,
  trackerSignIn,
  type FormProblem,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../../shared/projectPages';
import type {
  ProjectView,
  ProjectViewBot,
  ProjectViewRepository,
  RepositoryHere,
} from '../../../shared/projectView';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { Connection, Repo } from '../../../shared/types';
import { remotesOf, type RemoteReader } from '../../projects/remotes';
import { organizationOf } from '../../services/azureRepos';
import {
  claimBrokenPages,
  fieldOf,
  pageIdentities,
  pagesOf,
  readShelliePages,
  TWO_PAGES,
  UNREADABLE,
} from './pages';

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
          repository?: string;
        };
      })
    | null;
  /** The repositories of the brain's connection on this computer. */
  repos: LocalRepo[];
  /** The brain's bot pages, or their read under way: the view reads them alongside its pages and remotes. */
  bots: ProjectViewBot[] | Promise<ProjectViewBot[]>;
} & RemoteReader;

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

/** The project's facts from the brain's connection, or why there are none. */
function proposedProject(
  d: ProposeDeps,
  bots: string[],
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
    tracker = {
      kind: 'github',
      owner,
      board: c.github?.board?.number ?? null,
      ...(c.github?.repository && { repository: c.github.repository }),
    };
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
      bots: [...bots].sort(),
    },
    problems: [],
  };
}

const emptyRelations = {
  callsRepository: [],
  dependsOnRepository: [],
  usesRepositoryAsReference: [],
  showsHowToUseRepository: [],
  settings: null,
} satisfies Partial<RepositoryFacts>;

/** The name a page goes by when no clone of it is here: its title, else its file name without the prefix. */
const pageName = (rel: string, text: string): string =>
  fieldOf(text, 'title').trim() || repositoryPageStem(rel);

/**
 * What the Project view shows: the project page (or the proposal from the brain's connection), each repository page,
 * and a proposal for each repository of the connection on this computer whose remote has no page yet (`role` `work`
 * when the person added it, none when Shellie discovered it). Remotes are read at most eight at once, each given
 * at most `timeoutMs`. A repository that cannot be proposed is listed in `notProposed` with the reason. Also, by
 * identity, the folder of each repository on this computer (an added clone before a discovered one): what a pass that
 * reads the repositories is given.
 */
export async function projectViewWithFolders(
  d: ProposeDeps,
): Promise<{ view: ProjectView; folders: Map<string, string> }> {
  // The bot pages (when the caller is still reading them), the pages and the remotes, all at once.
  const [pages, remotes, bots] = await Promise.all([
    readShelliePages(d.dir),
    remotesOf(d.repos, d, 'read'),
    d.bots,
  ]);

  // What this computer has of each identity: added when any clone of it was added by the person.
  const here = new Map<
    string,
    { repo: LocalRepo; here: RepositoryHere; address: string }
  >();
  const notProposed: ProjectView['notProposed'] = [];
  for (const { repo, remote } of remotes) {
    // Every folder is read (`'read'`): a remote is never null here.
    if (!remote?.ok) {
      if (remote)
        notProposed.push({ folder: repo.path, reason: remote.reason });
      continue;
    }
    const was = here.get(remote.identity);
    if (!was || (was.here === 'discovered' && !repo.discovered))
      here.set(remote.identity, {
        repo,
        here: repo.discovered ? 'discovered' : 'added',
        address: remote.address,
      });
  }

  const project = (() => {
    if (pages.project === null)
      return {
        state: 'proposed' as const,
        ...proposedProject(
          d,
          bots.map((b) => b.id),
        ),
      };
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
    const id = taken.get(rel);
    const local = here.get(id || claimed.get(rel) || '');
    // Two pages for one repository: both say so from the start, before any save.
    const twice = !!id && pagesOf(id, taken).length > 1;
    repositories.push({
      // A page Shellie cannot read is named for what it is, never by its file name.
      name: read.ok
        ? (local?.repo.name ?? pageName(rel, text))
        : `${UNREADABLE}${id ? ` (${repositoryDisplayName(id)})` : ''}`,
      path: rel,
      state: read.ok ? 'there' : 'broken',
      facts: read.ok ? read.facts : null,
      identity: read.ok ? remoteIdentity(read.facts.address) : null,
      summary: fieldOf(text, 'summary'),
      here: local?.here ?? 'not-here',
      ...(local && { repoId: local.repo.id }),
      problems: [
        ...(twice ? [{ field: 'address', message: TWO_PAGES }] : []),
        ...(read.ok ? [] : read.problems),
      ],
    });
  }

  // One proposal per identity no page has, named in the order of identities so one computer always names them alike.
  const paged = new Set([...taken.values(), ...claimed.values()]);
  const proposed = [...here.keys()].filter((id) => !paged.has(id)).sort();
  for (const identity of proposed) {
    const { repo, address } = here.get(identity)!;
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
      identity,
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
      bots: [...bots].sort((a, b) => a.name.localeCompare(b.name)),
      notProposed,
    },
    folders: new Map([...here].map(([id, h]) => [id, h.repo.path])),
  };
}
