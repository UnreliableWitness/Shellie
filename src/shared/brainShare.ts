import { z } from 'zod';
import type { JoinGithub } from './githubApp';
import type {
  ConnectionForProject,
  SignInForProject,
} from './projectConnection';
import type {
  FormProblem,
  ProjectFacts,
  RepositoryFacts,
} from './projectPages';
import { BrainWikiSchema, type BrainSharing } from './brain';
import { capital, plural, slugify } from './text';
import { hhmm, momentWords } from './time';

/** The organization name of an Azure DevOps URL: its last path segment, or the host when there is none. */
export function orgName(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    return last ?? u.host;
  } catch {
    return url;
  }
}

/** Whether a brain is shared through a Teams folder rather than a git remote. */
export const isFolderHome = (s: BrainSharing | null): boolean =>
  s?.home === 'folder';

/** A brain in a Teams folder where removing a secret did not finish (`heldReason: 'scrub'`). */
export const SCRUB_AGAIN = 'Nothing is sent until you remove the secret again';

/** The step that helps a brain in a Teams folder; the screens show its button (`FolderHelp`). */
export type TeamsAction =
  | 'openOneDrive'
  | 'relink'
  | 'fill'
  | 'scrub'
  | 'dismissLeft';

export type TeamsStatus = {
  text: string;
  /** Something is wrong, waits or was left undone. */
  warn: boolean;
  action: TeamsAction | null;
  /** A sentence on what the person can do about it. */
  more?: string;
};

/** A person's file in the way of a sync is named after this long: until then they are just editing. */
const DIRTY_SAY_MS = 15 * 60_000;
/** A first sync that says nothing for this long is not well. */
const FIRST_SYNC_MS = 10 * 60_000;
/** How long a brain says that it just sent. */
const SENT_SAY_MS = 10 * 60_000;

/** Who the install folder `from` (without its tag) belongs to: the name in the brain's list, else made of the folder's. */
function personOf(from: string, people: readonly { name: string }[]): string {
  const known = people.find((p) => slugify(p.name) === from);
  if (known) return known.name;
  // the folder's name when the person's gave none
  if (from === 'shellie') return 'a colleague';
  return from.split('-').map(capital).join(' ');
}

function waitingWords(
  waiting: readonly { from: string; since: string }[],
  o: { now: Date; people: readonly { name: string }[] },
): string {
  const [first, ...others] = [...waiting].sort(
    (a, b) => Date.parse(a.since) - Date.parse(b.since),
  );
  const who = personOf(first.from, o.people);
  return `Waiting for ${
    others.length
      ? `files from ${who} and ${plural(others.length, 'other')}`
      : `a file from ${who}`
  }, since ${momentWords(first.since, o.now)}`;
}

/** Why a held brain sends nothing. */
export const heldWords = (
  s: Pick<BrainSharing, 'heldReason' | 'heldFile'>,
): string =>
  s.heldReason === 'scrub'
    ? SCRUB_AGAIN
    : s.heldReason === 'unchecked'
      ? "Held: the changes couldn't be checked for secrets"
      : `Held: possible secret in ${s.heldFile ?? 'a file'}`;

/** Said of a folder no account of OneDrive syncs, before it is used. */
export const NOT_SYNCED =
  'Nothing seems to sync this folder. Colleagues only get the brain if something does.';
/** Said of a brain's folder in which OneDrive made a copy of the brain's file. */
export const TWO_BRAIN_FILES =
  'This folder has two brain files. Ask the person who shared it to remove the copy.';

/**
 * What a brain in a Teams folder says, the same on every screen: the first that holds, and never up to date while
 * something is missing, failed or left undone. Null for a git home. `people`: the keeper and the members.
 */
