import type { AdoWiki, AdoWikiPage } from '../../shared/brain';
import type { ItemField } from '../../shared/botAudit';
import type {
  BotBuild,
  BotBuildStep,
  BotItem,
  BotPr,
  BotPrStatus,
  BotPrVersion,
  BotWikiPage,
  ItemPullRequest,
} from '../../shared/botTracker';
import { buildSprintTree, type SprintRelation } from '../../shared/sprintTree';
import type {
  Sprint,
  SprintItem,
  SprintIteration,
  WorkItemDetails,
  WorkItemSummary,
  WorkItemTypeMeta,
} from '../../shared/types';
import { isAnyBotComment } from '../../shared/botImplement';
import { errorMessage } from '../../shared/errors';
import { sleep } from '../async';
import { prWebUrl } from './azureRepos';
import {
  BOT_TAGS,
  formatTags,
  carriesTags,
  hasTag,
  KEEPER_TAGS,
  type KindTags,
  parseTags,
} from '../../shared/botTags';
import { TrackerError, type TrackerErrorKind } from '../trackers/TrackerError';

export class AdoError extends TrackerError {
  constructor(
    kind: TrackerErrorKind,
    public readonly path: string,
    message: string,
    status?: number,
  ) {
    super(kind, message, status);
    this.name = 'AdoError';
  }
}

const API = 'api-version=7.1';
/** An Azure DevOps id (a project's, a repository's). */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The most teams of a project whose members are read. */
const TEAMS_READ = 20;
const EXCLUDED_STATES = ['Closed', 'Removed', 'Done', 'Resolved'];
const FIELDS = [
  'System.Id',
  'System.WorkItemType',
  'System.Title',
  'System.State',
  'System.AreaPath',
  'System.IterationPath',
  'System.AssignedTo',
  'System.Tags',
];
const REPRO_STEPS = 'Microsoft.VSTS.TCM.ReproSteps';
/** Plain text as a rich text field keeps it. */
const asHtml = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
const REMAINING_WORK = 'Microsoft.VSTS.Scheduling.RemainingWork';
const ORIGINAL_ESTIMATE = 'Microsoft.VSTS.Scheduling.OriginalEstimate';
const COMPLETED_WORK = 'Microsoft.VSTS.Scheduling.CompletedWork';
/** The estimate fields in hours; ADO leaves a field out when it is unset. */
const ESTIMATE_FIELDS = [ORIGINAL_ESTIMATE, REMAINING_WORK, COMPLETED_WORK];
const hoursOf = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const MAX_RESULTS = 50;
/** The work items batch API takes at most 200 ids per call. */
const BATCH = 200;
/** Type icons are small SVGs; anything bigger is not an icon. */
const MAX_ICON_BYTES = 256 * 1024;
/** The only icon formats accepted; anything else could be interpolated into a data URL in odd ways. */
const ICON_TYPES = new Set(['image/svg+xml', 'image/png']);

/** ADO sends colors as `rrggbb` without the hash; null for anything else. */
const hexColor = (c: unknown): string | null =>
  typeof c === 'string' && /^#?[0-9a-f]{6}$/i.test(c)
    ? `#${c.replace('#', '').toLowerCase()}`
    : null;

const wiqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

export function buildWiql(opts: {
  scope: 'sprint' | 'mine';
  text: string;
  iterationPath: string | null;
}): string {
  const where = [
    '[System.TeamProject] = @project',
    `[System.State] NOT IN (${EXCLUDED_STATES.map(wiqlString).join(', ')})`,
  ];
  if (opts.scope === 'mine') where.push('[System.AssignedTo] = @Me');
  else if (opts.iterationPath)
    where.push(`[System.IterationPath] = ${wiqlString(opts.iterationPath)}`);
  const text = opts.text.trim();
  if (text.length > 0) {
    const title = `[System.Title] CONTAINS ${wiqlString(text)}`;
    where.push(
      /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 2147483647
        ? `([System.Id] = ${Number(text)} OR ${title})`
        : title,
    );
  }
  return `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.ChangedDate] DESC`;
}

const BOT_FIELDS = [
  'System.TeamProject',
  'System.WorkItemType',
  'System.Title',
  'System.State',
  'System.Tags',
  'System.CreatedDate',
  'System.ChangedDate',
  'System.ChangedBy',
  'Microsoft.VSTS.Common.ClosedDate',
];
/** How many items a bot looks at in one go. */
const BOT_LOOK = 20;
/** How many items with given tags are read in one go. */
const TAGGED_MAX = 100;
const NOT_CLOSED = `[System.State] NOT IN (${EXCLUDED_STATES.map(wiqlString).join(', ')})`;

/** `since` as WIQL takes it with `timePrecision`; throws on anything that is not a date. */
function wiqlTime(iso: string): string {
  return wiqlString(strictTime(iso).toISOString());
}

/** An ISO UTC time and nothing else; Date.parse alone takes far too much for something that goes into a query. */
function strictTime(iso: string): Date {
  const at = new Date(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(iso) ? iso : NaN,
  );
  if (Number.isNaN(at.getTime())) throw new Error(`Not a date: ${iso}`);
  return at;
}

const sameProject = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/**
 * New, open work items no bot has touched, oldest first. Tags match whole tags, whatever their case.
 * `excludeIds` are items the asking computer is leaving alone for now, so they cannot fill the look and hide newer ones.
 */
export function buildBotLookWiql(
  sinceIso: string,
  excludeIds: number[] = [],
  tags: KindTags = BOT_TAGS,
): string {
  if (!excludeIds.every((id) => Number.isSafeInteger(id) && id > 0))
    throw new Error('Not work item ids');
  const skipped =
    excludeIds.length > 0
      ? ` AND [System.Id] NOT IN (${excludeIds.join(', ')})`
      : '';
  const untouched = [tags.done, tags.claim, tags.failed]
    .map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`)
    .join(' AND ');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(sinceIso)} AND ${untouched}${skipped} ORDER BY [System.CreatedDate] ASC`;
}

/** Open work items that carry every tag of `all` and none of `none`, oldest first. */
function buildTaggedWiql(
  o: { all: string[]; none: string[]; createdSince: string },
  excludeIds: number[],
): string {
  const tags = [
    ...o.all.map((t) => `[System.Tags] CONTAINS ${wiqlString(t)}`),
    ...o.none.map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`),
  ]
    .map((t) => ` AND ${t}`)
    .join('');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(o.createdSince)}${tags}${idsLeftOut(excludeIds)} ORDER BY [System.CreatedDate] ASC`;
}

/** Open work items a computer is working on, the longest untouched first. */
export function buildStaleClaimWiql(
  sinceIso: string,
  tags: KindTags = BOT_TAGS,
): string {
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(sinceIso)} AND [System.Tags] CONTAINS ${wiqlString(tags.claim)} ORDER BY [System.ChangedDate] ASC`;
}

function botItem(w: {
  id?: unknown;
  rev?: unknown;
  fields?: Json;
}): BotItem | null {
  const f = w.fields ?? {};
  if (typeof w.id !== 'number' || typeof w.rev !== 'number') return null;
  const by = f['System.ChangedBy'] as Json | string | undefined;
  const name = typeof by === 'string' ? by : by?.displayName;
  return {
    id: w.id,
    rev: w.rev,
    project: String(f['System.TeamProject'] ?? ''),
    repo: null,
    type: String(f['System.WorkItemType'] ?? ''),
    title: String(f['System.Title'] ?? ''),
    state: String(f['System.State'] ?? ''),
    tags: parseTags(f['System.Tags']),
    createdDate: String(f['System.CreatedDate'] ?? ''),
    changedDate: String(f['System.ChangedDate'] ?? ''),
    changedBy: typeof name === 'string' && name ? name : null,
    closedDate:
      typeof f['Microsoft.VSTS.Common.ClosedDate'] === 'string'
        ? f['Microsoft.VSTS.Common.ClosedDate']
        : null,
  };
}

const CLOSED_DATE = '[Microsoft.VSTS.Common.ClosedDate]';
const idsLeftOut = (excludeIds: number[]): string => {
  if (!excludeIds.every((id) => Number.isSafeInteger(id) && id > 0))
    throw new Error('Not work item ids');
  return excludeIds.length > 0
    ? ` AND [System.Id] NOT IN (${excludeIds.join(', ')})`
    : '';
};

/**
 * Work items closed since `sinceIso` that the Brain keeper has not touched, oldest closed first. "Closed" is what
 * has a closing time: the state's name differs by process (Basic says Done), the field does not (seen 2026-12-06,
 * `tools/ado/keeper-facts-check.mjs`).
 */
export function buildKeeperLookWiql(
  sinceIso: string,
  excludeIds: number[] = [],
  tags: KindTags = KEEPER_TAGS,
): string {
  const untouched = [tags.done, tags.claim, tags.failed]
    .map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`)
    .join(' AND ');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${CLOSED_DATE} >= ${wiqlTime(sinceIso)} AND ${untouched}${idsLeftOut(excludeIds)} ORDER BY ${CLOSED_DATE} ASC`;
}

/** Closed work items a computer's keeper is working on, the longest untouched first. */
export function buildStaleKeeperClaimWiql(
  sinceIso: string,
  tags: KindTags = KEEPER_TAGS,
): string {
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${CLOSED_DATE} >= ${wiqlTime(sinceIso)} AND [System.Tags] CONTAINS ${wiqlString(tags.claim)} ORDER BY [System.ChangedDate] ASC`;
}

/** `vstfs:///Git/PullRequestId/<project id>%2f<repo id>%2f<id>`, as a work item's relation names a pull request. */
const PR_LINK =
  /^vstfs:\/\/\/Git\/PullRequestId\/([^%/]+)%2f([^%/]+)%2f(\d+)$/i;
const wikiPagesUrl = (project: string, wikiId: string): string =>
  `/${encodeURIComponent(project)}/_apis/wiki/wikis/${encodeURIComponent(wikiId)}/pages`;

const commitOf = (v: unknown): string | null => {
  const id = (v as { commitId?: unknown } | undefined)?.commitId;
  return typeof id === 'string' && /^[0-9a-f]{40}$/i.test(id) ? id : null;
};

export const WRITE_DENIED =
  'The token cannot write work items (needs Work Items: Read & write)';

export const CODE_READ_DENIED =
  'The token cannot read repositories or pull requests (needs Code: Read & write)';

export const BUILD_READ_DENIED =
  'The token cannot read builds (needs Build: Read)';

const WIKI_READ_DENIED = 'The token cannot read the wiki (needs Wiki: Read)';
const WIKI_WRITE_DENIED =
  'The token cannot change the wiki (needs Wiki: Read & write)';

export const CODE_WRITE_DENIED =
  'The token cannot create pull requests (needs Code: Read & write)';

export type { AdoWiki, AdoWikiPage };

