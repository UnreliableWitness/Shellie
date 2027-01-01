/**
 * Join (the shared-brains spec, "Join"): a colleague opens a `shellie://join?…` link, or the card of a brain in their
 * customer project, and Shellie clones the shared brain and records it on their own connection.
 */
import { readConfluenceFile, sharedWiki } from './confluenceFile';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BrainSchema,
  projectReady,
  type Brain,
  type BrainSharing,
} from '../../../shared/brain';
import {
  joinLink,
  PROJECT_CHANGED,
  parseJoinLink,
  parseRepoJoin,
  parseRepoUrl,
  repoFullName,
  repoHomeOf,
  repoJoinLink,
  type DiscoveredBrain,
  type JoinPreview,
  type JoinProject,
  type JoinProjectChoice,
  type JoinProjectRepository,
  type Origin,
  type RepoAddress,
} from '../../../shared/brainShare';
import { errorMessage } from '../../../shared/errors';
import { isGitAuthFailure } from '../../../shared/gitAuth';
import type { FetchItem } from '../../../shared/projectFetch';
import {
  addressName,
  readProjectPage,
  readRepositoryPage,
  repositoryPageStem,
  type FormProblem,
} from '../../../shared/projectPages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { SignInForProject } from '../../../shared/projectConnection';
import { azureOnly } from '../../../shared/trackers';
import type { Connection } from '../../../shared/types';
import { AdoClient, AdoError } from '../../services/AdoClient';
import {
  organizationOf,
  parseAzureReposRemote,
} from '../../services/azureRepos';
import { repositoriesIn, worksOn } from '../../trackers/github/brainPages';
import {
  brainRepos,
  repoText,
  type GitHubOwner,
} from '../../trackers/github/brainRepo';
import type { GitHubClient } from '../../trackers/github/GitHubClient';
import { TrackerError, TrackerRateLimited } from '../../trackers/TrackerError';
import { GitError, type GitClient } from '../../services/GitClient';
import { azureHeaderScope, extraHeaderEnv } from '../../services/gitAuth';
import { pathExists, renameWithRetry } from '../../fsRetry';
import {
  connectionForProject,
  nameIsFree,
  type ConnectionForProjectDeps,
} from '../../projects/connectionFromProject';
import {
  fetchableAddress,
  NOT_FETCHABLE,
} from '../../projects/fetchRepository';
import type { LeftOutStore } from '../project/leftOutStore';
import { pageIdentities, readShelliePages } from '../project/pages';
import { remotesOf, type RemoteUrl } from '../../projects/remotes';
import type { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import { isBrainFolder } from '../scaffold';
import type { BrainHomeStore } from './BrainHomeStore';
import { parseOrigin, readShared } from './files';
import {
  cantReach,
  findSignIn,
  NO_PROMPT,
  openWithToken,
  shellieSignInApplies,
  type FoundSignIn,
  type RepoSignInDeps,
} from './repoSignIn';
import { commitJoin } from './keeper';
import { sameName } from '../../../shared/text';
import { githubOwner, matchProject, sameOrg } from './projectMatch';
import { joinGithubInfo, type GithubAccess } from './githubSignIn';
import type { WaitingClones } from './joinWaiting';
import type { JoinGithub } from '../../../shared/githubApp';

const ORIGIN_PATH = '/brain/origin.json';
/** A clone no one watches gives up after this long (a credential prompt may be waiting). */
const CLONE_TIMEOUT_MS = 10 * 60_000;

type JoinConnection = Pick<
  Connection,
  'id' | 'organizationUrl' | 'project' | 'user' | 'github'
> & { provider?: Connection['provider'] };

type JoinAdo = Pick<AdoClient, 'itemText' | 'repositoryById' | 'repositories'>;

export type JoinDeps = {
  brains: BrainStore;
  git: GitClient;
  home: Pick<BrainHomeStore, 'get' | 'save' | 'token'>;
  connections: {
    list(): JoinConnection[];
    token(id: string): Promise<string>;
  };
  userData: string;
  installId: () => Promise<string>;
  /** The Azure DevOps client of an organization; tests pass a fake. */
  ado?: (organizationUrl: string, token: () => Promise<string>) => JoinAdo;
  /** A GitHub connection's client and owner, to find its team's brains and ask what it may do; absent: neither. */
  githubProject?: (connectionId: string) => {
    client: Pick<GitHubClient, 'rest' | 'restAll'>;
    scope: GitHubOwner;
  };
  /** The identities a GitHub project works on (`repositoriesOf`); absent: the one it was made from. */
  repositoriesOf?: (c: JoinConnection) => Promise<string[]>;
  /** The GitHub CLI's accounts and the typed tokens, for a repo home; absent: only git as it is on the machine. */
  signIn?: RepoSignInDeps;
  /** Shellie's own GitHub sign-in, for what a preview says of a github.com repo; absent: not offered. */
  github?: GithubAccess;
  /** Reads a pasted repo address; tests pass one that takes a local folder as the server. */
  parseRepo?: (url: string) => RepoAddress | null;
  /** Reading the brain's project page at the join; absent: the join goes as before (the project connected first). */
  project?: JoinProjectDeps;
  now?: () => Date;
};

/** What the join needs to set up the project its brain's project page describes. */
export type JoinProjectDeps = {
  /** The waiting place of the brain's clone between the preview and the join. */
  waiting: Pick<WaitingClones, 'get' | 'take'>;
  /** What `connectionForProject` needs: the connect screens' check and save. */
  connection: ConnectionForProjectDeps;
  /**
   * A later step of the join failed: removes the connection the join made unless something uses it by now (a
   * repository, task, brain, bot setting or fetch); true when it was removed.
   */
  forget: (connectionId: string) => Promise<boolean>;
  /** Names a project made from a repository as its brain does; absent: it keeps its name. */
  rename?: (connectionId: string, project: string) => Promise<void>;
  /** The registered repositories: one whose remote is a page's repository is here already. */
  repos: () => { path: string }[];
  /** A folder's `origin` remote (`gitRemoteUrl`). */
  remoteUrl: RemoteUrl;
  /** Hands the repositories to the fetch queue (`FetchQueue.fetch`). */
  fetch: (connectionId: string, items: FetchItem[]) => Promise<void>;
  leftOut: Pick<LeftOutStore, 'add'>;
};

/** A brain found; `maybe`: only its owner fits, so whether it is offered depends on what else is here at the time. */
type Found = {
  brain: DiscoveredBrain;
  maybe?: { origin: Origin; remoteUrl: string };
};

/** What `discoverCustomerBrains` found per connection this app session (a failed look is not kept). */
export type DiscoverCache = Map<
  string,
  {
    looking: Promise<Found[]>;
    /** The answer and when it came; null while looking. */
    answer: { at: number; found: Found[] } | null;
  }
>;

/** A look that found nothing is good for this long: a colleague may have shared the brain since. */
const NONE_FOUND_MS = 5 * 60_000;

const realAdo: NonNullable<JoinDeps['ado']> = (org, token) =>
  new AdoClient(org, token);

/**
 * The person's connection for the project a brain in git is of (`matchProject`), or null. One that only may be it is
 * taken when no other may.
 */
const connectionFor = (
  d: { connections: Pick<JoinDeps['connections'], 'list'> },
  origin: Origin,
): JoinConnection | null => {
  const list = d.connections.list();
  const same = list.find((c) => matchProject(origin, c) === 'same');
  if (same) return same;
  const maybe = list.filter((c) => matchProject(origin, c) === 'maybe');
  return maybe.length === 1 ? maybe[0] : null;
};

/**
 * The person's connection a Teams folder's marker is of, or null: the project made from its repository, else the one of
 * that organization and project name (the marker has no board).
 */
export const connectionNamed = (
  d: { connections: Pick<JoinDeps['connections'], 'list'> },
  origin: Pick<Origin, 'organizationUrl' | 'project' | 'repository'>,
) => {
  const inOrg = d.connections
    .list()
    .filter((c) => sameOrg(c.organizationUrl, origin.organizationUrl));
  const { repository } = origin;
  const made =
    repository &&
    inOrg.find(
      (c) => c.github?.repository && sameName(c.github.repository, repository),
    );
  if (made) return made;
  return (
    inOrg.find(
      (c) =>
        sameName(c.project, origin.project) &&
        // One made from another repository only has the same name.
        !(repository && c.github?.repository),
    ) ?? null
  );
};

/** A live brain of that connection and project: merging two brains is not offered, so it blocks the join. */
export const haveBrain = (
  d: { brains: Pick<BrainStore, 'list'> },
  connectionId: string,
  project: string,
) =>
  d.brains
    .list()
    .some(
      (b) =>
        !b.archived &&
        b.connectionId === connectionId &&
        sameName(b.project, project),
    );

/**
 * Whether a brain in git may not be joined on `c`, as `haveBrain`. A GitHub connection is one project whatever its
 * board was called when a brain was recorded, so there any live brain counts.
 */
const taken = (d: JoinDeps, c: JoinConnection, project: string): boolean =>
  azureOnly(c)
    ? haveBrain(d, c.id, project)
    : d.brains.list().some((b) => !b.archived && b.connectionId === c.id);

const HAVE_BRAIN = 'You already have a brain for this project';

/** The live brain of a project made from a repository on this computer, when it is another than the one of `i`. */
function otherBrain(
  d: JoinDeps,
  c: JoinConnection | null,
  i: Pick<Opened, 'origin' | 'repo'>,
): Brain | null {
  if (!c?.github?.repository) return null;
  const live = d.brains
    .list()
    .filter((b) => !b.archived && b.connectionId === c.id);
  const mine = live.some(
    (b) =>
      (b.projectId && b.projectId === i.origin.projectId) ||
      b.sharing?.remoteUrl === i.repo.remoteUrl,
  );
  return mine ? null : (live[0] ?? null);
}

/** Refuses a project that has a live brain, unless it is the person's own (`replaces`) and only theirs. */
function assertRoom(
  d: JoinDeps,
  i: Opened,
  c: JoinConnection,
  project: string,
  replaces: string | undefined,
): void {
  if (!taken(d, c, project)) return;
  const other = otherBrain(d, c, i);
  if (!other || other.id !== replaces) throw new Error(HAVE_BRAIN);
  if (other.sharing)
    throw new Error(
      'This project already has a brain that is shared with others.',
    );
}

/** The token for the link's organization: one typed at the link, a connection there, or the brain home. */
function tokenFor(
  d: JoinDeps,
  link: { organizationUrl: string; project: string },
  pat: string | undefined,
): (() => Promise<string>) | null {
  const inOrg = d.connections
    .list()
    .filter((c) => sameOrg(c.organizationUrl, link.organizationUrl));
  const home = d.home.get();
  // One brain home per person for now: a brain in another organization nothing reaches could never sync.
  if (
    !inOrg.length &&
    home &&
    !sameOrg(home.organizationUrl, link.organizationUrl)
  )
    throw new Error(
      `This brain is in ${link.organizationUrl}. Your brain home is ${home.organizationUrl}; Shellie has one brain home for now.`,
    );
  const typed = pat?.trim();
  if (typed) return async () => typed;
  const c =
    inOrg.find((x) => sameName(x.project, link.project)) ?? inOrg[0] ?? null;
  if (c) return () => d.connections.token(c.id);
  if (home) return () => d.home.token();
  return null;
}

/** The person has no connection for the brain's customer project: they add the project first. */
export class NoConnectionError extends Error {
  constructor(project: string) {
    super(`Add the ${project} project in Shellie first`);
    this.name = 'NoConnectionError';
  }
}

/** A token Azure DevOps refused at the join's first sign-in: what the join needs of one, not only the tracker's part. */
const JOIN_TOKEN_REFUSED =
  'Azure DevOps refused this token. The join needs a token with Code (Read), to fetch the brain, and Work Items (Read), for the project.';

const denied = (origin: Origin, path: string, status?: number) =>
  new AdoError(
    'unauthorized',
    path,
    `You don't have access to this brain; ask ${origin.keeper.name}`,
    status,
  );

type Inspected =
  | {
      needsToken: true;
      link: { organizationUrl: string };
      own?: true;
      tried?: string[];
      github?: JoinGithub;
    }
  | {
      needsToken: false;
      link: { organizationUrl: string; project: string; repositoryId: string };
      token: () => Promise<string>;
      origin: Origin;
      repo: Awaited<ReturnType<JoinAdo['repositoryById']>>;
      connection: JoinConnection | null;
      alreadyHave: boolean;
      /** A repo of the keeper's own (GitHub, …), joined by its address, and the sign-in that opens it. */
      own?: OwnRepo;
      github?: JoinGithub;
    };

/** A repo joined by its address; `connectionId`: the GitHub connection of its owner whose token opened it. */
type OwnRepo = FoundSignIn & {
  needsToken?: false;
  address: RepoAddress;
  connectionId?: string;
};

/**
 * `brain/origin.json` of a repo on any git host, read through a shallow clone without files in a scratch folder
 * (git has no call for one file); null when the repo holds none. Git signs in as it does on this machine.
 */
async function originTextOf(
  git: GitClient,
  repo: RepoAddress,
  signIn: Record<string, string>,
): Promise<string | null> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-join-'));
  const env = { ...NO_PROMPT, ...signIn };
  try {
    const at = path.join(tmp, 'peek');
    try {
      await git.run(
        tmp,
        [
          'clone',
          '--quiet',
          '--depth',
          '1',
          '--no-checkout',
          '--filter=blob:none',
          '--',
          repo.remoteUrl,
          at,
        ],
        { env, timeoutMs: CLONE_TIMEOUT_MS },
      );
    } catch (e) {
      throw new Error(cantReach(repo, e));
    }
    return await git
      .run(at, ['show', 'HEAD:brain/origin.json'], {
        env,
        timeoutMs: CLONE_TIMEOUT_MS,
      })
      .catch(() => null);
  } finally {
    await fs
      .rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      .catch(() => undefined);
  }
}