export function teamsStatus(
  s: BrainSharing,
  o: {
    now: Date;
    people?: readonly { name: string }[];
    /** An archived brain is not synced: what it last said is old. */
    archived?: boolean;
  },
): TeamsStatus | null {
  if (!isFolderHome(s)) return null;
  const warn = (
    text: string,
    action: TeamsAction | null = null,
    more?: string,
  ): TeamsStatus => ({ text, warn: true, action, ...(more && { more }) });
  const well = (text: string): TeamsStatus => ({
    text,
    warn: false,
    action: null,
  });
  const ago = (iso: string | null | undefined) =>
    iso ? o.now.getTime() - Date.parse(iso) : NaN;
  const f = s.folder;

  if (o.archived) return well('Archived · not synced');
  if (s.status === 'newer') return warn(NEWER_SHELLIE);
  if (s.status === 'noFolder')
    return warn("Can't find the Teams folder", 'relink');
  // the reason only of a brain that is held: an old one can remain
  if (s.status === 'held')
    return warn(
      heldWords(s),
      s.heldReason === 'scrub' ? 'scrub' : null,
      s.heldReason === 'scrub' || s.heldReason === 'unchecked'
        ? undefined
        : 'Open Health to scrub it.',
    );
  if (s.status === 'noOneDrive')
    return warn(
      "OneDrive isn't running · changes will go when it does",
      'openOneDrive',
    );
  if (f && f.missing > 0)
    return warn('Files are gone from the Teams folder', 'fill');
  if (f && ago(f.dirtySince) > DIRTY_SAY_MS) {
    const page = f.dirtyFile?.split('/').pop()?.replace(/\.md$/, '');
    return warn(
      `${page ? `"${page}"` : 'A file you changed'} is in the way of a colleague's change · Shellie updates when it is saved`,
    );
  }
  if (f && f.waiting.length > 0)
    return warn(
      waitingWords(f.waiting, { now: o.now, people: o.people ?? [] }),
    );
  // Sharing and joining end before the first sync says how it is.
  const first =
    s.status === 'pending' &&
    !s.ahead &&
    !f?.dirtySince &&
    !f?.failedSince &&
    [s.lastPullAt, s.lastPushAt].every((t) => !t || t === s.joinedAt) &&
    ago(s.joinedAt) < FIRST_SYNC_MS;
  if (first) return well('First sync with the Teams folder…');
  if ((s.status !== 'ok' && !s.ahead) || f?.dirtySince || f?.failedSince)
    return warn(
      `Not in sync yet · trying again${s.ahead ? ` · ${plural(s.ahead, 'change')} waiting` : ''}`,
    );
  if (s.ahead) return well(`Sending ${plural(s.ahead, 'change')}`);
  if (f && f.wholeError !== null)
    return warn('Shared through Teams · a full copy could not be written');
  if (f && f.left > 0)
    return warn(
      `${plural(f.left, 'lost job was', 'lost jobs were')} not run again`,
      'dismissLeft',
      `What ${f.left === 1 ? 'it' : 'they'} wrote can be added again by hand.`,
    );
  const sent = ago(s.lastPushAt);
  if (s.lastPushAt && sent >= 0 && sent < SENT_SAY_MS)
    return well(
      `Sent to the Teams folder ${hhmm(s.lastPushAt)}${f?.synced === false ? '' : ' · OneDrive uploads it from there'}`,
    );
  return well('Shared through Teams · up to date');
}

/** The status and, when there is more to say, what the person can do, as sentences. */
export const teamsSentences = (t: TeamsStatus): string =>
  [t.text.replace(/\.?$/, '.'), t.more].filter(Boolean).join(' ');

/** Where a shared brain lives, in a few words: 'Teams' for a folder, else the organization's name. */
export const homeLabel = (s: BrainSharing): string =>
  s.home === 'folder' ? 'Teams' : orgName(s.homeOrganizationUrl);