type RawWikiPage = {
  path: string;
  gitItemPath: string;
  isParentPage?: boolean;
  subPages?: RawWikiPage[];
};

type RawPr = {
  pullRequestId: number;
  status: 'active' | 'completed' | 'abandoned';
  isDraft: boolean;
};

/** A branch's pull request with what the lifecycle pulse reads. */
export type RawPrDetail = {
  pullRequestId: number;
  status: 'active' | 'completed' | 'abandoned';
  isDraft: boolean;
  creationDate: string;
  closedDate: string | null;
  mergeStatus: string | null;
  projectId: string;
  createdById: string | null;
  /** A person completed or closed it, not a service. */
  closedByPerson?: true;
  webUrl: string;
  reviewers: {
    id: string;
    vote: number;
    isContainer: boolean;
    /** As of a comment. */
    isService?: true;
  }[];
};
export type RawPolicyEvaluation = {
  status: string;
  typeName: string;
  displayName: string | null;
  minimumApproverCount: number | null;
};
export type RawPrStatus = {
  state: string;
  context: string;
  description: string | null;
  creationDate: string;
};
export type RawPrThread = {
  status: string | null;
  isDeleted: boolean;
  comments: { authorId: string; commentType: string; isDeleted: boolean }[];
};

/** A comment a person or a tool left on a pull request, without its text. */
export type RawPrComment = {
  authorId: string;
  publishedAt: string;
  /** One of Shellie's bots wrote it, in a colleague's name. */
  byShellie: boolean;
  /** A build or an app wrote it, not a person (`serviceOf`). */
  isService?: true;
};

/** The same comment with its words and the file of its thread. The text stays on this computer: never log it. */
export type RawPrCommentText = RawPrComment & {
  text: string;
  file: string | null;
};

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Marks an identity that is a build service or an app (service principal), as its descriptor says; nothing for a person. */
const serviceOf = (identity: unknown): { isService?: true } =>
  /^(svc|aadsp)\./i.test(str((identity as Json | undefined)?.descriptor) ?? '')
    ? { isService: true }
    : {};

/** An active pull request as the list API returns it; only the fields Home reads. */
export type RawHomePr = {
  pullRequestId?: number;
  title?: string;
  creationDate?: string;
  isDraft?: boolean;
  mergeStatus?: string;
  repository?: { name?: string };
  createdBy?: { id?: string; displayName?: string };
  reviewers?: { id?: string; vote?: number; isContainer?: boolean }[];
};

type Json = Record<string, unknown>;
type RawWorkItem = { id: number; fields: Json; _links?: Json };
type RawState = { name?: string; color?: string; category?: string };

/** A state as Azure DevOps words it: `category` is Proposed, InProgress, Resolved, Completed or Removed. */
type AdoStateMeta = {
  name: string;
  color: string | null;
  category: string | null;
};
/** A work item type as Azure DevOps words it. */
export type AdoTypeMeta = Omit<WorkItemTypeMeta, 'icon' | 'states'> & {
  iconUrl: string | null;
  states: AdoStateMeta[];
};
/** A work item type as `/_apis/wit/workitemtypes` lists it. */
type RawWorkItemType = {
  name: string;
  color?: string;
  isDisabled?: boolean;
  icon?: { url?: string };
  states?: RawState[];
};

/** A field of a work item type, with `$expand=all`. */
type RawField = {
  referenceName: string;
  name?: string;
  alwaysRequired?: boolean;
  defaultValue?: unknown;
  allowedValues?: unknown[];
};
/** Where the form of a type shows an item's text. */
const textField = (fields: RawField[]): string =>
  fields.some((f) => f.referenceName === REPRO_STEPS)
    ? REPRO_STEPS
    : 'System.Description';
/** Azure DevOps' own fields a person can be asked for: it fills in the others itself (the state, the area). */
const ASKED_SYSTEM = new Set([
  'System.AssignedTo',
  'System.Description',
  'System.Tags',
]);
/** The fields a person can fill in beside the title and the text. */
const askable = (fields: RawField[]): RawField[] =>
  fields.filter(
    ({ referenceName: id }) =>
      id !== textField(fields) &&
      (!id.startsWith('System.') || ASKED_SYSTEM.has(id)),
  );

/** The team-settings route prefix: the project, or the project and team when the view is a team's. */
const teamScope = (project: string, team?: string): string =>
  team
    ? `${encodeURIComponent(project)}/${encodeURIComponent(team)}`
    : encodeURIComponent(project);

/** The estimate fields of a work item in hours, null when unset. */
const estimatesOf = (f: Json) => ({
  originalEstimate: hoursOf(f[ORIGINAL_ESTIMATE]),
  remainingWork: hoursOf(f[REMAINING_WORK]),
  completedWork: hoursOf(f[COMPLETED_WORK]),
});

const repoPath = (project: string, repositoryId: string) =>
  `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}`;

/** The line (new side) a thread on a pull request is on; null for a thread on the whole pull request. */
const lineOf = (context: unknown): number | null => {
  const start = (context as Json | undefined)?.rightFileStart as
    | Json
    | undefined;
  return typeof start?.line === 'number' ? start.line : null;
};
const prPath = (project: string, repositoryId: string) =>
  `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullrequests`;

const PR_STATUSES: readonly RawPr['status'][] = [
  'active',
  'completed',
  'abandoned',
];

/** Azure DevOps answers are not trusted as is: an unknown status reads as active, a missing isDraft as false. */
function toRawPr(data: unknown, path: string): RawPr {
  const d = (data ?? {}) as Json;
  if (typeof d.pullRequestId !== 'number')
    throw new AdoError(
      'http',
      path,
      'Azure DevOps returned a pull request without a pull request id',
    );
  return {
    pullRequestId: d.pullRequestId,
    status: PR_STATUSES.includes(d.status as RawPr['status'])
      ? (d.status as RawPr['status'])
      : 'active',
    isDraft: d.isDraft === true,
  };
}

/** Read and write calls against one Azure DevOps organization. The token provider is called per request so a re-entered PAT takes effect immediately. */
export class AdoClient {
  constructor(
    private readonly organizationUrl: string,
    private readonly token: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly options: { timeoutMs?: number } = {},
  ) {}

  private get timeoutMs(): number {
    return this.options.timeoutMs ?? 15000;
  }

  private unreachable(path: string, e: unknown): AdoError {
    const timedOut =
      e instanceof Error &&
      (e.name === 'TimeoutError' || e.name === 'AbortError');
    return new AdoError(
      'unreachable',
      path,
      timedOut
        ? `Azure DevOps did not answer within ${this.timeoutMs / 1000} s`
        : `Could not reach ${this.organizationUrl}: ${errorMessage(e)}`,
    );
  }

  async verify(
    project: string,
  ): Promise<{ user: string; uniqueName: string | null }> {
    const who = await this.whoAmI();
    await this.request<Json>(
      `/_apis/projects/${encodeURIComponent(project)}?${API}`,
    );
    return who;
  }

  /** Whether anyone can see the project; null when the answer does not say, or says something new. */
  async projectIsPublic(project: string): Promise<boolean | null> {
    const data = await this.request<{ visibility?: unknown }>(
      `/_apis/projects/${encodeURIComponent(project)}?${API}`,
    );
    if (data.visibility === 'public') return true;
    // Only a visibility we know counts as not public.
    return data.visibility === 'private' || data.visibility === 'organization'
      ? false
      : null;
  }

  /** The user the token belongs to, without checking any project. */
  async whoAmI(): Promise<{ user: string; uniqueName: string | null }> {
    const auth = await this.connectionData();
    const user =
      (auth?.providerDisplayName as string | undefined) ?? 'unknown user';
    const account = (
      (auth?.properties as Json | undefined)?.Account as Json | undefined
    )?.$value;
    return {
      user,
      uniqueName: typeof account === 'string' && account ? account : null,
    };
  }

  /** The organization's projects the token can see (needs Project and Team: Read). */
  async projects(): Promise<{ id: string; name: string }[]> {
    const data = await this.request<{
      value?: { id?: unknown; name?: unknown }[];
    }>(`/_apis/projects?$top=1000&${API}`);
    return (data.value ?? []).flatMap((p) =>
      typeof p.id === 'string' && p.id && typeof p.name === 'string' && p.name
        ? [{ id: p.id, name: p.name }]
        : [],
    );
  }

  async currentIteration(
    project: string,
    team?: string,
  ): Promise<SprintIteration | null> {
    return (
      (await this.teamIterations(project, team, '$timeframe=current&'))[0] ??
      null
    );
  }

  /** Every iteration of the team (the project's default team without one), in ADO's order. */
  async iterations(project: string, team?: string): Promise<SprintIteration[]> {
    return this.teamIterations(project, team, '');
  }