/** A project's account that opens the repo and may not add to it; `who` as a sentence can begin with it. */
type ReadOnly = { readOnly: true; who: string };

/** Whether GitHub says the connection's account may only read the repo. A check that could not run says no. */
async function mayOnlyRead(
  d: JoinDeps,
  repo: RepoAddress,
  c: JoinConnection,
): Promise<boolean> {
  try {
    const r = await d
      .githubProject?.(c.id)
      .client.rest<{ permissions?: { push?: boolean } } | undefined>(
        'GET',
        `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      );
    return r?.permissions?.push === false;
  } catch {
    return false;
  }
}

/** Opens the repo with a connection's own token; null when there is none, or it does not open it. */
async function openAs(
  d: JoinDeps,
  repo: RepoAddress,
  c: JoinConnection,
): Promise<OwnRepo | ReadOnly | null> {
  // The token is for its owner's repos on github.com, over https, and goes nowhere else.
  if (
    azureOnly(c) ||
    !shellieSignInApplies(repo) ||
    githubOwner(c.organizationUrl) !== repo.owner.toLowerCase()
  )
    return null;
  const token = await d.connections.token(c.id).catch(() => '');
  const opened = token
    ? await openWithToken(d.git, os.tmpdir(), repo, token)
    : null;
  if (!opened) return null;
  // git opens for a reader too, whose syncs could never send anything.
  if (await mayOnlyRead(d, repo, c))
    return {
      readOnly: true,
      who: c.user ?? `The ${c.project} project's account`,
    };
  return { ...opened, signIn: null, address: repo, connectionId: c.id };
}

/** Opens the repo as the first GitHub project of its owner that may add to it; else one that may only read, or null. */
async function openAsProject(
  d: JoinDeps,
  repo: RepoAddress,
): Promise<OwnRepo | ReadOnly | null> {
  let reader: ReadOnly | null = null;
  for (const c of d.connections.list()) {
    const opened = await openAs(d, repo, c);
    if (opened && !('readOnly' in opened)) return opened;
    reader ??= opened;
  }
  return reader;
}

/**
 * Where a brain joined by its address lives, for its record on `c`: with the project (`customer`) when it is of that
 * GitHub project and the connection's token opens it, which is what its syncs sign in with; else a repo of the
 * keeper's own, with the sign-in found for it.
 */
async function ownHome(
  d: JoinDeps,
  own: OwnRepo,
  origin: Origin,
  c: JoinConnection,
  o: { same: boolean },
): Promise<Pick<BrainSharing, 'home' | 'signIn'>> {
  if (!own.connectionId) return { home: 'repo', signIn: own.signIn };
  let reader = false;
  if (o.same || matchProject(origin, c) !== 'no') {
    if (c.id === own.connectionId) return { home: 'customer' };
    const opened = await openAs(d, own.address, c);
    if (opened && !('readOnly' in opened)) return { home: 'customer' };
    reader = opened !== null;
  }
  // Another project of the owner opened it: that sign-in is not this brain's.
  const found = await findSignIn(
    d.signIn,
    d.git,
    os.tmpdir(),
    own.address,
    undefined,
    { write: reader },
  );
  if (found.needsToken)
    throw new Error(
      `The ${c.project} project's sign-in ${reader ? 'can only read' : "can't open"} ${repoFullName(own.address)}. Give it write access on GitHub, then join again.`,
    );
  return { home: 'repo', signIn: found.signIn };
}

/**
 * `asProject` false: the sign-ins of the person's GitHub projects are not tried; `reader`: the one that was, and may
 * only read.
 */
async function inspectOwnRepo(
  d: JoinDeps,
  repo: RepoAddress,
  pat: string | undefined,
  asProject = !pat?.trim(),
  reader: ReadOnly | null = null,
): Promise<Inspected> {
  if (parseAzureReposRemote(repo.remoteUrl))
    throw new Error(
      'A brain in Azure DevOps is joined by its join link: ask the keeper to copy it',
    );
  const home = repoHomeOf(repo);
  const opened = asProject ? await openAsProject(d, repo) : reader;
  const project = opened && !('readOnly' in opened) ? opened : null;
  const readOnly = opened && 'readOnly' in opened ? opened : null;
  const found =
    project ??
    (await findSignIn(d.signIn, d.git, os.tmpdir(), repo, pat, {
      write: readOnly !== null,
    }));
  // What GitHub itself says of the account signed in through Shellie: git's "not found" does not tell.
  let github =
    d.github && shellieSignInApplies(repo)
      ? await joinGithubInfo(d.github, repo, found)
      : null;
  // Shellie's own sign-in may have a way on (an invitation, single sign-on); else the project's account is what is short.
  const said = github?.problem?.kind;
  if (
    found.needsToken &&
    readOnly &&
    (!said || said === 'noAccess' || said === 'failed')
  )
    github = {
      repo: repoFullName(repo),
      user: readOnly.who,
      problem: { kind: 'readOnly' },
      ...(github && !github.user ? { canSignIn: true as const } : {}),
    };
  if (found.needsToken || github?.problem)
    return {
      needsToken: true,
      link: home,
      own: true,
      tried: found.needsToken ? found.tried : [],
      ...(github ? { github } : {}),
    };
  const text = found.heads.trim()
    ? await originTextOf(d.git, repo, found.env)
    : null;
  if (text === null) throw new Error('This repo holds no shared brain');
  const origin = parseOrigin(text);
  if (!origin) throw new Error("This brain's origin.json could not be read");
  // A brain of another project than the owner's is no part of theirs: its syncs need a sign-in of its own.
  if (project && !sameOrg(origin.organizationUrl, home.organizationUrl))
    return inspectOwnRepo(d, repo, pat, false);
  const connection = connectionFor(d, origin);
  const alreadyHave =
    connection !== null && taken(d, connection, origin.project);
  let own: OwnRepo = { ...found, address: repo };
  if (
    project &&
    connection &&
    connection.id !== project.connectionId &&
    !alreadyHave
  ) {
    // Another project of the owner opened it: the brain's own must too, or another sign-in is looked for now.
    const theirs = await openAs(d, repo, connection);
    if (!theirs || 'readOnly' in theirs)
      return inspectOwnRepo(d, repo, pat, false, theirs);
    own = theirs;
  }
  return {
    needsToken: false,
    link: { ...home, repositoryId: '' },
    token: async () => '',
    origin,
    repo: {
      id: '',
      name: repo.name,
      remoteUrl: repo.remoteUrl,
      project: home.project,
      defaultBranch: null,
    },
    connection,
    alreadyHave,
    own,
    ...(github ? { github } : {}),
  };
}

async function inspect(
  d: JoinDeps,
  url: string,
  pat: string | undefined,
): Promise<Inspected> {
  const link = parseJoinLink(url);
  if (!link) {
    const own = parseRepoJoin(url, d.parseRepo);
    if (own) return inspectOwnRepo(d, own, pat);
    throw new Error(
      'This is not a Shellie join link or the address of a git repo',
    );
  }
  const token = tokenFor(d, link, pat);
  if (!token) return { needsToken: true, link };
  const ado = (d.ado ?? realAdo)(link.organizationUrl, token);
  // A refused token here: the keeper is not known yet, so the sentence names what the join needs of a token.
  const text = await ado
    .itemText(link.project, link.repositoryId, ORIGIN_PATH)
    .catch((e: unknown) => {
      if (e instanceof AdoError && e.kind === 'unauthorized')
        throw new AdoError(
          'unauthorized',
          e.path,
          JOIN_TOKEN_REFUSED,
          e.status,
        );
      throw e;
    });
  if (text === null) throw new Error('This repo holds no shared brain');
  const origin = parseOrigin(text);
  if (!origin) throw new Error("This brain's origin.json could not be read");
  let repo: Awaited<ReturnType<JoinAdo['repositoryById']>>;
  try {
    repo = await ado.repositoryById(link.repositoryId);
  } catch (e) {
    if (e instanceof AdoError && e.kind === 'unauthorized')
      throw denied(origin, e.path, e.status);
    throw e;
  }
  const connection = connectionFor(d, origin);
  return {
    needsToken: false,
    link,
    token,
    origin,
    repo,
    connection,
    alreadyHave: connection ? taken(d, connection, origin.project) : false,
  };
}

/**
 * What a join link leads to: the brain's name and customer project (from its origin.json), the person's connection
 * for that project (null: they add the project first), and whether they already have a brain for it. `needsToken`:
 * no connection or brain home reaches the link's organization (`organizationUrl` is then the link's), so the
 * person types a PAT and asks again with it. A refusal names the keeper once origin.json was read.
 *
 * With `d.project`, once the brain opens, it is cloned to the waiting place and its project page read (`projectPage`):
 * the tracker connection with the sign-in given so far (`signInForTracker`, else the link's token when it is for the
 * page's Azure DevOps organization), made by nothing here, and the repositories.
 */
export async function previewJoin(
  d: JoinDeps,
  link: string,
  o: {
    pat?: string;
    signInForTracker?: SignInForProject;
    /** The clone this join screen's last preview made (`JoinPreview.joinKey`): used again when it is of this link. */
    joinKey?: string;
    /** The project picked when several have a repository of the brain. */
    connectionId?: string;
  } = {},
): Promise<JoinPreview> {
  const i = await inspect(d, link, o.pat);
  if (i.needsToken)
    return {
      name: '',
      organizationUrl: i.link.organizationUrl,
      project: '',
      connectionId: null,
      needsToken: true,
      alreadyHave: false,
      ...(i.own ? { own: true, tried: i.tried ?? [] } : {}),
      ...(i.github ? { github: i.github } : {}),
    };
  const preview: JoinPreview = {
    name: i.origin.name,
    organizationUrl: i.origin.organizationUrl,
    project: i.origin.project,
    connectionId: i.connection?.id ?? null,
    needsToken: false,
    alreadyHave: i.alreadyHave,
    ...(i.own ? { own: true } : {}),
    ...(i.github ? { github: i.github } : {}),
  };
  // A brain of the person's own may give its place: the page tells of it.
  if (!d.project || (i.alreadyHave && !otherBrain(d, i.connection, i)))
    return preview;
  const w = await waitingClone(d, d.project, link, i, o.joinKey);
  const projectPage = await previewProject(
    d,
    d.project,
    w.dir,
    i,
    o.signInForTracker,
    o.connectionId,
  );
  const c = projectPage?.connection;
  const there =
    c?.state === 'there'
      ? d.connections.list().find((x) => x.id === c.connectionId)
      : undefined;
  if (!there) return { ...preview, joinKey: w.key, projectPage };
  // The brain goes on the page's connection, under that connection's project (see `joinBrain`).
  return {
    ...preview,
    joinKey: w.key,
    projectPage,
    connectionId: there.id,
    alreadyHave: taken(d, there, there.project),
  };
}

type Opened = Extract<Inspected, { needsToken: false }>;

/** What a waiting clone is of: the link as given and the brain's address. */
const cloneOf = (link: string, remoteUrl: string) =>
  `${link.trim()}\n${remoteUrl}`;

/** The brain's clone at the waiting place: the one `key` names when it is of this link, else a new one. */
function waitingClone(
  d: JoinDeps,
  p: JoinProjectDeps,
  link: string,
  i: Opened,
  key: string | undefined,
): Promise<{ key: string; dir: string }> {
  return p.waiting.get(key, cloneOf(link, i.repo.remoteUrl), (dir) =>
    clone(
      d.git,
      path.dirname(dir),
      dir,
      i.repo.remoteUrl,
      i.token,
      i.origin,
      i.own?.env,
    ),
  );
}

/** The brain's copy went away between the preview and the join (or while it was read). */
const COPY_GONE =
  "Shellie's copy of the brain for this join is gone. Look again.";

/**
 * The brain's clone for the join, owned by the join from here on (it moves or removes it): the preview's, taken out
 * of the waiting place, else a new one.
 */
async function joinClone(
  d: JoinDeps,
  p: JoinProjectDeps,
  link: string,
  i: Opened,
  key: string | undefined,
): Promise<string> {
  const of = cloneOf(link, i.repo.remoteUrl);
  const taken = await p.waiting.take(key, of);
  if (taken) {
    // The brain may have changed since the preview: the join acts on it as it is now, and `seen` tells.
    await refreshClone(d.git, taken, i);
    return taken;
  }
  const made = await waitingClone(d, p, link, i, undefined);
  const dir = await p.waiting.take(made.key, of);
  if (!dir) throw new Error(COPY_GONE);
  return dir;
}

/** How long the join waits for the waiting clone's fetch before it goes on with what was shown. */
const REFRESH_TIMEOUT_MS = 30_000;

/**
 * git's environment for a brain's repo: an Azure DevOps token in a header (never on the command line), else no
 * prompt and, for a repo of the keeper's own, the sign-in found for it (`own`).
 */
async function signInEnv(
  remoteUrl: string,
  token: () => Promise<string>,
  own: Record<string, string> | undefined,
): Promise<Record<string, string>> {
  const scope = own ? null : azureHeaderScope(remoteUrl);
  return scope
    ? extraHeaderEnv(scope, await token())
    : { ...NO_PROMPT, ...own };
}

/**
 * Brings the preview's clone up to the brain as it is now, with the same sign-in as its clone and a short limit. A
 * fetch that fails (the network, a slow server) changes nothing: the join goes on with what was shown.
 */
async function refreshClone(
  git: GitClient,
  dir: string,
  i: Opened,
): Promise<void> {
  try {
    const env = await signInEnv(i.repo.remoteUrl, i.token, i.own?.env);
    await git.run(dir, ['fetch', '--quiet', 'origin'], {
      env,
      timeoutMs: REFRESH_TIMEOUT_MS,
    });
    await git.run(dir, ['reset', '--quiet', '--hard', '@{upstream}']);
  } catch (e) {
    console.warn(
      `[brain] the waiting clone was not brought up to date; the join uses what was shown (${errorMessage(e)})`,
    );
  }
}

const SAME_ADDRESS = 'Another repository page has the same address.';

/** The project as its pages in a brain's folder say; null for skills older than version 20 or no project page. */
type ProjectPages = Omit<JoinProject, 'connection' | 'ownBrain' | 'alsoHere'>;

/** The project's name as its page says it: the Azure DevOps project, or the project's own name for GitHub. */
const pageProjectName = (f: NonNullable<JoinProject['facts']>) =>
  f.tracker.kind === 'azure-devops' ? f.tracker.project : f.name;

/**
 * The project pages in the brain's clone `dir`. A folder that is gone or is no brain is an error, never an older
 * brain. `seen` binds what the join acts on to what was shown: a hash of the tracker and the repositories (not the
 * brain's commit, which moves with every member).
 */
async function projectPagesIn(
  dir: string,
  origin: Origin,
): Promise<ProjectPages | null> {
  if (!(await pathExists(dir))) throw new Error(COPY_GONE);
  if (!(await isBrainFolder(dir))) throw new Error('This repo is not a brain');
  const shared = await readShared(dir);
  if (!projectReady({ templatesVersion: shared?.templatesVersion ?? 0 }))
    return null;
  const pages = await readShelliePages(dir);
  if (pages.project === null) return null;
  const ids = pageIdentities(pages.repositories);
  const seen = new Set<string>();
  const repositories = [...pages.repositories].map(
    ([rel, text]): JoinProjectRepository => {
      const r = readRepositoryPage(text);
      const identity = ids.get(rel) ?? '';
      const problems: FormProblem[] = r.ok ? [] : [...r.problems];
      if (r.ok && !fetchableAddress(r.facts.address))
        problems.push({ field: 'address', message: NOT_FETCHABLE });
      if (identity && seen.has(identity))
        problems.push({ field: 'address', message: SAME_ADDRESS });
      if (identity) seen.add(identity);
      return {
        identity,
        name: (r.ok && addressName(r.facts.address)) || repositoryPageStem(rel),
        role: r.ok ? r.facts.role : null,
        address: r.ok ? r.facts.address : '',
        defaultBranch: r.ok ? r.facts.defaultBranch : '',
        here: false,
        problems,
      };
    },
  );
  const read = readProjectPage(pages.project);
  const facts = read.ok ? read.facts : null;
  const named = facts ? pageProjectName(facts) : null;
  const hash = createHash('sha256')
    .update(
      JSON.stringify({
        tracker: facts?.tracker ?? null,
        name: facts?.name ?? null,
        repositories: repositories.map((r) => [
          r.identity,
          r.address,
          r.defaultBranch,
          r.role,
          r.problems.length,
        ]),
      }),
    )
    .digest('hex')
    .slice(0, 32);
  return {
    facts,
    problems: read.ok ? [] : read.problems,
    repositories,
    bots: facts?.bots.length ?? 0,
    differs:
      named !== null && !sameName(named, origin.project)
        ? `This brain was made for ${origin.project}. Its project page says ${named}.`
        : null,
    seen: hash,
  };
}

/** The identities of the registered repositories whose folders are on this computer. */
async function hereIdentities(p: JoinProjectDeps): Promise<Set<string>> {
  const read = await remotesOf(p.repos(), { remoteUrl: p.remoteUrl });
  return new Set(read.flatMap(({ remote: x }) => (x?.ok ? [x.identity] : [])));
}

/**
 * The sign-in for the page's tracker: the one the person gave, else the link's own token when the page's tracker is
 * the link's Azure DevOps organization (one sign-in for both); else none (a stored one of that organization or owner
 * is still found by `connectionForProject`).
 */
async function trackerSignIn(
  i: Opened,
  facts: NonNullable<JoinProject['facts']>,
  given: SignInForProject | undefined,
): Promise<SignInForProject> {
  if (given) return given;
  const t = facts.tracker;
  if (i.own || t.kind !== 'azure-devops') return null;
  const page = (organizationOf(t.organization) ?? t.organization).toLowerCase();
  if (organizationOf(i.link.organizationUrl) !== page) return null;
  const pat = await i.token().catch(() => '');
  return pat.trim() ? { pat } : null;
}

async function previewProject(
  d: JoinDeps,
  p: JoinProjectDeps,
  dir: string,
  i: Opened,
  given: SignInForProject | undefined,
  chosen: string | undefined,
): Promise<JoinProject | null> {
  const read = await projectPagesIn(dir, i.origin);
  if (!read) return null;
  const facts = read.facts;
  const found = facts ? await havingOf(d, i, read) : NONE;
  const [answer, here] = await Promise.all([
    facts
      ? trackerSignIn(i, facts, given).then((signIn) =>
          connectionForProject(p.connection, facts, signIn, {
            dry: true,
            having: found.having,
          }),
        )
      : null,
    hereIdentities(p),
  ]);
  const connection: JoinProject['connection'] =
    answer?.state === 'several' &&
    answer.connections.some((c) => c.id === chosen)
      ? { state: 'there', connectionId: chosen! }
      : answer;
  const on =
    connection?.state === 'there'
      ? (d.connections.list().find((c) => c.id === connection.connectionId) ??
        null)
      : null;
  const other = otherBrain(d, on, i);
  return {
    ...read,
    connection,
    ownBrain: other && {
      id: other.id,
      name: other.name,
      project: other.project,
      shared: !!other.sharing,
    },
    // With several to choose from, each of them is a choice.
    alsoHere:
      connection?.state === 'several'
        ? []
        : found.sharing.filter((c) => c.id !== on?.id).map((c) => c.project),
    repositories: read.repositories.map((r) => ({
      ...r,
      here: r.identity !== '' && here.has(r.identity),
    })),
  };
}

type Having = {
  /** The connections the join may land on. */
  having: string[];
  /** Every project made from a repository, of the same owner, with a repository the brain works on. */
  sharing: JoinConnection[];
};
const NONE: Having = { having: [], sharing: [] };

/**
 * The projects on this computer that have a repository the brain works on. A brain of a board or of a whole owner is
 * not joined on one of them: that project has no such board.
 */
async function havingOf(
  d: JoinDeps,
  i: Opened,
  read: ProjectPages,
): Promise<Having> {
  const t = read.facts?.tracker;
  if (t?.kind !== 'github') return NONE;
  const works = new Set(
    read.repositories.flatMap((r) =>
      r.role === 'work' && r.identity ? [r.identity] : [],
    ),
  );
  if (t.repository) {
    const began = remoteIdentity(
      `https://github.com/${t.owner}/${t.repository}`,
    );
    if (began && !read.repositories.some((r) => r.identity === began))
      works.add(began);
  }
  const mine = d.connections
    .list()
    .filter((c) => c.github?.repository && sameName(c.github.owner, t.owner));
  const worked = await Promise.all(
    mine.map(async (c) => {
      const made = remoteIdentity(
        `https://github.com/${c.github!.owner}/${c.github!.repository}`,
      );
      return (await d.repositoriesOf?.(c)) ?? (made ? [made] : []);
    }),
  );
  // One that holds this very brain is it, whatever its own pages say by now.
  const sharing = mine.filter(
    (c, n) =>
      worked[n].some((id) => works.has(id)) ||
      d.brains
        .list()
        .some(
          (b) =>
            !b.archived &&
            b.connectionId === c.id &&
            !!b.projectId &&
            b.projectId === i.origin.projectId,
        ),
  );
  return { having: t.repository ? sharing.map((c) => c.id) : [], sharing };
}

/** The page's problems in one sentence each, for a join that stops on them. */
const pageProblems = (problems: FormProblem[]) =>
  `The project page does not fit its form. ${problems.map((x) => x.message).join(' ')}`;

/**
 * The connection the join records the brain on: the one picked among several (`chosen`, checked against the page),
 * else the page's tracker found or made with the sign-in. Throws with a sentence when there is none; nothing is made
 * then.
 */
async function projectConnection(
  p: JoinProjectDeps,
  facts: NonNullable<JoinProject['facts']>,
  signIn: SignInForProject,
  chosen: string | undefined,
  having: string[],
): Promise<{ id: string; made: boolean }> {
  if (chosen) {
    const r = await connectionForProject(p.connection, facts, null, {
      dry: true,
      having,
    });
    const ours =
      (r.state === 'there' && r.connectionId === chosen) ||
      (r.state === 'several' && r.connections.some((c) => c.id === chosen));
    if (!ours)
      throw new Error("That connection is not the project page's tracker.");
    return { id: chosen, made: false };
  }
  const r = await connectionForProject(p.connection, facts, signIn, {
    having,
  });
  switch (r.state) {
    case 'there':
      return { id: r.connectionId, made: false };
    case 'made':
      return { id: r.connectionId, made: true };
    case 'several':
      throw new Error(
        'Several projects on this computer are this project. Choose the one to join it on.',
      );
    case 'needs-sign-in':
      throw new Error(`Sign in for ${r.where} to connect the project.`);
    case 'refused':
      throw new Error(r.message);
    default:
      throw new Error('The project was not connected.');
  }
}

/**
 * After the brain is in: the ticked repositories the pages can fetch go to the fetch queue, the unticked ones are
 * left out on this computer. Neither undoes the join when it fails: the Project view fetches or leaves out again.
 */
async function setUpProject(
  p: JoinProjectDeps,
  brainId: string,
  connectionId: string,
  read: ProjectPages,
  choice: JoinProjectChoice | undefined,
): Promise<void> {
  const wanted = new Set(choice?.fetch ?? []);
  const items: FetchItem[] = read.repositories
    .filter((r) => r.identity && !r.problems.length && wanted.has(r.identity))
    .map((r) => ({
      identity: r.identity,
      address: r.address,
      defaultBranch: r.defaultBranch,
    }));
  const named = new Set(read.repositories.map((r) => r.identity));
  const out = (choice?.leaveOut ?? []).filter(
    (id) => id && named.has(id) && !wanted.has(id),
  );
  if (items.length)
    await p
      .fetch(connectionId, items)
      .catch((e: unknown) =>
        console.warn(
          "[brain] the joined project's repositories were not handed to the fetch",
          errorMessage(e),
        ),
      );
  await p.leftOut
    .add(brainId, out)
    .catch((e: unknown) =>
      console.warn(
        '[brain] the repositories left out at the join were not kept',
        errorMessage(e),
      ),
    );
}

/** Joins at most once at a time per connection and project. */
const joining = new Set<string>();

/** Runs a join of that connection and project, by git or a Teams folder, unless one is under way. */
export async function joinOnce<T>(
  connectionId: string,
  project: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `${connectionId}\n${project.toLowerCase()}`;
  if (joining.has(key)) throw new Error('This brain is being joined already');
  joining.add(key);
  try {
    return await fn();
  } finally {
    joining.delete(key);
  }
}

/**
 * Joins the brain: clones it into `<userData>/brains/<new id>`, adds the person to members.json and commits
 * `Brain: joined` (BrainSync pushes it once the record exists), then records the brain on the person's connection
 * with the shared facts and default options. A typed `pat` becomes the brain home when there is none. Any failure
 * removes the clone and records nothing.
 *
 * With `d.project` and a brain whose project page Shellie reads (skills version 20 or newer): the page's tracker
 * connection is found or made first (`o.project`: the sign-in, or the connection picked), and nothing else happens
 * when it cannot be; the brain is then recorded on it, the clone waiting since the preview moved in instead of a new
 * one; then the ticked repositories go to the fetch queue and the unticked ones are left out. A connection the join
 * made is removed again when the brain cannot be recorded.
 */
export async function joinBrain(
  d: JoinDeps,
  link: string,
  o: { pat?: string; project?: JoinProjectChoice } = {},
): Promise<Brain> {
  // The preview asked GitHub's API about the account a moment ago; joining only needs git to open the repo.
  const i = await inspect({ ...d, github: undefined }, link, o.pat);
  if (i.needsToken && i.github?.problem?.kind === 'readOnly')
    throw new Error(
      `Your GitHub account can read ${i.github.repo} but not add to it. Ask the brain's owner for write access, then join again.`,
    );
  if (i.needsToken)
    throw new Error(
      `Enter a personal access token for ${i.link.organizationUrl}`,
    );
  const { origin } = i;
  const p = d.project;
  let read: ProjectPages | null = null;
  let staged: string | null = null;
  let made: string | null = null;
  let brain: Brain;
  try {
    let connection: JoinConnection | null = i.connection;
    // The slow work first: the brain's copy is there before any connection is made.
    staged = p ? await joinClone(d, p, link, i, o.project?.joinKey) : null;
    read = p && staged ? await projectPagesIn(staged, origin) : null;
    if (p && read) {
      if (!o.project || o.project.seen !== read.seen)
        throw new Error(PROJECT_CHANGED);
      if (!read.facts) throw new Error(pageProblems(read.problems));
      const c = await projectConnection(
        p,
        read.facts,
        await trackerSignIn(i, read.facts, o.project.signInForTracker),
        o.project.connectionId,
        (await havingOf(d, i, read)).having,
      );
      if (c.made) made = c.id;
      connection = d.connections.list().find((x) => x.id === c.id) ?? null;
    }
    if (!connection) throw new NoConnectionError(origin.project);
    // A brain with a project page goes under its connection's project: the one a task of that connection looks for. So
    // does a GitHub project's, whose board may have another name by now.
    const name = read?.facts && p?.rename ? read.facts.name.trim() : '';
    // The project takes the team's name, unless another of that owner has it here.
    const rename =
      !!name &&
      !!connection.github?.repository &&
      connection.project !== name &&
      nameIsFree(
        d.connections.list(),
        connection.github.owner,
        name,
        connection.id,
      );
    const project = rename
      ? name
      : read || !azureOnly(connection)
        ? connection.project
        : origin.project;
    assertRoom(d, i, connection, project, o.project?.replaces);
    brain = await joinAs(d, i, connection, {
      pat: o.pat,
      project,
      staged,
      own:
        i.own &&
        (await ownHome(d, i.own, origin, connection, {
          // It has a repository of the brain, whatever it was made from.
          same: read !== null && !!connection.github?.repository,
        })),
      replaces: o.project?.replaces,
      rename: rename ? p?.rename : undefined,
    });
  } catch (e) {
    // Nothing half made stays: the brain's copy, and the connection this join made unless something uses it now.
    if (staged)
      await fs
        .rm(staged, { recursive: true, force: true, maxRetries: 5 })
        .catch(() => undefined);
    if (made && p && !(await p.forget(made).catch(() => false)))
      throw new Error(
        `${errorMessage(e)} The project is connected on this computer now; the brain was not joined.`,
        { cause: e },
      );
    throw e;
  }
  if (p && read)
    await setUpProject(p, brain.id, brain.connectionId, read, o.project);
  return brain;
}

/** Records the brain on `connection`: the clone, the member line and its commit, the record (see `joinBrain`). */
async function joinAs(
  d: JoinDeps,
  i: Opened,
  connection: JoinConnection,
  o: {
    pat: string | undefined;
    /** The project the brain is recorded under. */
    project: string;
    /** The brain's clone the join owns already: moved in, not made again. */
    staged: string | null;
    /** The home of a brain joined by its address (`ownHome`). */
    own: Pick<BrainSharing, 'home' | 'signIn'> | undefined;
    /** The person's own brain whose place it takes. */
    replaces: string | undefined;
    /** Gives the connection the name in `project`. */
    rename: JoinProjectDeps['rename'];
  },
): Promise<Brain> {
  const { origin, repo } = i;
  const { pat, project, staged, own, replaces, rename } = o;
  return joinOnce(connection.id, project, async () => {
    const now = (d.now ?? (() => new Date()))();
    const id = randomUUID();
    const parent = path.join(d.userData, 'brains');
    const dir = path.join(parent, id);
    try {
      await fs.mkdir(parent, { recursive: true });
      if (staged) await renameWithRetry(staged, dir);
      else
        await clone(
          d.git,
          parent,
          dir,
          repo.remoteUrl,
          i.token,
          origin,
          i.own?.env,
        );
      if (!(await isBrainFolder(dir)))
        throw new Error('This repo is not a brain');
      const shared = await readShared(dir);
      const installId = await d.installId();
      const person = connection.user ?? 'Shellie';
      const home: BrainSharing['home'] = own
        ? own.home
        : sameOrg(i.link.organizationUrl, origin.organizationUrl) &&
            sameName(i.link.project, origin.project)
          ? 'customer'
          : 'company';
      const brain = BrainSchema.parse({
        id,
        name: origin.name,
        connectionId: connection.id,
        project,
        projectId: origin.projectId,
        path: dir,
        ...sharedWiki(shared, await readConfluenceFile(dir)),
        templatesVersion: shared?.templatesVersion ?? 0,
        lastRefreshAt: shared?.lastRefreshAt ?? null,
        lastDigestAt: shared?.lastDigestAt ?? null,
        createdAt: now.toISOString(),
        sharing: {
          home,
          remoteUrl: repo.remoteUrl,
          repositoryId: repo.id,
          homeOrganizationUrl: i.link.organizationUrl,
          homeProject: repo.project,
          ...(own?.signIn !== undefined ? { signIn: own.signIn } : {}),
          joinedAt: now.toISOString(),
          lastPullAt: null,
          lastPushAt: null,
          status: 'pending',
          heldFile: null,
        },
      });
      await withBrainGit(dir, async () => {
        await commitJoin(d.git, dir, installId, person, now);
        assertRoom(d, i, connection, project, replaces);
        const typed = pat?.trim();
        if (own?.signIn?.kind === 'token' && typed)
          await d.signIn?.tokens.set(id, typed);
        // Recorded last, inside the git queue: BrainSync's push after it finds a shared brain.
        const undo = await d.brains.join(brain, {
          archives: replaces,
          renames: !!rename,
        });
        try {
          await rename?.(connection.id, project);
        } catch (e) {
          await undo();
          throw e;
        }
        // A typed token becomes the brain home, never a customer organization, and only once the join has worked.
        if (typed && home === 'company' && !d.home.get())
          try {
            await d.home.save({
              organizationUrl: i.link.organizationUrl,
              project: i.link.project,
              pat: typed,
            });
          } catch (e) {
            await undo();
            if (rename) await rename(connection.id, connection.project);
            throw e;
          }
      });
      return brain;
    } catch (e) {
      await d.signIn?.tokens.delete(id).catch(() => undefined);
      await fs
        .rm(dir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 100,
        })
        .catch((r: unknown) =>
          console.error('[brain] join cleanup failed', (r as Error).message),
        );
      throw e;
    }
  });
}