/** brain/origin.json: where the brain was shared from and who keeps it. */
export const OriginSchema = z.object({
  format: z.literal(1),
  organizationUrl: z.string(),
  project: z.string(),
  name: z.string(),
  keeper: z.object({ installId: z.string(), name: z.string() }),
  sharedAt: z.string(),
  /**
   * The GitHub project's board number. A board that cannot be used is left out rather than refusing the file: the
   * brain is read without it, and older Shellies ignore the key.
   */
  board: z.number().int().positive().optional().catch(undefined),
  /** The repository the GitHub project was made from; a brain from before 2026-12-31 has none. */
  repository: z.string().min(1).optional().catch(undefined),
  /** The project's own id, the same on every computer (`Brain.projectId`); a brain shared before 2027 has none. */
  projectId: z.string().min(1).optional().catch(undefined),
});
export type Origin = z.infer<typeof OriginSchema>;

/** brain/members.json: the people who joined. */
export const MembersSchema = z.object({
  format: z.literal(1),
  members: z.array(
    z.object({ installId: z.string(), name: z.string(), joinedAt: z.string() }),
  ),
});
export type Members = z.infer<typeof MembersSchema>;

export const SHARED_FIELDS = [
  'wiki',
  'lastRefreshAt',
  'lastDigestAt',
  'templatesVersion',
] as const;
type SharedField = (typeof SHARED_FIELDS)[number];

/** brain/shared.json: brain facts every machine shares, with a timestamp per field for the merge. */
export const SharedFactsSchema = z.object({
  format: z.literal(1),
  wiki: BrainWikiSchema.nullable(),
  lastRefreshAt: z.string().nullable(),
  lastDigestAt: z.string().nullable(),
  templatesVersion: z.number().int(),
  updatedAt: z.object({
    wiki: z.string(),
    lastRefreshAt: z.string(),
    lastDigestAt: z.string(),
    templatesVersion: z.string(),
  }),
});
export type SharedFacts = z.infer<typeof SharedFactsSchema>;

/** Just the shared fields of a brain record or a shared.json. */
export const sharedFactsOf = (
  x: Pick<SharedFacts, SharedField>,
): Pick<SharedFacts, SharedField> =>
  Object.fromEntries(SHARED_FIELDS.map((k) => [k, x[k]])) as Pick<
    SharedFacts,
    SharedField
  >;

const JOIN_PREFIX = 'shellie://join?';

export function joinLink(o: {
  organizationUrl: string;
  project: string;
  repositoryId: string;
}): string {
  return `${JOIN_PREFIX}org=${encodeURIComponent(o.organizationUrl)}&project=${encodeURIComponent(o.project)}&repo=${encodeURIComponent(o.repositoryId)}`;
}

/**
 * An https Azure DevOps organization: `https://dev.azure.com/<org>` or `https://<org>.visualstudio.com`. A join
 * link to any other host is refused, so a typed PAT never goes anywhere else.
 */
function isAzureOrganization(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port)
    return false;
  const host = u.hostname.toLowerCase();
  if (host === 'dev.azure.com')
    return u.pathname.split('/').filter(Boolean).length > 0;
  return /^[a-z0-9-]+\.visualstudio\.com$/.test(host);
}

/** The parts of a join link; null for anything else, including an organization that is not Azure DevOps over https. */
export function parseJoinLink(
  url: string,
): { organizationUrl: string; project: string; repositoryId: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'shellie:' || u.hostname !== 'join') return null;
  const organizationUrl = u.searchParams.get('org');
  const project = u.searchParams.get('project');
  const repositoryId = u.searchParams.get('repo');
  if (!organizationUrl || !project || !repositoryId) return null;
  if (!isAzureOrganization(organizationUrl)) return null;
  return { organizationUrl, project, repositoryId };
}

/** A git repo by its address: where it is, and the two names shown for it (`owner`/`name`). */
export type RepoAddress = {
  remoteUrl: string;
  host: string;
  owner: string;
  name: string;
};