  /**
   * The sprints of every team of the project I am a member of, each tagged with its team, by start date. With fewer
   * than two teams, or when my teams cannot be read, the default team's list without team tags. A team whose sprints
   * fail to load is left out; when all fail, the first error is thrown.
   */
  async allIterations(project: string): Promise<SprintIteration[]> {
    const teams = await this.myTeams(project).catch(() => []);
    if (teams.length < 2) return this.iterations(project);
    const results = await Promise.allSettled(
      teams.map((t) => this.iterations(project, t.name)),
    );
    if (results.every((r) => r.status === 'rejected'))
      throw (results[0] as PromiseRejectedResult).reason;
    const seen = new Set<string>();
    const list = results.flatMap((r, n) => {
      if (r.status === 'rejected') return [];
      const team = teams[n];
      return r.value.flatMap((i) => {
        const key = `${team.id}|${i.id}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ ...i, team }];
      });
    });
    return list.sort(
      (a, b) =>
        Number(a.startDate === null) - Number(b.startDate === null) ||
        (a.startDate ?? '').localeCompare(b.startDate ?? '') ||
        a.name.localeCompare(b.name) ||
        a.team.name.localeCompare(b.team.name),
    );
  }

  private async teamIterations(
    project: string,
    team: string | undefined,
    filter: string,
  ): Promise<SprintIteration[]> {
    const scope = teamScope(project, team);
    const data = await this.request<{
      value?: {
        id: string;
        name: string;
        path: string;
        attributes?: {
          startDate?: string | null;
          finishDate?: string | null;
          timeFrame?: unknown;
        };
      }[];
    }>(`/${scope}/_apis/work/teamsettings/iterations?${filter}${API}`);
    return (data.value ?? []).map((i) => {
      const timeframe = i.attributes?.timeFrame;
      return {
        id: i.id,
        path: i.path,
        name: i.name,
        startDate: i.attributes?.startDate ?? null,
        finishDate: i.attributes?.finishDate ?? null,
        ...(timeframe === 'past' ||
        timeframe === 'current' ||
        timeframe === 'future'
          ? { timeframe }
          : {}),
      };
    });
  }

  /** The id of the user the token belongs to. */
  async me(): Promise<string> {
    const id = (await this.connectionData())?.id;
    if (typeof id !== 'string' || !id)
      throw new AdoError(
        'http',
        '/_apis/connectionData',
        'Azure DevOps did not say who the token belongs to',
      );
    return id;
  }

  /** The user the token belongs to, as connectionData describes it. */
  private async connectionData(): Promise<Json | undefined> {
    const data = await this.request<Json>(
      '/_apis/connectionData?api-version=7.1-preview',
    );
    return data.authenticatedUser as Json | undefined;
  }

  /** The project's teams the token's user is a member of. */
  async myTeams(project: string): Promise<{ id: string; name: string }[]> {
    const data = await this.request<{
      value?: { id?: string; name?: string }[];
    }>(
      `/_apis/projects/${encodeURIComponent(project)}/teams?$mine=true&${API}`,
    );
    return (data.value ?? []).flatMap((t) =>
      t.id && t.name ? [{ id: t.id, name: t.name }] : [],
    );
  }

  /**
   * The identity ids of the members of the project's teams: of every team, at most `TEAMS_READ` of them, each read
   * once. A member that is a group counts as the group's id only (its own members are not opened). The bots compare a
   * pull request's author by this id, never by name.
   */
  async teamMemberIds(project: string): Promise<string[]> {
    const teams = await this.request<{ value?: { id?: string }[] }>(
      `/_apis/projects/${encodeURIComponent(project)}/teams?$top=${TEAMS_READ}&${API}`,
    );
    const ids = new Set<string>();
    for (const t of (teams.value ?? []).slice(0, TEAMS_READ)) {
      if (!t.id) continue;
      const members = await this.request<{
        value?: { identity?: { id?: string } }[];
      }>(
        `/_apis/projects/${encodeURIComponent(project)}/teams/${encodeURIComponent(t.id)}/members?$top=1000&${API}`,
      );
      for (const m of members.value ?? [])
        if (m.identity?.id) ids.add(m.identity.id);
    }
    return [...ids];
  }

  /** Ids of open and closed work items assigned to me in any of the iteration paths, at most 200. */
  async assignedInIterations(
    project: string,
    paths: string[],
  ): Promise<number[]> {
    if (paths.length === 0) return [];
    const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me AND [System.IterationPath] IN (${paths.map(wiqlString).join(', ')}) ORDER BY [System.Id]`;
    return (await this.wiqlIds(project, query)).slice(0, BATCH);
  }

  /** Ids of the work items a WIQL query matches, in the query's order. */
  private async wiqlIds(
    project: string,
    query: string,
    opts: {
      /** Dates in the query carry a time; Azure DevOps refuses one without this. */
      timePrecision?: boolean;
      /** The most ids wanted. Without it Azure DevOps refuses a query that matches more than 20 000 items. */
      top?: number;
    } = {},
  ): Promise<number[]> {
    const params = `${opts.timePrecision ? 'timePrecision=true&' : ''}${opts.top ? `$top=${opts.top}&` : ''}`;
    const result = await this.send<{ workItems?: { id: number }[] }>(
      'POST',
      `/${encodeURIComponent(project)}/_apis/wit/wiql?${params}${API}`,
      { query },
    );
    return (result.workItems ?? []).map((w) => w.id);
  }

  /** Active pull requests in the project where the identity is a reviewer, or that it created. */
  async activePullRequests(
    project: string,
    criteria: { reviewerId: string } | { creatorId: string },
  ): Promise<RawHomePr[]> {
    const filter =
      'reviewerId' in criteria
        ? `searchCriteria.reviewerId=${encodeURIComponent(criteria.reviewerId)}`
        : `searchCriteria.creatorId=${encodeURIComponent(criteria.creatorId)}`;
    const data = await this.request<{ value?: RawHomePr[] }>(
      `/${encodeURIComponent(project)}/_apis/git/pullrequests?${filter}&searchCriteria.status=active&$top=100&${API}`,
      {},
      { code: true },
    );
    return data.value ?? [];
  }

  /**
   * The sprint backlog of the team (the project's default team without one), in backlog order: top-level entries have no source, children
   * name their parent. Verified live (2026-10-15): after reordering through `iterations/{id}/workitemsorder`, this
   * API returns items by their new StackRank, not by id, so no client-side sort is needed.
   */
  async iterationWorkItems(
    project: string,
    iterationId: string,
    team?: string,
  ): Promise<SprintRelation[]> {
    const scope = teamScope(project, team);
    const data = await this.request<{ workItemRelations?: SprintRelation[] }>(
      `/${scope}/_apis/work/teamsettings/iterations/${encodeURIComponent(iterationId)}/workitems?${API}`,
    );
    return (data.workItemRelations ?? []).filter(
      (r) => typeof r?.target?.id === 'number',
    );
  }

  /**
   * A sprint as grid rows: the one with `iterationId` among the team's sprints (the default team's without one), else
   * the default team's current one. No iteration when the project has no current sprint or the chosen one is gone.
   */
  async sprint(
    project: string,
    iterationId?: string,
    team?: string,
  ): Promise<Sprint> {
    const scope = iterationId ? team : undefined;
    const iteration = iterationId
      ? ((await this.iterations(project, scope)).find(
          (i) => i.id === iterationId,
        ) ?? null)
      : await this.currentIteration(project);
    if (!iteration) return { iteration: null, rows: [] };
    const relations = await this.iterationWorkItems(
      project,
      iteration.id,
      scope,
    );
    const ids = [...new Set(relations.map((r) => r.target.id))];
    const items = await this.workItems(project, ids);
    return { iteration, rows: buildSprintTree(relations, items) };
  }

  /** Work items by id with the picker's fields plus the estimate fields, in chunks of 200. Unreadable ids are left out. */
  async workItems(project: string, ids: number[]): Promise<SprintItem[]> {
    const items = await this.fetchWorkItems(ids, [
      ...FIELDS,
      ...ESTIMATE_FIELDS,
    ]);
    return items.map((w) => ({
      ...this.summary(project, w),
      ...estimatesOf(w.fields),
    }));
  }

  /** Work items by id with the given fields, in chunks of 200 and in the order of `ids`. Unreadable ids are left out. */
  private async fetchWorkItems(
    ids: number[],
    fields: string[],
  ): Promise<RawWorkItem[]> {
    const out: RawWorkItem[] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const chunk = ids.slice(i, i + BATCH);
      const batch = await this.request<{ value?: (RawWorkItem | null)[] }>(
        `/_apis/wit/workitems?ids=${chunk.join(',')}&fields=${fields.join(',')}&errorPolicy=omit&${API}`,
      );
      const byId = new Map(
        (batch.value ?? []).flatMap((w) => (w ? [[w.id, w] as const] : [])),
      );
      for (const id of chunk) {
        const w = byId.get(id);
        if (w) out.push(w);
      }
    }
    return out;
  }

  private summary(project: string, w: RawWorkItem): WorkItemSummary {
    const f = w.fields;
    const assigned = f['System.AssignedTo'] as Json | string | undefined;
    const html = ((w._links as Json | undefined)?.html as Json | undefined)
      ?.href as string | undefined;
    return {
      id: String(w.id),
      type: String(f['System.WorkItemType'] ?? ''),
      title: String(f['System.Title'] ?? ''),
      state: String(f['System.State'] ?? ''),
      areaPath: String(f['System.AreaPath'] ?? ''),
      iterationPath: String(f['System.IterationPath'] ?? ''),
      assignedTo:
        typeof assigned === 'string'
          ? assigned
          : ((assigned?.displayName as string | undefined) ?? null),
      url:
        html ??
        `${this.organizationUrl}/${encodeURIComponent(project)}/_workitems/edit/${w.id}`,
      // Every query here is scoped to the project (`[System.TeamProject] = @project`).
      project,
      tags: parseTags(f['System.Tags']),
    };
  }

  async searchWorkItems(opts: {
    project: string;
    scope: 'sprint' | 'mine';
    text: string;
    iterationPath: string | null;
  }): Promise<WorkItemSummary[]> {
    const ids = (await this.wiqlIds(opts.project, buildWiql(opts))).slice(
      0,
      MAX_RESULTS,
    );
    const items = await this.fetchWorkItems(ids, FIELDS);
    return items.map((w) => this.summary(opts.project, w));
  }

  /** The project's enabled work item types as the API lists them. */
  private async rawWorkItemTypes(project: string): Promise<RawWorkItemType[]> {
    const data = await this.request<{ value?: RawWorkItemType[] }>(
      `/${encodeURIComponent(project)}/_apis/wit/workitemtypes?${API}`,
    );
    return (data.value ?? []).filter((t) => !t.isDisabled);
  }

  /** The enabled work item types with their color, icon URL and states (from the list, or per type when the list leaves them out). */
  async workItemTypes(project: string): Promise<AdoTypeMeta[]> {
    const types = await this.rawWorkItemTypes(project);
    const states = (raw: RawState[]): AdoStateMeta[] =>
      raw.flatMap((st) =>
        st.name
          ? [
              {
                name: st.name,
                color: hexColor(st.color),
                category: st.category ?? null,
              },
            ]
          : [],
      );
    return Promise.all(
      types.map(async (t) => ({
        name: t.name,
        color: hexColor(t.color),
        iconUrl: t.icon?.url ?? null,
        states: t.states
          ? states(t.states)
          : await this.rawStates(project, t.name)
              .then(states)
              .catch(() => []),
      })),
    );
  }

  /**
   * Downloads a type icon (SVG or PNG, at most 256 KB) and returns it as a data URL, or null. The PAT goes only to
   * URLs under the organization itself (`dev.azure.com/<org>/...`, or the whole `<org>.visualstudio.com` host);
   * a refused or failed authenticated fetch is retried without it, as ADO serves the icons anonymously too.
   */
  async iconDataUrl(iconUrl: string): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(iconUrl);
    } catch {
      return null;
    }
    const org = new URL(this.organizationUrl);
    const orgPath = org.pathname.replace(/\/+$/, '');
    const ownOrg =
      url.host === org.host &&
      url.protocol === org.protocol &&
      (orgPath === '' || url.pathname.startsWith(`${orgPath}/`));
    if (url.protocol !== 'https:' && !ownOrg) return null;
    const get = async (auth: boolean): Promise<string | null> => {
      const abort = new AbortController();
      try {
        const headers: Record<string, string> = {
          accept: 'image/svg+xml, image/png',
        };
        if (auth) headers.authorization = await this.authHeader();
        const res = await this.fetchImpl(url.href, {
          signal: AbortSignal.any([
            abort.signal,
            AbortSignal.timeout(this.timeoutMs),
          ]),
          // Never carry the PAT along a redirect.
          redirect: auth ? 'manual' : 'follow',
          headers,
        });
        const type = (res.headers.get('content-type') ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const declared = Number(res.headers.get('content-length') ?? 0);
        if (
          !res.ok ||
          !ICON_TYPES.has(type) ||
          !res.body ||
          declared > MAX_ICON_BYTES
        ) {
          abort.abort();
          return null;
        }
        const chunks: Uint8Array[] = [];
        let size = 0;
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_ICON_BYTES) {
            abort.abort();
            await reader.cancel().catch(() => undefined);
            return null;
          }
          chunks.push(value);
        }
        if (size === 0) return null;
        return `data:${type};base64,${Buffer.concat(chunks).toString('base64')}`;
      } catch {
        abort.abort();
        return null;
      }
    };
    return (ownOrg ? await get(true) : null) ?? get(false);
  }