/** Clones `remoteUrl` into `dir`, signed in with `token` through git's environment (never its command line). */
async function clone(
  git: GitClient,
  cwd: string,
  dir: string,
  remoteUrl: string,
  token: () => Promise<string>,
  origin: Origin,
  /** A repo of the keeper's own: the sign-in found for it, instead of an Azure DevOps token. */
  own?: Record<string, string>,
): Promise<void> {
  const env = await signInEnv(remoteUrl, token, own);
  try {
    // The same line endings on every machine: git for Windows would check a brain out with CRLF otherwise.
    // A link someone committed could lead anywhere on this disk: git writes it as a small text file.
    const args = [
      'clone',
      '--quiet',
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.symlinks=false',
    ];
    await git.run(cwd, [...args, '--', remoteUrl, dir], {
      env,
      timeoutMs: CLONE_TIMEOUT_MS,
    });
  } catch (e) {
    if (e instanceof GitError && isGitAuthFailure(e.stderr))
      throw denied(origin, 'clone');
    throw e;
  }
}

type DiscoverDeps = Pick<
  JoinDeps,
  'brains' | 'connections' | 'ado' | 'githubProject' | 'repositoriesOf' | 'now'
>;

/** The repo an address names, however it is written: https or ssh, any casing, with or without `.git`. */
const repoKey = (remoteUrl: string): string => {
  const repo = parseRepoUrl(remoteUrl);
  return repo
    ? `${repo.host}/${repoFullName(repo)}`.toLowerCase()
    : remoteUrl.trim();
};