const repoPath = (p: string): { owner: string; name: string } | null => {
  const parts = p.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const name = parts[parts.length - 1].replace(/\.git$/i, '');
  if (!name) return null;
  return { owner: parts.slice(0, -1).join('/'), name };
};

/**
 * A repo address a person pastes: `https://host/owner/repo[.git]`, `ssh://[user@]host/owner/repo` or
 * `user@host:owner/repo`. Null for anything else: http, an address with a password in it, a local path, an option.
 */
export function parseRepoUrl(text: string): RepoAddress | null {
  const t = text.trim();
  if (!t || t.startsWith('-') || /\s/.test(t)) return null;
  const scp = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(?!\/)([^:]+)$/.exec(t);
  if (scp) {
    const at = repoPath(scp[3]);
    return at ? { remoteUrl: t, host: scp[2].toLowerCase(), ...at } : null;
  }
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'ssh:') return null;
  if (u.password || (u.protocol === 'https:' && u.username)) return null;
  if (u.search || u.hash) return null;
  const at = repoPath(decodeURIComponent(u.pathname));
  return at ? { remoteUrl: t, host: u.host.toLowerCase(), ...at } : null;
}

/** The join link of a brain shared in a repo of the person's own: `shellie://join?url=<address>`. */
export const repoJoinLink = (remoteUrl: string): string =>
  `${JOIN_PREFIX}url=${encodeURIComponent(remoteUrl)}`;

/**
 * The kind of host a git address is on, for telemetry, which gets no address. Any form git takes, also with a user in
 * it, which Azure DevOps puts in the addresses it hands out.
 */
export function hostKind(remoteUrl: string): 'azure' | 'github' | 'other' {
  const t = remoteUrl.trim();
  let host = /^[^/@:]+@([^/:]+):/.exec(t)?.[1];
  if (!host)
    try {
      host = new URL(t).hostname;
    } catch {
      return 'other';
    }
  const h = host.toLowerCase();
  if (/(^|\.)dev\.azure\.com$|\.visualstudio\.com$/.test(h)) return 'azure';
  return /^(ssh\.)?github\.com$/.test(h) ? 'github' : 'other';
}

/** An https address on github.com itself. */
export const isGithubUrl = (url: string): boolean =>
  /^https:\/\/github\.com\//i.test(url);

/** Whether the brain lives with a GitHub project: its `customer` home, on github.com rather than Azure DevOps. */
export const sharedOnGithub = (s: BrainSharing): boolean =>
  s.home === 'customer' && isGithubUrl(s.homeOrganizationUrl);

/**
 * Who can open the brain a project's repo would hold, without being given access: `everyone` of the organization or
 * project named; `unknown`: of the owner named ('' when not known) it could not be read; `invited`: nobody.
 */
export type BrainReaders =
  | { everyone: string }
  | { unknown: string }
  | { invited: true };

/** A team or person of a GitHub project's repos, to give access to its brain. */
export type AccessRow = {
  /** `team:<org>/<slug>` or `user:<login>`. */
  id: string;
  kind: 'team' | 'person';
  name: string;
  /** Names of the project's repos they may write in, and only read. */
  writes: string[];
  reads: string[];
  /**
   * On the brain's repo now; null: nothing, or GitHub did not say. A person's counts what the organization or a team
   * gives them; a team's is its own.
   */
  has: 'write' | 'read' | 'invited' | null;
};

/**
 * `pageUrl`: GitHub's own page of who has access to the brain's repo. `partial`: GitHub did not show the people or the
 * teams of every repo of the project, so someone may be missing.
 */
export type AccessList =
  | { status: 'ok'; rows: AccessRow[]; partial: boolean; pageUrl: string }
  | { status: 'noRepos'; pageUrl: string }
  | { status: 'cannotList'; pageUrl: string };

/** How giving one of them access went; `invited`: they have to accept on GitHub first. */
export type AccessGiven =
  | { id: string; ok: true; invited: boolean }
  | { id: string; ok: false; message: string };