  /** A work item of the project as a bot needs it; null when it is gone, moved to another project, or cannot be read as one. */
  async workItemForBot(project: string, id: number): Promise<BotItem | null> {
    try {
      const item = botItem(
        await this.request<{ id?: unknown; rev?: unknown; fields?: Json }>(
          `/_apis/wit/workitems/${id}?fields=${BOT_FIELDS.join(',')}&${API}`,
        ),
      );
      return item && sameProject(item.project, project) ? item : null;
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return null;
      throw e;
    }
  }

  /**
   * Replaces a work item's tags, but only while its revision is still `rev`: this is how one computer
   * among several claims an item. `moved` when someone changed the item first (Azure DevOps answers 412
   * to the failed revision test), `gone` when the item no longer exists. Anything else throws.
   */
  async updateWorkItemTags(
    id: number,
    rev: number,
    tags: string[],
  ): Promise<'ok' | 'moved' | 'gone'> {
    try {
      await this.send<Json>(
        'PATCH',
        `/_apis/wit/workitems/${id}?${API}`,
        [
          { op: 'test', path: '/rev', value: rev },
          // `replace`, never `add`: on the real Azure DevOps `add` only ever adds tags to the ones that are there
          // (seen 2026-12-05: `keep; triaged` added over `keep; triaging` left `triaging` on, and an empty value
          // changed nothing), so a claim never came off. `replace` also works on an item without tags.
          {
            op: 'replace',
            path: '/fields/System.Tags',
            value: formatTags(tags),
          },
        ],
        { write: true },
        'application/json-patch+json',
      );
      return 'ok';
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return 'gone';
      // VS403351 is the failed revision test; no other 412 means a lost claim. The loser of two patches sent at
      // the same moment is told 409 TF26071 instead (seen on the real Azure DevOps, 2026-12-05).
      if (
        e instanceof AdoError &&
        ((e.status === 412 && e.message.includes('VS403351')) ||
          (e.status === 409 && e.message.includes('TF26071')))
      )
        return 'moved';
      throw e;
    }
  }

  /** Bot items by id in the order of `ids`, those of another project left out. */
  private async botItems(project: string, ids: number[]): Promise<BotItem[]> {
    const raw = (await this.fetchWorkItems(ids, BOT_FIELDS)) as {
      id?: unknown;
      rev?: unknown;
      fields?: Json;
    }[];
    return raw.flatMap((w) => {
      const item = botItem(w);
      return item && sameProject(item.project, project) ? [item] : [];
    });
  }

  /** New, open items of the project created since `sinceIso` that no bot has touched: oldest first, at most 20. */
  async botCandidates(
    project: string,
    sinceIso: string,
    excludeIds: number[] = [],
    /** The bot's three tags; BOT_TAGS's when left out. */
    tags: KindTags = BOT_TAGS,
  ): Promise<BotItem[]> {
    const ids = await this.wiqlIds(
      project,
      buildBotLookWiql(sinceIso, excludeIds, tags),
      { timePrecision: true, top: BOT_LOOK },
    );
    const items = await this.botItems(project, ids.slice(0, BOT_LOOK));
    // The query and the read are two moments; a tag may have landed in between.
    return items.filter(
      (i) =>
        !hasTag(i.tags, tags.done) &&
        !hasTag(i.tags, tags.claim) &&
        !hasTag(i.tags, tags.failed),
    );
  }

  /** Open items of the project with every tag of `all` and none of `none`: oldest first, at most 100. */
  async taggedItems(
    project: string,
    o: { all: string[]; none: string[]; createdSince: string },
    excludeIds: number[] = [],
  ): Promise<BotItem[]> {
    const ids = await this.wiqlIds(project, buildTaggedWiql(o, excludeIds), {
      timePrecision: true,
      top: TAGGED_MAX,
    });
    const items = await this.botItems(project, ids.slice(0, TAGGED_MAX));
    // The query and the read are two moments; a tag may have landed or gone in between.
    return items.filter((i) => carriesTags(i.tags, o));
  }

  /** Items a computer claimed and has not touched since `olderThanIso`: the longest untouched first, at most 20. */
  async staleBotClaims(
    project: string,
    sinceIso: string,
    olderThanIso: string,
    tags: KindTags = BOT_TAGS,
  ): Promise<BotItem[]> {
    const mark = strictTime(olderThanIso).getTime();
    const ids = await this.wiqlIds(
      project,
      buildStaleClaimWiql(sinceIso, tags),
      {
        timePrecision: true,
        top: BOT_LOOK,
      },
    );
    const items = await this.botItems(project, ids.slice(0, BOT_LOOK));
    return items.filter(
      (i) =>
        hasTag(i.tags, tags.claim) && new Date(i.changedDate).getTime() < mark,
    );
  }

  /** Closed items of the project the Brain keeper has not touched, closed since `sinceIso`: oldest closed first, at most 20. */
  async keeperCandidates(
    project: string,
    sinceIso: string,
    excludeIds: number[] = [],
    /** The bot's three tags; KEEPER_TAGS's when left out. */
    tags: KindTags = KEEPER_TAGS,
  ): Promise<BotItem[]> {
    const ids = await this.wiqlIds(
      project,
      buildKeeperLookWiql(sinceIso, excludeIds, tags),
      { timePrecision: true, top: BOT_LOOK },
    );
    const items = await this.botItems(project, ids.slice(0, BOT_LOOK));
    // The query and the read are two moments; a tag may have landed in between.
    return items.filter(
      (i) =>
        i.closedDate !== null &&
        !hasTag(i.tags, tags.done) &&
        !hasTag(i.tags, tags.claim) &&
        !hasTag(i.tags, tags.failed),
    );
  }

  /** Closed items a computer's keeper claimed and has not touched since `olderThanIso`; at most 20. */
  async staleKeeperClaims(
    project: string,
    sinceIso: string,
    olderThanIso: string,
    tags: KindTags = KEEPER_TAGS,
  ): Promise<BotItem[]> {
    const mark = strictTime(olderThanIso).getTime();
    const ids = await this.wiqlIds(
      project,
      buildStaleKeeperClaimWiql(sinceIso, tags),
      { timePrecision: true, top: BOT_LOOK },
    );
    const items = await this.botItems(project, ids.slice(0, BOT_LOOK));
    return items.filter(
      (i) =>
        hasTag(i.tags, tags.claim) && new Date(i.changedDate).getTime() < mark,
    );
  }