/**
 * Whether a brain that only may be of a connection's project is another's: it is certainly of another project here, or
 * it is on this computer already. A join would then say that there is a brain already.
 */
const isAnothers = (
  d: DiscoverDeps,
  { origin, remoteUrl }: NonNullable<Found['maybe']>,
): boolean =>
  d.connections.list().some((c) => matchProject(origin, c) === 'same') ||
  d.brains
    .list()
    .some(
      (b) =>
        !b.archived &&
        b.sharing &&
        repoKey(b.sharing.remoteUrl) === repoKey(remoteUrl),
    );

/**
 * The shared brains of a connection's project: its repos with a brain/origin.json naming that project, for GitHub
 * those of its owner marked as a brain's. Kept in `cache` for the app session, and what of it is offered is decided at
 * every ask. Asked when a page that offers a brain opens: then an answer of none is looked up again once it is some
 * minutes old. Asks at the same time share one look. `refresh` looks again whatever is kept.
 */
export async function discoverCustomerBrains(
  d: DiscoverDeps,
  connectionId: string,
  o: { cache: DiscoverCache; refresh?: boolean },
): Promise<DiscoveredBrain[]> {
  const now = () => (d.now?.() ?? new Date()).getTime();
  const offered = (found: Found[]) =>
    found
      .filter((f) => !f.maybe || !isAnothers(d, f.maybe))
      .map((f) => f.brain);
  const kept = o.refresh ? undefined : o.cache.get(connectionId);
  const old =
    !!kept?.answer &&
    now() - kept.answer.at >= NONE_FOUND_MS &&
    offered(kept.answer.found).length === 0 &&
    // A project with a brain of its own is offered none, so there is nothing to look for.
    !d.brains.list().some((b) => b.connectionId === connectionId);
  if (kept && !old) return offered(await kept.looking);
  let partial = false;
  const looking = discover(d, connectionId, () => {
    partial = true;
  });
  const look: NonNullable<ReturnType<DiscoverCache['get']>> = {
    looking,
    answer: null,
  };
  o.cache.set(connectionId, look);
  const drop = () => {
    if (o.cache.get(connectionId) === look) o.cache.delete(connectionId);
  };
  looking.then((found) => {
    look.answer = { at: now(), found };
    if (partial) drop();
  }, drop);
  return offered(await looking);
}