/**
 * The join link of a shared brain, whatever its home: by address for a repo of the person's own and for GitHub, which
 * an Azure DevOps link cannot name; by id in Azure DevOps. Null for a Teams folder: the colleague finds it in Teams.
 */
export function linkOf(sharing: BrainSharing): string | null {
  if (isFolderHome(sharing)) return null;
  if (sharing.home === 'repo' || sharedOnGithub(sharing))
    return repoJoinLink(sharing.remoteUrl);
  return joinLink({
    organizationUrl: sharing.homeOrganizationUrl,
    project: sharing.homeProject,
    repositoryId: sharing.repositoryId,
  });
}

/** The repo a `shellie://join?url=…` link names, or the repo of an address pasted as it is; null for anything else. */
export function parseRepoJoin(
  text: string,
  parse: (url: string) => RepoAddress | null = parseRepoUrl,
): RepoAddress | null {
  const t = text.trim();
  if (!t.toLowerCase().startsWith('shellie:')) return parse(t);
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'shellie:' || u.hostname !== 'join') return null;
  const url = u.searchParams.get('url');
  return url ? parse(url) : null;
}

/** A `shellie://join?…` link of either kind (what the operating system hands the app). */
export const isJoinLink = (text: string): boolean =>
  parseJoinLink(text) !== null ||
  (text.trim().toLowerCase().startsWith('shellie:') &&
    parseRepoJoin(text) !== null);

/** A repo as its host names it: `owner/name`. */
export const repoFullName = (a: Pick<RepoAddress, 'owner' | 'name'>): string =>
  `${a.owner}/${a.name}`;

/** How a repo home is recorded and shown: `https://<host>/<owner>` as the organization, the repo's name as the project. */
export const repoHomeOf = (
  a: RepoAddress,
): { organizationUrl: string; project: string } => ({
  organizationUrl: `https://${a.host}/${a.owner}`,
  project: a.name,
});

export const isKeeper = (origin: Origin, installId: string): boolean =>
  origin.keeper.installId === installId;

/** The id git sign-in uses for the brain home's token (see createGitAuth). Never a real connection's id. */
export const BRAIN_HOME_CONNECTION_ID = 'brain-home';

/** A shared brain's skills are newer than this Shellie knows: its jobs wait for an update of Shellie. */
export const NEWER_SHELLIE = "A colleague's Shellie is newer: update Shellie.";
/** The same for a brain of this machine alone: a newer Shellie updated its skills, and this one is older. */
export const NEWER_SHELLIE_HERE =
  "A newer Shellie updated this brain's skills: update Shellie.";

/** Where this person's shared brains live when the company hosts them: an organization, a project and a PAT (never sent to the renderer). */
export type BrainHome = {
  organizationUrl: string;
  project: string;
  user: string | null;
};

export type BrainHomeInput = {
  organizationUrl: string;
  project: string;
  pat: string;
};

/**
 * What a join link leads to (`brain:previewJoin`): the brain's name and customer project, the person's connection for
 * that project (null: add the project first), and whether they already have a brain for it. With `needsToken` no
 * connection or brain home reaches the link's organization (then `organizationUrl` is the link's, `name` and
 * `project` are empty).
 */
export type JoinPreview = {
  name: string;
  organizationUrl: string;
  project: string;
  connectionId: string | null;
  needsToken: boolean;
  alreadyHave: boolean;
  /** The brain is in a repo of the keeper's own (GitHub, …): the token asked for is one for that repo. */
  own?: boolean;
  /** With `needsToken` on such a repo: the sign-ins that were tried and did not open it. */
  tried?: string[];
  /** Such a repo on github.com, in a Shellie that has its own GitHub sign-in: who is signed in, and what stops them. */
  github?: JoinGithub;
  /**
   * The brain's project page, read from the clone waiting for the join: null when the brain's skills are older than
   * version 20 or it has no project page (the join goes as before: the project must be connected first). Absent when
   * this Shellie does not read it (tests, or a preview that asks for a sign-in or finds a brain already joined).
   * (`project` is the customer project's name.)
   */
  projectPage?: JoinProject | null;
  /**
   * The brain's clone this preview left waiting for the join: sent back with the next preview, the join
   * (`JoinProjectChoice.joinKey`) and `brain:abandonJoin`. Absent when no clone waits (with `projectPage`).
   * `connectionId` above is origin.json's match until `projectPage.connection` says `there`: use `projectPage`.
   */
  joinKey?: string;
};