  /**
   * The pull requests linked to a work item, each once, in the order of the item's links. One that is gone is left
   * out; any other failure throws, so "could not read" is never taken for "has none".
   */
  async itemPullRequests(
    project: string,
    id: number,
  ): Promise<ItemPullRequest[]> {
    let item: {
      fields?: Json;
      relations?: { rel?: unknown; url?: unknown }[];
    };
    try {
      item = await this.request(
        `/_apis/wit/workitems/${id}?$expand=relations&${API}`,
      );
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return [];
      throw e;
    }
    if (
      !sameProject(String(item.fields?.['System.TeamProject'] ?? ''), project)
    )
      return [];
    const seen = new Set<string>();
    const out: ItemPullRequest[] = [];
    for (const r of item.relations ?? []) {
      const m = PR_LINK.exec(typeof r.url === 'string' ? r.url : '');
      if (r.rel !== 'ArtifactLink' || !m) continue;
      const [, projectId, repoId, prId] = m;
      const key = `${repoId.toLowerCase()}/${prId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let pr: Json;
      try {
        pr = await this.request<Json>(
          `${prPath(projectId, repoId)}/${prId}?${API}`,
          {},
          { code: true },
        );
      } catch (e) {
        if (e instanceof AdoError && e.kind === 'not-found') continue;
        throw e;
      }
      const repo = pr.repository as { name?: unknown } | undefined;
      out.push({
        id: Number(prId),
        repo: typeof repo?.name === 'string' ? repo.name : '',
        repoId,
        title: typeof pr.title === 'string' ? pr.title : '',
        description: typeof pr.description === 'string' ? pr.description : '',
        merged: pr.status === 'completed',
        closedDate: typeof pr.closedDate === 'string' ? pr.closedDate : null,
        base: commitOf(pr.lastMergeTargetCommit),
        head: pr.status === 'completed' ? commitOf(pr.lastMergeCommit) : null,
      });
    }
    return out;
  }

  /** The project's most recently changed work items, open or closed, newest first; at most 200. */
  async recentWorkItems(project: string, top: number): Promise<BotItem[]> {
    const n = Math.max(0, Math.min(Math.floor(top), BATCH));
    if (n === 0) return [];
    const ids = await this.wiqlIds(
      project,
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
      { top: n },
    );
    return this.botItems(project, ids.slice(0, n));
  }

  /**
   * The newest 200 comments of a work item, oldest first; none when they cannot be read, unless `strict`: a bot
   * decides from them whether its comment is already there, and must not take "could not read" for "none".
   */
  async workItemComments(
    project: string,
    id: number,
    opts: { strict?: boolean } = {},
  ): Promise<{ author: string; createdDate: string; text: string }[]> {
    try {
      const c = await this.request<{
        comments?: {
          text?: unknown;
          createdBy?: { displayName?: unknown };
          createdDate?: unknown;
        }[];
      }>(
        `/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments?format=markdown&order=desc&$top=200&api-version=7.1-preview.4`,
      );
      return (c.comments ?? [])
        .flatMap((x) =>
          typeof x.text === 'string'
            ? [
                {
                  author: String(x.createdBy?.displayName ?? 'Someone'),
                  createdDate: String(x.createdDate ?? ''),
                  text: x.text,
                },
              ]
            : [],
        )
        .reverse();
    } catch (e) {
      if (opts.strict) throw e;
      return [];
    }
  }

  async addComment(
    project: string,
    id: number,
    markdown: string,
  ): Promise<{ id: number }> {
    const data = await this.send<{ id: number }>(
      'POST',
      `/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments?format=markdown&api-version=7.1-preview.4`,
      { text: markdown },
      { write: true },
    );
    return { id: data.id };
  }

  /**
   * Every field, the linked work items and the newest 200 comments (oldest first) of a work item, for task.md.
   * A failing comments call leaves the comments out rather than failing the whole read.
   */
  async workItemDetails(id: number): Promise<WorkItemDetails> {
    const data = await this.request<{
      fields?: Json;
      relations?: { url?: string; attributes?: { name?: unknown } }[];
      _links?: { html?: { href?: unknown } };
    }>(`/_apis/wit/workitems/${id}?$expand=all&${API}`);
    const fields = data.fields ?? {};
    const href = data._links?.html?.href;
    const links = (data.relations ?? []).flatMap((r) => {
      const linked = /\/workItems\/(\d+)$/i.exec(r.url ?? '');
      const name = r.attributes?.name;
      return linked && typeof name === 'string'
        ? [{ name, id: linked[1] }]
        : [];
    });
    const project = fields['System.TeamProject'];
    let comments: WorkItemDetails['comments'] = [];
    if (typeof project === 'string' && project)
      try {
        const c = await this.request<{
          comments?: {
            text?: unknown;
            format?: unknown;
            createdBy?: { displayName?: unknown };
            createdDate?: unknown;
          }[];
        }>(
          `/${encodeURIComponent(project)}/_apis/wit/workItems/${id}/comments?format=markdown&order=desc&$top=200&api-version=7.1-preview.4`,
        );
        comments = (c.comments ?? [])
          .flatMap((x) =>
            typeof x.text === 'string'
              ? [
                  {
                    author: String(x.createdBy?.displayName ?? 'Someone'),
                    createdDate: String(x.createdDate ?? ''),
                    text: x.text,
                    html: x.format !== 'markdown',
                  },
                ]
              : [],
          )
          .reverse();
      } catch {
        comments = [];
      }
    return {
      fields,
      url: typeof href === 'string' ? href : null,
      links,
      comments,
    };
  }

  /** Type and estimate fields (hours, null when unset) of a work item. */
  async workItemEstimate(id: number): Promise<{
    type: string;
    originalEstimate: number | null;
    remainingWork: number | null;
    completedWork: number | null;
  }> {
    const data = await this.request<{ fields?: Json }>(
      `/_apis/wit/workitems/${id}?fields=${['System.WorkItemType', ...ESTIMATE_FIELDS].join(',')}&${API}`,
    );
    const f = data.fields ?? {};
    return { type: String(f['System.WorkItemType'] ?? ''), ...estimatesOf(f) };
  }

  /** Type, state and assignee (unique name, else display name) of a work item. */
  async workItemForStart(
    id: number,
  ): Promise<{ type: string; state: string; assignedTo: string | null }> {
    const data = await this.request<{ fields?: Json }>(
      `/_apis/wit/workitems/${id}?fields=System.WorkItemType,System.State,System.AssignedTo&${API}`,
    );
    const f = data.fields ?? {};
    const a = f['System.AssignedTo'] as Json | string | undefined;
    const name =
      typeof a === 'string' ? a : (a?.uniqueName ?? a?.displayName ?? null);
    return {
      type: String(f['System.WorkItemType'] ?? ''),
      state: String(f['System.State'] ?? ''),
      assignedTo: typeof name === 'string' && name ? name : null,
    };
  }

  async typeStates(
    project: string,
    type: string,
  ): Promise<{ name: string; category: string | null }[]> {
    return (await this.rawStates(project, type)).flatMap((s) =>
      s.name ? [{ name: s.name, category: s.category ?? null }] : [],
    );
  }

  private async rawStates(project: string, type: string): Promise<RawState[]> {
    const data = await this.request<{ value?: RawState[] }>(
      `/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}/states?${API}`,
    );
    return data.value ?? [];
  }

  private async rawFields(project: string, type: string): Promise<RawField[]> {
    const { value } = await this.request<{ value?: RawField[] }>(
      `/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}/fields?$expand=all&${API}`,
    );
    return value ?? [];
  }

  /**
   * What a new item of this type can be given beside its title and text. A field that is asked for only in some cases
   * (a rule of the process) does not say so here: Azure DevOps names it when it refuses the item.
   */
  async itemFields(project: string, type: string): Promise<ItemField[]> {
    return askable(await this.rawFields(project, type)).map((f) => ({
      id: f.referenceName,
      name: f.name ?? f.referenceName,
      required: f.alwaysRequired === true && (f.defaultValue ?? '') === '',
      values: (f.allowedValues ?? []).map(String),
    }));
  }

  /** Makes a work item; its text goes where the form of its type shows it, which for most bugs is Repro Steps. */
  async createWorkItem(
    project: string,
    o: {
      title: string;
      text: string;
      type: string;
      fields?: Record<string, string>;
    },
  ): Promise<{ id: number }> {
    const wit = `/${encodeURIComponent(project)}/_apis/wit`;
    const type = encodeURIComponent(o.type);
    const raw = await this.rawFields(project, o.type);
    const field = textField(raw);
    const more = askable(raw).flatMap(({ referenceName: id }) =>
      o.fields?.[id]
        ? [{ op: 'add', path: `/fields/${id}`, value: o.fields[id] }]
        : [],
    );
    const { id } = await this.send<{ id: number }>(
      'POST',
      `${wit}/workitems/$${type}?${API}`,
      [
        { op: 'add', path: '/fields/System.Title', value: o.title },
        { op: 'add', path: `/fields/${field}`, value: asHtml(o.text) },
        ...more,
      ],
      { write: true },
      'application/json-patch+json',
    );
    return { id };
  }

  async updateWorkItem(
    id: number,
    change: {
      state?: string;
      assignedTo?: string;
      unassign?: string;
      rev?: number;
    },
  ): Promise<void> {
    const ops = [
      ...(change.state
        ? [{ op: 'add', path: '/fields/System.State', value: change.state }]
        : []),
      ...(change.assignedTo
        ? [
            {
              op: 'add',
              path: '/fields/System.AssignedTo',
              value: change.assignedTo,
            },
          ]
        : []),
      // The item has one assignee; `rev` keeps this off one that was given to somebody else since.
      ...(change.unassign
        ? [{ op: 'add', path: '/fields/System.AssignedTo', value: '' }]
        : []),
    ];
    if (ops.length === 0) return;
    await this.send<Json>(
      'PATCH',
      `/_apis/wit/workitems/${id}?${API}`,
      [
        ...(change.rev !== undefined
          ? [{ op: 'test', path: '/rev', value: change.rev }]
          : []),
        ...ops,
      ],
      { write: true },
      'application/json-patch+json',
    );
  }

  async repositoryId(project: string, repo: string): Promise<string> {
    const data = await this.request<{ id: string }>(
      `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo)}?${API}`,
      {},
      { code: true },
    );
    return data.id;
  }

  /** A project's id: Azure DevOps refuses a repository whose body names the project by anything else. */
  async projectId(project: string): Promise<string> {
    if (GUID.test(project)) return project;
    const data = await this.request<{ id?: unknown }>(
      `/_apis/projects/${encodeURIComponent(project)}?${API}`,
    );
    if (typeof data.id !== 'string' || !GUID.test(data.id))
      throw new AdoError(
        'not-found',
        `/_apis/projects/${project}`,
        `Azure DevOps did not give the id of ${project}`,
      );
    return data.id;
  }

  /**
   * Creates a Git repository in `project`, its name or its id. Azure DevOps wants the id in the body (a name there
   * fails with 400 "project ID in the URI does not match"), so a name is looked up first.
   */
  async createRepository(
    project: string,
    name: string,
  ): Promise<{ id: string; remoteUrl: string }> {
    const id = await this.projectId(project);
    try {
      const data = await this.send<{ id: string; remoteUrl: string }>(
        'POST',
        `/${encodeURIComponent(id)}/_apis/git/repositories?${API}`,
        { name, project: { id } },
        { write: true, code: true },
      );
      return { id: data.id, remoteUrl: data.remoteUrl };
    } catch (e) {
      if (e instanceof AdoError && e.status === 409)
        throw new AdoError(
          'conflict',
          e.path,
          `A repo with that name already exists in ${project}`,
          409,
        );
      throw e;
    }
  }

  async repositories(project: string): Promise<
    {
      id: string;
      name: string;
      remoteUrl: string;
      defaultBranch: string | null;
    }[]
  > {
    const data = await this.request<{
      value: {
        id: string;
        name: string;
        remoteUrl: string;
        defaultBranch?: string;
      }[];
    }>(
      `/${encodeURIComponent(project)}/_apis/git/repositories?${API}`,
      {},
      { code: true },
    );
    return data.value.map((r) => ({
      id: r.id,
      name: r.name,
      remoteUrl: r.remoteUrl,
      defaultBranch: r.defaultBranch ?? null,
    }));
  }

  async repositoryById(id: string): Promise<{
    id: string;
    name: string;
    remoteUrl: string;
    project: string;
    defaultBranch: string | null;
  }> {
    const r = await this.request<{
      id: string;
      name: string;
      remoteUrl: string;
      project: { name: string };
      defaultBranch?: string;
    }>(
      `/_apis/git/repositories/${encodeURIComponent(id)}?${API}`,
      {},
      { code: true },
    );
    return {
      id: r.id,
      name: r.name,
      remoteUrl: r.remoteUrl,
      project: r.project.name,
      defaultBranch: r.defaultBranch ?? null,
    };
  }

  /** A file's text on the default branch, or null when the file (or the whole branch of an empty repo) is not there. */
  async itemText(
    project: string,
    repositoryId: string,
    path: string,
  ): Promise<string | null> {
    try {
      const data = await this.request<{ content?: string }>(
        `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/items?path=${encodeURIComponent(path)}&includeContent=true&${API}`,
        {},
        { code: true },
      );
      return data.content ?? null;
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return null;
      throw e;
    }
  }

  async wikis(project: string): Promise<AdoWiki[]> {
    const base = `/${encodeURIComponent(project)}/_apis`;
    const list = await this.request<{
      value: {
        id: string;
        name: string;
        type: AdoWiki['type'];
        repositoryId: string;
        mappedPath?: string;
        versions?: { version: string }[];
      }[];
    }>(`${base}/wiki/wikis?${API}`);
    const out: AdoWiki[] = [];
    for (const w of list.value ?? []) {
      let gitUrl: string;
      try {
        const repo = await this.request<{ remoteUrl: string }>(
          `${base}/git/repositories/${encodeURIComponent(w.repositoryId)}?${API}`,
          {},
          { code: true },
        );
        gitUrl = repo.remoteUrl;
      } catch (e) {
        if (
          e instanceof AdoError &&
          (e.kind === 'not-found' || e.kind === 'http')
        )
          continue;
        throw e;
      }
      out.push({
        id: w.id,
        name: w.name,
        type: w.type,
        repositoryId: w.repositoryId,
        version:
          w.versions?.[0]?.version ??
          (w.type === 'projectWiki' ? 'wikiMaster' : 'main'),
        mappedPath: w.mappedPath ?? '/',
        gitUrl,
      });
    }
    return out;
  }

  async wikiPages(project: string, wikiId: string): Promise<AdoWikiPage[]> {
    const root = await this.request<RawWikiPage>(
      `/${encodeURIComponent(project)}/_apis/wiki/wikis/${encodeURIComponent(wikiId)}/pages?path=/&recursionLevel=full&${API}`,
    );
    const out: AdoWikiPage[] = [];
    const walk = (pages: RawWikiPage[] | undefined) => {
      for (const p of pages ?? []) {
        out.push({
          path: p.path,
          gitItemPath: p.gitItemPath,
          isParent: p.isParentPage === true,
        });
        walk(p.subPages);
      }
    };
    walk(root.subPages);
    return out;
  }

  async findActivePullRequest(
    project: string,
    repositoryId: string,
    branch: string,
  ): Promise<RawPr | null> {
    const path = prPath(project, repositoryId);
    const data = await this.request<{ value?: unknown[] }>(
      `${path}?searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}&searchCriteria.status=active&${API}`,
      {},
      { code: true },
    );
    const first = (data.value ?? [])[0];
    return first === undefined ? null : toRawPr(first, path);
  }

  async pullRequestsForBranch(
    project: string,
    repositoryId: string,
    branch: string,
  ): Promise<RawPrDetail[]> {
    const path = prPath(project, repositoryId);
    const data = await this.request<{ value?: Json[] }>(
      `${path}?searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}&searchCriteria.status=all&${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).map((d) =>
      this.toRawPrDetail(d, path, project, repositoryId),
    );
  }

  /** One pull request with its author and its reviewers' votes. */
  async pullRequestDetail(
    project: string,
    repositoryId: string,
    id: number,
  ): Promise<RawPrDetail> {
    const path = `${prPath(project, repositoryId)}/${id}`;
    const data = await this.request<unknown>(
      `${path}?${API}`,
      {},
      { code: true },
    );
    return this.toRawPrDetail(data, path, project, repositoryId);
  }

  private toRawPrDetail(
    data: unknown,
    path: string,
    project: string,
    repositoryId: string,
  ): RawPrDetail {
    const d = (data ?? {}) as Json;
    const base = toRawPr(data, path);
    const web = ((d._links as Json | undefined)?.web as Json | undefined)?.href;
    const reviewers = Array.isArray(d.reviewers) ? (d.reviewers as Json[]) : [];
    return {
      ...base,
      creationDate: str(d.creationDate) ?? '',
      closedDate: str(d.closedDate),
      mergeStatus: str(d.mergeStatus),
      projectId:
        str(
          ((d.repository as Json | undefined)?.project as Json | undefined)?.id,
        ) ?? '',
      createdById: str((d.createdBy as Json | undefined)?.id),
      ...(str((d.closedBy as Json | undefined)?.id) !== null &&
      !serviceOf(d.closedBy).isService
        ? { closedByPerson: true as const }
        : {}),
      webUrl:
        str(web) ??
        prWebUrl(
          this.organizationUrl,
          project,
          str((d.repository as Json | undefined)?.name) ?? repositoryId,
          base.pullRequestId,
        ),
      reviewers: reviewers.flatMap((r) =>
        typeof r.id === 'string'
          ? [
              {
                id: r.id,
                vote: typeof r.vote === 'number' ? r.vote : 0,
                isContainer: r.isContainer === true,
                ...serviceOf(r),
              },
            ]
          : [],
      ),
    };
  }

  /** The project's open pull requests that are not drafts, newest first, at most 100. */
  async openPullRequests(project: string): Promise<BotPr[]> {
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/git/pullrequests?searchCriteria.status=active&$top=100&${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((d) =>
      d.isDraft === true ? [] : this.botPr(project, d),
    );
  }

  /** The project's pull requests completed or abandoned since `since`, newest first, at most 50. */
  async closedPullRequests(project: string, since: string): Promise<BotPr[]> {
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/git/pullrequests?searchCriteria.status=all&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(since)}&$top=50&${API}`,
      {},
      { code: true },
    );
    // Checked here too: an older server that ignores the time range answers with any pull request.
    return (data.value ?? []).flatMap((d) =>
      this.botPr(project, d).filter(
        (p) => p.closedAt !== undefined && p.closedAt >= since,
      ),
    );
  }

  /** One pull request of the project by its number, whatever its state; null when there is none. */
  async botPullRequest(project: string, prId: number): Promise<BotPr | null> {
    try {
      const d = await this.request<Json>(
        `/${encodeURIComponent(project)}/_apis/git/pullrequests/${prId}?${API}`,
        {},
        { code: true },
      );
      return this.botPr(project, d)[0] ?? null;
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return null;
      throw e;
    }
  }

  private botPr(project: string, d: Json): BotPr[] {
    const branch = (v: unknown) => (str(v) ?? '').replace(/^refs\/heads\//, '');
    const repo = (d.repository ?? {}) as Json;
    const repoId = str(repo.id);
    if (typeof d.pullRequestId !== 'number' || !repoId) return [];
    const name = str(repo.name) ?? repoId;
    const closed = str(d.closedDate);
    return [
      {
        id: d.pullRequestId,
        repo: name,
        repoId,
        keyRepo: null,
        title: str(d.title) ?? '',
        description: str(d.description) ?? '',
        author: str((d.createdBy as Json | undefined)?.displayName) ?? '',
        source: branch(d.sourceRefName),
        target: branch(d.targetRefName),
        isDraft: d.isDraft === true,
        createdAt: str(d.creationDate) ?? '',
        head: commitOf(d.lastMergeSourceCommit),
        ...(closed && str(d.status) !== 'active' ? { closedAt: closed } : {}),
        ...(str(d.status) === 'completed'
          ? {
              merged: {
                commit: commitOf(d.lastMergeCommit),
                onto: commitOf(d.lastMergeTargetCommit),
              },
            }
          : {}),
        url: prWebUrl(this.organizationUrl, project, name, d.pullRequestId),
      },
    ];
  }

  /** One page of a wiki with its text and ETag; null when the wiki has no page there. */
  async wikiPage(
    project: string,
    wikiId: string,
    path: string,
  ): Promise<BotWikiPage | null> {
    let etag = '';
    try {
      const page = await this.request<Json>(
        `${wikiPagesUrl(project, wikiId)}?path=${encodeURIComponent(path)}&includeContent=true&${API}`,
        {},
        { wiki: true, headers: (h) => (etag = h.get('etag') ?? '') },
      );
      return {
        path: str(page.path) ?? path,
        content: str(page.content) ?? '',
        etag,
        url: str(page.remoteUrl) ?? null,
      };
    } catch (e) {
      if (e instanceof AdoError && e.kind === 'not-found') return null;
      throw e;
    }
  }

  /**
   * Saves a wiki page: over the text `etag` names, or as a new page when `etag` is null. `changed`: the page is no
   * longer that text (someone saved it meanwhile), or a page is already there where a new one was to be made;
   * nothing was written. Azure DevOps answers a save on an older text with 412, and with 400 when two saves land
   * at once; of saves that land at once more than one may be taken (`tools/ado/wiki-facts-check.mjs`, 2026-12-16),
   * so this is no lock: one writer per page is the caller's to see to.
   */
  async saveWikiPage(
    project: string,
    wikiId: string,
    path: string,
    content: string,
    o: { etag: string | null; comment: string },
  ): Promise<{ saved: true; url: string | null } | { saved: false }> {
    try {
      const page = await this.request<Json>(
        `${wikiPagesUrl(project, wikiId)}?path=${encodeURIComponent(path)}&comment=${encodeURIComponent(o.comment.slice(0, 300))}&${API}`,
        {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            ...(o.etag ? { 'if-match': o.etag } : {}),
          },
          body: JSON.stringify({ content }),
        },
        { wiki: true, write: true },
      );
      return { saved: true, url: str(page.remoteUrl) ?? null };
    } catch (e) {
      if (
        e instanceof AdoError &&
        e.kind === 'http' &&
        (e.status === 412 ||
          e.status === 409 ||
          (e.status === 400 && o.etag !== null) ||
          (o.etag === null && /already exists/i.test(e.message)))
      )
        return { saved: false };
      throw e;
    }
  }

  /** A pull request's pushed versions (iterations), oldest first. */
  async pullRequestVersions(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<BotPrVersion[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/iterations?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((i) =>
      typeof i.id === 'number'
        ? [
            {
              id: i.id,
              createdAt: str(i.createdDate) ?? '',
              head: commitOf(i.sourceRefCommit),
              base: commitOf(i.commonRefCommit),
            },
          ]
        : [],
    );
  }

  /** The ids of the work items a pull request is linked to. */
  async pullRequestWorkItems(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<number[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/workitems?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? [])
      .map((w) => Number(w.id))
      .filter((n) => Number.isInteger(n) && n > 0);
  }

  /** Every status on a pull request, with its id: ids only grow, which is what a bot's claim rests on. */
  async botPrStatuses(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<BotPrStatus[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/statuses?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((s) => {
      const c = (s.context ?? {}) as Json;
      return typeof s.id === 'number'
        ? [
            {
              id: s.id,
              genre: str(c.genre) ?? '',
              name: str(c.name) ?? '',
              state: str(s.state) ?? '',
              description: str(s.description) ?? '',
              version: typeof s.iterationId === 'number' ? s.iterationId : null,
              createdAt: str(s.creationDate) ?? '',
            },
          ]
        : [];
    });
  }

  /** Posts a status on a version of a pull request; gives its id. */
  async addPrStatus(
    project: string,
    repositoryId: string,
    prId: number,
    status: {
      genre: string;
      name: string;
      state: 'pending' | 'succeeded' | 'notApplicable';
      description: string;
      version: number;
    },
  ): Promise<number> {
    const data = await this.send<Json>(
      'POST',
      `${prPath(project, repositoryId)}/${prId}/statuses?${API}`,
      {
        state: status.state,
        description: status.description,
        context: { genre: status.genre, name: status.name },
        iterationId: status.version,
      },
      { write: true, code: true },
    );
    if (typeof data.id !== 'number')
      throw new Error('Azure DevOps gave the status no id');
    return data.id;
  }

  async deletePrStatus(
    project: string,
    repositoryId: string,
    prId: number,
    statusId: number,
  ): Promise<void> {
    await this.request<unknown>(
      `${prPath(project, repositoryId)}/${prId}/statuses/${statusId}?${API}`,
      { method: 'DELETE' },
      { write: true, code: true },
    );
  }

  /**
   * The project's builds that failed and finished after `since`, newest first, at most 50: those of a pull request
   * (its source branch and tip, as the build's trigger names them) and those of a branch.
   */
  async failedBuilds(project: string, since: string): Promise<BotBuild[]> {
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/build/builds?resultFilter=failed&statusFilter=completed&minTime=${encodeURIComponent(since)}&queryOrder=finishTimeDescending&$top=50&${API}`,
      {},
      { build: true },
    );
    const branch = (v: unknown) => (str(v) ?? '').replace(/^refs\/heads\//, '');
    const out: BotBuild[] = [];
    // An older failed build of the same pipeline on the same branch is never the one to fix.
    const seen = new Set<string>();
    for (const b of data.value ?? []) {
      const repo = (b.repository ?? {}) as Json;
      const def = (b.definition ?? {}) as Json;
      const repoId = str(repo.id);
      const ref = str(b.sourceBranch) ?? '';
      const built = str(b.sourceVersion);
      if (typeof b.id !== 'number' || typeof def.id !== 'number' || !repoId)
        continue;
      // Only Azure Repos: a build of a repository elsewhere has no clone Shellie can match.
      if (str(repo.type) !== 'TfsGit' || !built) continue;
      if (seen.has(`${def.id} ${ref}`)) continue;
      seen.add(`${def.id} ${ref}`);
      const pr = /^refs\/pull\/(\d+)\/merge$/.exec(ref);
      // A pull request's build ran on a merge Azure DevOps made: the branch and its commit are the pull request's.
      const from = pr
        ? await this.prBuildSource(project, repoId, Number(pr[1]), built)
        : { branch: branch(ref), commit: built, author: null };
      // A tag's build, or another ref's: there is no branch to put a fix on.
      if (!from || !from.branch || from.branch.startsWith('refs/')) continue;
      out.push({
        id: b.id,
        number: str(b.buildNumber) ?? String(b.id),
        pipelineId: def.id,
        pipeline: str(def.name) ?? '',
        repo: str(repo.name) ?? repoId,
        repoId,
        branch: from.branch,
        commit: from.commit,
        prId: pr ? Number(pr[1]) : null,
        prAuthorId: from.author,
        finishedAt: str(b.finishTime) ?? '',
        url:
          str(
            ((b._links as Json | undefined)?.web as Json | undefined)?.href,
          ) ??
          `${this.organizationUrl}/${encodeURIComponent(project)}/_build/results?buildId=${b.id}`,
      });
    }
    return out;
  }

  /**
   * The branch of an open pull request and the commit of it a build ran on: the second parent of the merge the
   * build checked out. Null when the pull request is over, or either cannot be read.
   */
  private async prBuildSource(
    project: string,
    repoId: string,
    prId: number,
    merge: string,
  ): Promise<{ branch: string; commit: string; author: string | null } | null> {
    try {
      const base = `${repoPath(project, repoId)}`;
      const pr = await this.request<Json>(
        `${base}/pullrequests/${prId}?${API}`,
        {},
        { code: true },
      );
      // A fork's branch is not in this repository: there is nowhere here to put a fix.
      if (str(pr.status) !== 'active' || pr.forkSource) return null;
      const made = await this.request<{ parents?: unknown }>(
        `${base}/commits/${encodeURIComponent(merge)}?${API}`,
        {},
        { code: true },
      );
      const parents = Array.isArray(made.parents) ? made.parents : [];
      const commit = str(parents[1]);
      const source = (str(pr.sourceRefName) ?? '').replace(
        /^refs\/heads\//,
        '',
      );
      return commit && parents.length === 2 && source
        ? {
            branch: source,
            commit,
            author: str((pr.createdBy as Json | undefined)?.id) ?? null,
          }
        : null;
    } catch {
      return null;
    }
  }

  /** Whether the newest finished build of a pipeline on a branch (or of a pull request) is `buildId`. */
  async isNewestBuild(
    project: string,
    o: { pipelineId: number; ref: string; buildId: number },
  ): Promise<boolean> {
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/build/builds?definitions=${o.pipelineId}&branchName=${encodeURIComponent(o.ref)}&statusFilter=completed&queryOrder=finishTimeDescending&$top=1&${API}`,
      {},
      { build: true },
    );
    return data.value?.[0]?.id === o.buildId;
  }

  /** The file a pipeline is defined in, as its repository has it; null when Azure DevOps names none. */
  async pipelineFile(
    project: string,
    pipelineId: number,
  ): Promise<string | null> {
    const data = await this.request<{ process?: Json }>(
      `/${encodeURIComponent(project)}/_apis/build/definitions/${pipelineId}?${API}`,
      {},
      { build: true },
    );
    return str(data.process?.yamlFilename) ?? null;
  }

  /** The steps of a build that failed, in the order they ran. */
  async failedBuildSteps(
    project: string,
    buildId: number,
  ): Promise<BotBuildStep[]> {
    const data = await this.request<{ records?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/build/builds/${buildId}/timeline?${API}`,
      {},
      { build: true },
    );
    return (data.records ?? [])
      .filter((r) => r.type === 'Task' && r.result === 'failed')
      .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
      .map((r) => ({
        name: str(r.name) ?? 'A step',
        logId:
          typeof (r.log as Json | undefined)?.id === 'number'
            ? ((r.log as Json).id as number)
            : null,
        issues: (Array.isArray(r.issues) ? (r.issues as Json[]) : []).flatMap(
          (i) => (str(i.message) ? [str(i.message) as string] : []),
        ),
      }));
  }

  /** A step's log, a line each, as Azure Pipelines kept it. */
  async buildLog(
    project: string,
    buildId: number,
    logId: number,
  ): Promise<string[]> {
    const data = await this.request<{ value?: unknown[] }>(
      `/${encodeURIComponent(project)}/_apis/build/builds/${buildId}/logs/${logId}?${API}`,
      {},
      { build: true },
    );
    return (data.value ?? []).filter((l): l is string => typeof l === 'string');
  }

  /**
   * Makes a git ref that must not be there yet, at `commit`. True when this call made it; false when it was there.
   * Of several at once exactly one is answered true (`tools/ado/build-claim-check.mjs`, 2026-12-06).
   */
  async createRef(
    project: string,
    repositoryId: string,
    name: string,
    commit: string,
  ): Promise<boolean> {
    const data = await this.request<{ value?: Json[] }>(
      `${repoPath(project, repositoryId)}/refs?${API}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([
          { name, oldObjectId: '0'.repeat(40), newObjectId: commit },
        ]),
      },
      { write: true, code: true },
    );
    const status = str(data.value?.[0]?.updateStatus);
    if (status === 'succeeded') return true;
    if (status === 'staleOldObjectId') return false;
    throw new Error(
      `Azure DevOps did not make the mark (${status ?? 'no answer'})`,
    );
  }

  /**
   * Deletes a ref, but only while it still points at `commit` (what this computer wrote): Azure DevOps checks the
   * old value as it does for a create. False when the ref holds something else or is gone.
   */
  async deleteRef(
    project: string,
    repositoryId: string,
    name: string,
    commit: string,
  ): Promise<boolean> {
    const data = await this.request<{ value?: Json[] }>(
      `${repoPath(project, repositoryId)}/refs?${API}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([
          { name, oldObjectId: commit, newObjectId: '0'.repeat(40) },
        ]),
      },
      { write: true, code: true },
    );
    const status = str(data.value?.[0]?.updateStatus);
    if (status === 'succeeded') return true;
    if (status === 'staleOldObjectId') return false;
    throw new Error(
      `Azure DevOps did not take the mark back (${status ?? 'no answer'})`,
    );
  }

  /**
   * The refs under a prefix (`shellie/bots/ci-fixer/`, without `refs/`), each named without `refs/` and with who
   * made it as Azure DevOps names them.
   */
  async refsUnder(
    project: string,
    repositoryId: string,
    prefix: string,
  ): Promise<{ name: string; creator: string | null }[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${repoPath(project, repositoryId)}/refs?filter=${encodeURIComponent(prefix)}&${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((r) => {
      const name = str(r.name);
      return name
        ? [
            {
              name: name.replace(/^refs\//, ''),
              creator:
                str((r.creator as Json | undefined)?.displayName) ?? null,
            },
          ]
        : [];
    });
  }

  /** Builds by their ids (at most 100), with what a person knows them by. */
  async buildsByIds(
    project: string,
    ids: number[],
  ): Promise<
    {
      id: number;
      number: string;
      pipeline: string;
      finishedAt: string;
      url: string;
    }[]
  > {
    const wanted = ids.filter((n) => Number.isSafeInteger(n) && n > 0);
    if (wanted.length === 0) return [];
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/build/builds?buildIds=${wanted.slice(0, 100).join(',')}&${API}`,
      {},
      { build: true },
    );
    return (data.value ?? []).flatMap((b) =>
      typeof b.id === 'number'
        ? [
            {
              id: b.id,
              number: str(b.buildNumber) ?? String(b.id),
              pipeline: str((b.definition as Json | undefined)?.name) ?? '',
              finishedAt: str(b.finishTime) ?? '',
              url:
                str(
                  ((b._links as Json | undefined)?.web as Json | undefined)
                    ?.href,
                ) ??
                `${this.organizationUrl}/${encodeURIComponent(project)}/_build/results?buildId=${b.id}`,
            },
          ]
        : [],
    );
  }

  /**
   * Work items of the project changed since `since` that carry any of the tags (the bots' done marks), newest
   * change first, at most 50: one query and one read.
   */
  async markedItems(
    project: string,
    tags: string[],
    since: string,
  ): Promise<BotItem[]> {
    if (tags.length === 0) return [];
    const any = tags
      .map((t) => `[System.Tags] CONTAINS ${wiqlString(t)}`)
      .join(' OR ');
    const ids = await this.wiqlIds(
      project,
      `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.ChangedDate] >= ${wiqlTime(since)} AND (${any}) ORDER BY [System.ChangedDate] DESC`,
      { timePrecision: true, top: 50 },
    );
    return this.botItems(project, ids.slice(0, 50));
  }

  /** The first comment of every thread on a pull request that is not deleted, with the file it is on. */
  async prThreadTexts(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<
    { id: number; text: string; file: string | null; line: number | null }[]
  > {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/threads?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((t) => {
      const first = (
        Array.isArray(t.comments) ? (t.comments as Json[]) : []
      )[0];
      if (typeof t.id !== 'number' || t.isDeleted === true || !first) return [];
      return [
        {
          id: t.id,
          text: str(first.content) ?? '',
          file: str((t.threadContext as Json | undefined)?.filePath),
          line: lineOf(t.threadContext),
        },
      ];
    });
  }

  /**
   * A comment thread on a pull request: on the pull request as a whole, or on a line of a file as a version has
   * it. Azure DevOps takes a thread on any file and line, also ones the pull request does not have (seen
   * 2026-12-06): what is passed here must have been checked against the change.
   */
  async addPrThread(
    project: string,
    repositoryId: string,
    prId: number,
    thread: {
      content: string;
      /** Closed: it says something and asks for nothing. Active otherwise. */
      closed: boolean;
      at?: { file: string; line: number; version: number };
    },
  ): Promise<number> {
    const data = await this.send<Json>(
      'POST',
      `${prPath(project, repositoryId)}/${prId}/threads?${API}`,
      {
        comments: [
          { parentCommentId: 0, content: thread.content, commentType: 1 },
        ],
        status: thread.closed ? 4 : 1,
        ...(thread.at
          ? {
              threadContext: {
                filePath: `/${thread.at.file.replace(/^\/+/, '')}`,
                rightFileStart: { line: thread.at.line, offset: 1 },
                rightFileEnd: { line: thread.at.line, offset: 1 },
              },
              pullRequestThreadContext: {
                iterationContext: {
                  firstComparingIteration: thread.at.version,
                  secondComparingIteration: thread.at.version,
                },
              },
            }
          : {}),
      },
      { write: true, code: true },
    );
    if (typeof data.id !== 'number')
      throw new Error('Azure DevOps gave the thread no id');
    return data.id;
  }

  /** The threads of a pull request that nobody closed, with their comments, for `PullsPart.asks`. */
  async openPrThreads(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<
    {
      id: number;
      file: string | null;
      line: number | null;
      comments: (RawPrComment & { id: number; text: string })[];
    }[]
  > {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/threads?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).flatMap((t) => {
      if (typeof t.id !== 'number' || t.isDeleted === true) return [];
      if (/^(fixed|wontFix|closed|byDesign)$/.test(str(t.status) ?? ''))
        return [];
      const comments = (
        Array.isArray(t.comments) ? (t.comments as Json[]) : []
      ).flatMap((c) => {
        if (typeof c.id !== 'number' || c.isDeleted === true) return [];
        if (c.commentType === 'system') return [];
        const text = str(c.content) ?? '';
        return [
          {
            id: c.id,
            authorId: str((c.author as Json | undefined)?.id) ?? '',
            publishedAt: str(c.publishedDate) ?? '',
            byShellie: isAnyBotComment(text),
            ...serviceOf(c.author),
            text,
          },
        ];
      });
      return [
        {
          id: t.id,
          file: str((t.threadContext as Json | undefined)?.filePath),
          line: lineOf(t.threadContext),
          comments,
        },
      ];
    });
  }

  /** Whether this person pushed to the repository since; completing a pull request is a push too. */
  async pushedSince(
    project: string,
    repositoryId: string,
    personId: string,
    since: string,
  ): Promise<boolean> {
    // Without a valid id Azure DevOps could leave the filter out, and anybody would be somebody who pushed.
    if (!GUID.test(personId)) return false;
    const data = await this.request<{ value?: { pushedBy?: Json }[] }>(
      `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pushes?searchCriteria.pusherId=${personId}&searchCriteria.fromDate=${encodeURIComponent(since)}&$top=1&${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).some(
      (p) => str(p.pushedBy?.id)?.toLowerCase() === personId.toLowerCase(),
    );
  }

  /** Answers in a thread of a pull request. */
  async answerPrThread(
    project: string,
    repositoryId: string,
    prId: number,
    threadId: number,
    content: string,
  ): Promise<void> {
    await this.send<Json>(
      'POST',
      `${prPath(project, repositoryId)}/${prId}/threads/${threadId}/comments?${API}`,
      { parentCommentId: 1, content, commentType: 1 },
      { write: true, code: true },
    );
  }

  async policyEvaluations(
    project: string,
    projectId: string,
    prId: number,
  ): Promise<RawPolicyEvaluation[]> {
    const artifact = encodeURIComponent(
      `vstfs:///CodeReview/CodeReviewId/${projectId}/${prId}`,
    );
    const data = await this.request<{ value?: Json[] }>(
      `/${encodeURIComponent(project)}/_apis/policy/evaluations?artifactId=${artifact}&api-version=7.1-preview.1`,
      {},
      { code: true },
    );
    return (data.value ?? []).map((e) => {
      const cfg = (e.configuration ?? {}) as Json;
      const settings = (cfg.settings ?? {}) as Json;
      const min = settings.minimumApproverCount;
      return {
        status: str(e.status) ?? '',
        typeName: str((cfg.type as Json | undefined)?.displayName) ?? '',
        displayName:
          str((e.context as Json | undefined)?.buildDefinitionName) ??
          str(settings.displayName),
        minimumApproverCount: typeof min === 'number' ? min : null,
      };
    });
  }

  async pullRequestStatuses(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<RawPrStatus[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/statuses?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).map((s) => {
      const c = (s.context ?? {}) as Json;
      const name = str(c.name) ?? '';
      const genre = str(c.genre);
      return {
        state: str(s.state) ?? '',
        context: genre ? `${genre}/${name}` : name,
        description: str(s.description),
        creationDate: str(s.creationDate) ?? '',
      };
    });
  }

  async pullRequestThreads(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<RawPrThread[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/threads?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? []).map((t) => ({
      status: str(t.status),
      isDeleted: t.isDeleted === true,
      comments: (Array.isArray(t.comments) ? (t.comments as Json[]) : []).map(
        (c) => ({
          authorId: str((c.author as Json | undefined)?.id) ?? '',
          commentType: str(c.commentType) ?? 'text',
          isDeleted: c.isDeleted === true,
        }),
      ),
    }));
  }

  /** Who commented on a pull request and when: nothing deleted, no system comments, and never the text. */
  async pullRequestComments(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<RawPrComment[]> {
    const all = await this.pullRequestCommentTexts(project, repositoryId, prId);
    return all.map(({ text: _t, file: _f, ...c }) => c);
  }

  /** The comments of `pullRequestComments`, with their text and file. */
  async pullRequestCommentTexts(
    project: string,
    repositoryId: string,
    prId: number,
  ): Promise<RawPrCommentText[]> {
    const data = await this.request<{ value?: Json[] }>(
      `${prPath(project, repositoryId)}/${prId}/threads?${API}`,
      {},
      { code: true },
    );
    return (data.value ?? [])
      .filter((t) => t.isDeleted !== true)
      .flatMap((t) => {
        const file = str((t.threadContext as Json | undefined)?.filePath);
        return (Array.isArray(t.comments) ? (t.comments as Json[]) : [])
          .filter((c) => c.isDeleted !== true && c.commentType !== 'system')
          .map((c) => {
            const text = str(c.content) ?? '';
            return {
              authorId: str((c.author as Json | undefined)?.id) ?? '',
              publishedAt: str(c.publishedDate) ?? '',
              byShellie: isAnyBotComment(text),
              ...serviceOf(c.author),
              text,
              file,
            };
          });
      });
  }

  async createPullRequest(
    project: string,
    repositoryId: string,
    input: {
      source: string;
      target: string;
      title: string;
      description: string;
      workItemId: number | null;
      /** A draft unless said otherwise: a task's pull request is published from its Finish page. */
      isDraft?: boolean;
    },
  ): Promise<RawPr> {
    const path = prPath(project, repositoryId);
    const data = await this.send<unknown>(
      'POST',
      `${path}?${API}`,
      {
        sourceRefName: `refs/heads/${input.source}`,
        targetRefName: `refs/heads/${input.target}`,
        title: input.title,
        description: input.description,
        isDraft: input.isDraft ?? true,
        workItemRefs: input.workItemId
          ? [{ id: String(input.workItemId) }]
          : [],
      },
      { write: true, code: true },
    );
    return toRawPr(data, path);
  }

  /** Rewrites a pull request's description. */
  async updatePullRequestDescription(
    project: string,
    repositoryId: string,
    id: number,
    description: string,
  ): Promise<void> {
    await this.send<unknown>(
      'PATCH',
      `${prPath(project, repositoryId)}/${id}?${API}`,
      { description },
      { write: true, code: true },
    );
  }

  async pullRequest(
    project: string,
    repositoryId: string,
    id: number,
  ): Promise<RawPr> {
    const path = `${prPath(project, repositoryId)}/${id}`;
    const data = await this.request<unknown>(
      `${path}?${API}`,
      {},
      { code: true },
    );
    return toRawPr(data, path);
  }

  private async authHeader(): Promise<string> {
    return `Basic ${Buffer.from(`:${await this.token()}`).toString('base64')}`;
  }

  /** A request with a JSON body. */
  private send<T>(
    method: string,
    path: string,
    body: unknown,
    opts: { write?: boolean; code?: boolean } = {},
    contentType = 'application/json',
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        method,
        headers: { 'content-type': contentType },
        body: JSON.stringify(body),
      },
      opts,
    );
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    opts: {
      write?: boolean;
      code?: boolean;
      build?: boolean;
      wiki?: boolean;
      retried?: boolean;
      /** Handed the answer's headers (a wiki page's ETag is one). */
      headers?: (h: Headers) => void;
    } = {},
  ): Promise<T> {
    const url = `${this.organizationUrl}${path}`;
    const authorization = await this.authHeader();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'manual',
        headers: {
          accept: 'application/json',
          ...init.headers,
          authorization,
        },
      });
    } catch (e) {
      throw this.unreachable(path, e);
    }
    if (res.status === 429 && !opts.retried) {
      const header = Number(res.headers.get('retry-after') ?? '1');
      const wait = Math.min(10, Math.max(0, Number.isNaN(header) ? 1 : header));
      await sleep(wait * 1000);
      return this.request<T>(path, init, { ...opts, retried: true });
    }
    const redirected =
      (res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect';
    const html =
      res.ok && (res.headers.get('content-type') ?? '').startsWith('text/html');
    if (
      res.status === 401 ||
      res.status === 203 ||
      res.status === 403 ||
      redirected ||
      html
    ) {
      throw new AdoError(
        'unauthorized',
        path,
        (res.status === 401 || res.status === 403) &&
          (opts.code || opts.write || opts.build || opts.wiki)
          ? opts.wiki
            ? opts.write
              ? WIKI_WRITE_DENIED
              : WIKI_READ_DENIED
            : opts.build
              ? BUILD_READ_DENIED
              : opts.code
                ? opts.write
                  ? CODE_WRITE_DENIED
                  : CODE_READ_DENIED
                : WRITE_DENIED
          : 'Azure DevOps rejected the token (check that it is valid and has Work Items read scope)',
        res.status,
      );
    }
    if (res.status === 404)
      throw new AdoError(
        'not-found',
        path,
        `Not found: ${path.split('?')[0]}`,
        404,
      );
    let raw: string;
    try {
      raw = await res.text();
    } catch (e) {
      throw this.unreachable(path, e);
    }
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    if (!res.ok) {
      let message: unknown;
      try {
        message = (JSON.parse(text) as Json).message;
      } catch {
        message = undefined;
      }
      throw new AdoError(
        'http',
        path,
        typeof message === 'string' && message
          ? `Azure DevOps returned ${res.status}: ${message}`
          : `Azure DevOps returned ${res.status} for ${path.split('?')[0]}`,
        res.status,
      );
    }
    opts.headers?.(res.headers);
    // A delete that worked says nothing.
    if (res.status === 204) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AdoError(
        'http',
        path,
        `Azure DevOps returned an unreadable response for ${path.split('?')[0]}`,
        res.status,
      );
    }
  }
}