/** A failure that passes: the request limit, GitHub not answering or failing. No access and no such file do not. */
const passes = (e: unknown): boolean =>
  e instanceof TrackerRateLimited ||
  (e instanceof TrackerError &&
    (e.kind === 'unreachable' || (e.status ?? 0) >= 500));

/** In a GitHub project: the brains of the project itself first, then those that may be of it. */
async function discoverOnGithub(
  d: DiscoverDeps,
  c: JoinConnection,
  /** A repo could not be read for now: what is found may not be all. */
  unread: () => void,
): Promise<Found[]> {
  if (!d.githubProject) return [];
  const { client, scope } = d.githubProject(c.id);
  const same: Found[] = [];
  const maybe: Found[] = [];
  const read = await Promise.all(
    (await brainRepos(client, scope)).map(async (r) => ({
      ...r,
      // A repo that cannot be read, or holds no brain, is simply not one.
      text: await repoText(
        client,
        scope.owner,
        r.name,
        ORIGIN_PATH.slice(1),
      ).catch((e: unknown) => {
        if (passes(e)) unread();
        return null;
      }),
    })),
  );
  const began = c.github?.repository
    ? remoteIdentity(`https://github.com/${scope.owner}/${c.github.repository}`)
    : null;
  const repositories = began
    ? await (d.repositoriesOf?.(c) ?? Promise.resolve([began]))
    : undefined;
  const side = { ...c, repositories };
  for (const { text, name, remoteUrl } of read) {
    const origin = text === null ? null : parseOrigin(text);
    if (!origin) continue;
    let match = matchProject(origin, side);
    // A project of repositories is told by what the brain works on, so its pages are looked at.
    if (
      began &&
      match !== 'same' &&
      sameOrg(origin.organizationUrl, c.organizationUrl)
    ) {
      const works = await repositoriesIn(client, scope.owner, name).then(
        worksOn,
        (e: unknown) => {
          if (passes(e)) unread();
          return null;
        },
      );
      match = works?.length ? matchProject(origin, side, works) : 'no';
    }
    if (match === 'no') continue;
    const brain = {
      repositoryId: '',
      name: origin.name,
      joinLink: repoJoinLink(remoteUrl),
    };
    if (match === 'same') same.push({ brain });
    else maybe.push({ brain, maybe: { origin, remoteUrl } });
  }
  return [...same, ...maybe];
}

async function discover(
  d: DiscoverDeps,
  connectionId: string,
  unread: () => void,
): Promise<Found[]> {
  const c = d.connections.list().find((x) => x.id === connectionId);
  if (!c) throw new Error(`Unknown connection ${connectionId}`);
  if (!azureOnly(c)) return discoverOnGithub(d, c, unread);
  const ado = (d.ado ?? realAdo)(c.organizationUrl, () =>
    d.connections.token(c.id),
  );
  const repos = await ado.repositories(c.project);
  const found = await Promise.all(
    repos.map(async (r): Promise<Found | null> => {
      // A repo that cannot be read, or holds no brain, is simply not one.
      const text = await ado
        .itemText(c.project, r.id, ORIGIN_PATH)
        .catch(() => null);
      const origin = text === null ? null : parseOrigin(text);
      if (!origin || matchProject(origin, c) !== 'same') return null;
      return {
        brain: {
          repositoryId: r.id,
          name: origin.name,
          joinLink: joinLink({
            organizationUrl: c.organizationUrl,
            project: c.project,
            repositoryId: r.id,
          }),
        },
      };
    }),
  );
  return found.filter((x): x is Found => x !== null);
}