/** One repository page of the project, as the join shows it. */
export type JoinProjectRepository = {
  /** `remoteIdentity` of its address; '' when the page's address cannot be read. */
  identity: string;
  /** The repository's own name, from its address (capitals kept), else the page's file name. */
  name: string;
  /** Null when the page does not fit its form. */
  role: RepositoryFacts['role'];
  address: string;
  defaultBranch: string;
  /** Already on this computer (a registered repository with that remote): used where it is, never fetched. */
  here: boolean;
  /** Why it cannot be fetched: the page does not fit its form, or its address is not https or ssh. */
  problems: FormProblem[];
};

export type JoinProject = {
  /** Null when the project page does not fit its form. */
  facts: ProjectFacts | null;
  /** The page's problems: the join stops on them. */
  problems: FormProblem[];
  /** The tracker connection, with the sign-in given so far (nothing is made by the preview); null with problems. */
  connection: ConnectionForProject | null;
  repositories: JoinProjectRepository[];
  /** How many bots the page names: shown, never switched on by the join. */
  bots: number;
  /**
   * One sentence when origin.json names another project than the page ("This brain was made for X. Its project page
   * says Y."): the join goes by the page. Null when they agree.
   */
  differs: string | null;
  /**
   * The brain the project has on this computer, when it is another than this one. The join takes its place only when
   * the person says so (`JoinProjectChoice.replaces`), and never that of a `shared` one.
   */
  ownBrain: {
    id: string;
    name: string;
    project: string;
    shared: boolean;
  } | null;
  /** Other projects on this computer with a repository this brain works on: the join leaves them as they are. */
  alsoHere: string[];
  /** What was shown, sent back with the join (`JoinProjectChoice.seen`): the join refuses when it changed. */
  seen: string;
};

/** What the person chose on the join screen for a brain with a project page (`brain:join`). */
export type JoinProjectChoice = {
  /** The sign-in for the page's tracker, when its connection must be made. */
  signInForTracker?: SignInForProject;
  /** The connection picked when several are the page's tracker (`several`). */
  connectionId?: string;
  /** The identities of the repositories to fetch. */
  fetch: string[];
  /** The identities left out on this computer. */
  leaveOut: string[];
  /** `JoinPreview.joinKey`: the clone the preview made, moved in rather than made again. */
  joinKey?: string;
  /** `JoinProject.seen` of the preview the person confirmed; required for a brain with a project page. */
  seen?: string;
  /** `JoinProject.ownBrain`: the person's own brain this one takes the place of; it is archived. */
  replaces?: string;
};

/** A shared brain found in a connection's project (the Join card). */
export type DiscoveredBrain = {
  repositoryId: string;
  name: string;
  joinLink: string;
};

/** Where a share is: opening the repo, checking the brain, creating the repo (the project's or the company's), uploading. */
export type ShareStep = 'opening' | 'checking' | 'creating' | 'uploading';

/** A brain folder found in OneDrive or picked by hand. */
export type TeamsBrain = {
  path: string;
  /** From the folder's file once it was read, else from the folder's name. */
  name: string;
  /** The customer project it is for; null while not ready, or when this Shellie cannot use the file (joining says why). */
  project: string | null;
  /** The person's connection for that project; null: they add the project first. */
  connectionId: string | null;
  alreadyHave: boolean;
  /** Whether OneDrive has brought the folder's file down. */
  ready: boolean;
};

/** What the Teams guides check, asked again every few seconds while one waits (`brain:teams:look`). */
export type TeamsLook = {
  /** `personalOnly`: it runs, without a work account (also when nobody is signed in). */
  oneDrive: 'missing' | 'stopped' | 'personalOnly' | 'ok';
  git: 'ok' | 'missing' | 'old';
  gitVersion: string | null;
  /** The folders to share into. */
  folders: { name: string; path: string; account: string }[];
  brains: TeamsBrain[];
};

/** Said where a project's brain is in a channel's folder already: a second one beside it is never made. */
export const alreadyShared = (project: string): string =>
  `This channel already has a brain for ${project}, shared by your team. To use it, archive your own brain first (Settings › ${project} › Brains), then join.`;

/** Said to who wants to join a brain of a project they have one for. */
export const alreadyHaveBrain = (project: string): string =>
  `You already have a brain for ${project}. ${archiveFirst(project)}`;
export const archiveFirst = (project: string): string =>
  `To use your team's, archive your own first (Settings › ${project} › Brains), then join.`;

/** Said while a brain folder was found whose file OneDrive has not brought down: whose brain it is, is not known. */
export const STILL_BRINGING =
  "OneDrive is still bringing a brain folder's files. Share when they are here, or if it is not this project's.";

/** A folder picked by hand (`brain:teams:inspect`): `brain` is the one it is, or else one right inside it. */
export type FolderInspect = {
  synced: boolean;
  brain: TeamsBrain | null;
  /** OneDrive made a copy of that brain's file: it cannot be joined before the copy is gone. */
  duplicateMarker: boolean;
  writable: boolean;
};

export type FolderShareResult =
  /** `text`: what to paste in the channel. `synced`: whether OneDrive syncs the folder. */
  | { status: 'shared'; folder: string; text: string; synced: boolean }
  | { status: 'syncing' }
  /** Asked with `afterSync`: the brain needs a /sync again, and none was queued. */
  | { status: 'changed' }
  | { status: 'secrets'; files: string[] }
  /** The folder holds a brain for this project: join that one instead. */
  | { status: 'hasBrain'; brain: TeamsBrain }
  | { status: 'oldGit'; version: string };

/** One line of a brain's history: who did what, and the pages it touched. */
export type BrainActivityEntry = {
  /** The commit. */
  id: string;
  at: string;
  /** The person's name as their Shellie recorded it. */
  who: string;
  /** Made on this machine. */
  me: boolean;
  kind: BrainActivityKind;
  /** What the entry is about: a source's file name, a long read's target; null when it has none. */
  subject: string | null;
  /** The wiki pages and long reads it added or changed (at most ACTIVITY_PAGES; `morePages` counts the rest). */
  pages: { path: string; added: boolean }[];
  morePages: number;
  /**
   * An Azure read (`azure`): what it changed, in plain words; empty when it only checked and nothing changed, absent
   * when that could not be read.
   */
  lines?: string[];
};
const BRAIN_ACTIVITY_KINDS = [
  'created',
  'shared',
  'joined',
  'left',
  'source',
  'captured',
  'removed',
  'wrote',
  'tidied',
  /** A tidy fixed small things (page headers, links, stale pages), and one that was taken back. */
  'fixed',
  'tookback',
  'digest',
  'settled',
  'answered',
  'edited',
  'scrubbed',
  'bot',
  'botRemoved',
  /** A person said yes or no to a change the Brain keeper proposed. */
  'keeperAccepted',
  'keeperDeclined',
  'changed',
  /** Shellie read the chosen Azure environments into sources/azure/. */
  'azure',
  /** The brain's own ontology: a proposal written, accepted, dismissed or asked for again, pages tagged, taken back. */
  'ontologyProposed',
  'ontologyAccepted',
  'ontologyEdited',
  'ontologyDismissed',
  'ontologyAskedAgain',
  'ontologyTagged',
  'ontologyTakenBack',
  /** A person saved the project and repository pages from the Project view. */
  'projectDescribed',
  /** A person said which repository services come from. */
  'servicesAnswered',
  /** Ways of working: learned from a session; the work they were followed in, and its end; by a person: pinned or removed, their words changed, new ones let in. */
  'waysLearned',
  'waysUsed',
  'waySet',
  'wayChanged',
  'wayAdded',
  /** A person let in something a task taught. */
  'lessonKept',
  /** A person said that a finding of the Security auditor is fine, and why. */
  'decisionKept',
] as const;
export type BrainActivityKind = (typeof BRAIN_ACTIVITY_KINDS)[number];
export const ACTIVITY_PAGES = 6;

/** What an entry says after the person's name ("added notes.md", "joined the brain"). */
export function activityText(e: BrainActivityEntry): string {
  const s = e.subject;
  switch (e.kind) {
    case 'created':
      return 'started the brain';
    case 'shared':
      return 'shared the brain';
    case 'joined':
      return 'joined the brain';
    case 'left':
      return 'left the brain';
    case 'source':
      return s ? `added ${s}` : 'added a source';
    case 'captured':
      return s ? `turned ${s} into pages` : 'turned a source into pages';
    case 'removed':
      return s ? `removed ${s}` : 'removed a source';
    case 'wrote':
      return s ? `wrote the long read ${s}` : 'wrote a long read';
    case 'tidied':
      return 'brought the wiki up to date';
    case 'fixed':
      return 'fixed small things in the wiki';
    case 'tookback':
      return 'took a tidy back';
    case 'digest':
      return 'wrote the digest';
    case 'settled':
      return 'settled a conflict';
    case 'answered':
      return 'answered a conflict';
    case 'edited':
      return 'edited pages by hand';
    case 'scrubbed':
      return 'scrubbed a value';
    case 'bot':
      return s ? `changed the ${s} bot` : 'changed a bot';
    case 'botRemoved':
      return s ? `removed the ${s} bot` : 'removed a bot';
    case 'keeperAccepted':
      return `accepted the Brain keeper’s change${s ? ` to ${s}` : ''}`;
    case 'keeperDeclined':
      return `declined the Brain keeper’s change${s ? ` to ${s}` : ''}`;
    case 'changed':
      return 'changed pages';
    case 'ontologyProposed':
      return 'proposed an ontology for the brain';
    case 'ontologyAccepted':
      return 'accepted the ontology';
    case 'ontologyEdited':
      return 'edited the ontology';
    case 'ontologyDismissed':
      return 'dismissed the ontology proposal';
    case 'ontologyAskedAgain':
      return 'asked for another ontology proposal';
    case 'ontologyTagged':
      return s
        ? `tagged ${s} against the ontology`
        : 'tagged pages against the ontology';
    case 'ontologyTakenBack':
      return 'took the ontology back';
    case 'projectDescribed':
      return 'described the project';
    case 'servicesAnswered':
      return 'said which repositories services come from';
    case 'waysLearned':
      return 'learned ways of working';
    case 'waysUsed':
      return 'recorded how work went';
    case 'waySet':
      return 'pinned or removed a way';
    case 'wayChanged':
      return 'changed a way';
    case 'wayAdded':
      return 'added a way of working';
    case 'lessonKept':
      return 'kept something a task taught';
    case 'decisionKept':
      return 'kept a decision';
    case 'azure':
      // No lines at all: what the read changed could not be told.
      return e.lines && e.lines.length === 0
        ? 'checked Azure, nothing changed'
        : 'read Azure';
  }
}

/** A join refused because what it would act on is not what the preview showed: the join screen offers Look again. */
export const PROJECT_CHANGED =
  'The project changed since you looked. Look again.';
