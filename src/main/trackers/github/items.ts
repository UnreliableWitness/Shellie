import type { BotItem, ItemPullRequest } from '../../../shared/botTracker';
import type { ItemDetails, ItemKey } from '../../../shared/tracker';
import { sameName } from '../../../shared/text';
import type { SprintItem, WorkItemSummary } from '../../../shared/types';
import type { GithubBoard } from '../../../shared/types';
import type { ItemsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import { BoardReader, type BoardIssue } from './board';
import type { GitHubClient } from './GitHubClient';
import { statusCategory } from './states';

/** What the GitHub provider knows of its connection. */
export type GitHubScope = {
  owner: string;
  ownerKind: 'organization' | 'user';
  board: GithubBoard | null;
  /** Names of the repositories added to Shellie for this connection. */
  repos: () => Promise<string[]>;
};

type RestIssue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  body?: string | null;
  user?: { login: string } | null;
  assignees?: { login: string }[] | null;
  labels?: ({ name?: string } | string)[] | null;
  type?: { name: string } | null;
  milestone?: { title: string } | null;
  pull_request?: unknown;
  created_at?: string;
  updated_at?: string;
  closed_at?: string | null;
  /** `https://api.github.com/repos/<owner>/<name>`: where the issue is now (a moved issue answers from its new place). */
  repository_url?: string;
};

export const labelName = (l: { name?: string } | string): string =>
  typeof l === 'string' ? l : (l.name ?? '');

function typeOf(issueType: string | null, labels: string[]): string {
  if (issueType) return issueType;
  return labels.some((l) => l.toLowerCase() === 'bug') ? 'Bug' : 'Issue';
}

/** An issue as Shellie lists work items: its number as the id, its repository as the place. */
function summary(i: {
  number: number;
  title: string;
  url: string;
  repo: string;
  assignees: string[];
  labels: string[];
  issueType: string | null;
  state: string;
}): WorkItemSummary {
  return {
    id: String(i.number),
    type: typeOf(i.issueType, i.labels),
    title: i.title,
    state: i.state,
    areaPath: '',
    iterationPath: '',
    assignedTo: i.assignees[0] ?? null,
    url: i.url,
    project: i.repo,
    tags: i.labels,
  };
}

/** The owner and name of the repository an issue is in, from its `repository_url`. */
function repoOfIssue(i: RestIssue): { owner: string; name: string } | null {
  const m = /\/repos\/([^/]+)\/([^/]+)$/.exec(i.repository_url ?? '');
  return m
    ? { owner: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) }
    : null;
}

/**
 * An issue as a bot reads it; null for a pull request or an answer without its dates. Its revision is its
 * `updated_at` in milliseconds: every label, comment or edit moves it. Its state is Open or Closed (no board read).
 */
function botItemOf(repo: string, i: RestIssue): BotItem | null {
  const rev = Date.parse(i.updated_at ?? '');
  if (i.pull_request || !Number.isFinite(rev) || !i.created_at || !i.updated_at)
    return null;
  const labels = (i.labels ?? []).map(labelName).filter(Boolean);
  return {
    id: i.number,
    rev,
    project: repo,
    repo,
    type: typeOf(i.type?.name ?? null, labels),
    title: i.title,
    state: i.state === 'closed' ? 'Closed' : 'Open',
    tags: labels,
    createdDate: i.created_at,
    changedDate: i.updated_at,
    changedBy: null,
    closedDate: i.state === 'closed' ? (i.closed_at ?? null) : null,
  };
}

/** Repositories named in one search: GitHub limits how long a query may be. */
export const REPOS_PER_SEARCH = 10;
/** The most `recent` gives, as on Azure DevOps. */
const RECENT_MAX = 200;
const SEARCH_PAGE = 100;
/** The most a search of everything open gives, as on Azure DevOps. */
const ALL_MAX = 50;
/** GitHub's search answers at most 1,000 results. */
const SEARCH_PAGES = 10;

/** An ISO UTC time as a search qualifier takes it (whole seconds); throws on anything that is not one. */
export function searchTime(iso: string): string {
  const at = new Date(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(iso) ? iso : NaN,
  );
  if (Number.isNaN(at.getTime())) throw new Error(`Not a date: ${iso}`);
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A label as a search qualifier's value: bare when it is a plain word, else quoted. A quote in it cannot be searched. */
export function labelTerm(name: string): string {
  if (name.includes('"'))
    throw new Error(`A label with a quote cannot be searched: ${name}`);
  return /^[\w.-]+$/.test(name) ? name : `"${name}"`;
}

/**
 * Issues of the project's repositories that match `terms` (search qualifiers, `is:issue` and the repositories
 * added here), as bot items, sorted by GitHub and paged 100 at a time until `want` of them are `keep`, or the
 * search has no more (at most 1,000 per group of repositories). Across groups they are merged in `order` of `by`
 * and cut at `want`.
 */
export async function searchBotItems(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
  o: {
    terms: string[];
    sort: 'created' | 'updated';
    order: 'asc' | 'desc';
    /** What the merged list is ordered by: `sort`'s date unless said otherwise. */
    by?: (i: BotItem) => string;
    keep?: (i: BotItem) => boolean;
    want: number;
    /** Pages read per group of repositories at most; GitHub's 10 (1,000 results) unless said. */
    pages?: number;
  },
): Promise<BotItem[]> {
  const repos = await scope.repos();
  if (repos.length === 0 || o.want <= 0) return [];
  const keep = o.keep ?? (() => true);
  const groups: string[][] = [];
  for (let i = 0; i < repos.length; i += REPOS_PER_SEARCH)
    groups.push(repos.slice(i, i + REPOS_PER_SEARCH));
  const found = await Promise.all(
    groups.map(async (group) => {
      const q = [
        'is:issue',
        ...o.terms,
        ...group.map((r) => `repo:${scope.owner}/${r}`),
      ].join(' ');
      const out: BotItem[] = [];
      for (
        let page = 1;
        page <= Math.min(o.pages ?? SEARCH_PAGES, SEARCH_PAGES) &&
        out.length < o.want;
        page++
      ) {
        const res = await client.rest<{ items?: RestIssue[] }>(
          'GET',
          `/search/issues?q=${encodeURIComponent(q)}&sort=${o.sort}&order=${o.order}&per_page=${SEARCH_PAGE}&page=${page}`,
        );
        const items = res.items ?? [];
        for (const i of items) {
          const at = repoOfIssue(i);
          const item = at && botItemOf(at.name, i);
          if (item && keep(item)) out.push(item);
        }
        if (items.length < SEARCH_PAGE) break;
      }
      return out;
    }),
  );
  const by =
    o.by ??
    ((i: BotItem) => (o.sort === 'created' ? i.createdDate : i.changedDate));
  const sign = o.order === 'asc' ? 1 : -1;
  return found
    .flat()
    .sort((a, b) => sign * (Date.parse(by(a)) - Date.parse(by(b))))
    .slice(0, o.want);
}

/**
 * An issue as GitHub has it now and where it is; null when it is gone (deleted, or never there) or is a pull request.
 * A moved issue answers from its new repository, which the caller compares.
 */
export async function readIssue(
  client: GitHubClient,
  owner: string,
  repo: string,
  id: number,
): Promise<{ repo: string; issue: RestIssue } | null> {
  let issue: RestIssue;
  try {
    issue = await client.rest<RestIssue>(
      'GET',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${id}`,
    );
  } catch (e) {
    // 410: the issue was deleted.
    if (
      e instanceof TrackerError &&
      (e.kind === 'not-found' || e.status === 410)
    )
      return null;
    throw e;
  }
  if (issue.pull_request) return null;
  const at = repoOfIssue(issue);
  return { repo: at?.name ?? repo, issue };
}

/** A pull request as the issue's GraphQL links name it. */
type LinkedPull = {
  __typename?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  merged?: boolean;
  closedAt?: string | null;
  baseRefOid?: string | null;
  repository?: { name: string; owner: { login: string } } | null;
  mergeCommit?: {
    oid: string;
    parents?: { nodes: { oid: string }[] } | null;
  } | null;
};

const PULL_LINK_FIELDS = `__typename ... on PullRequest { number title body state merged closedAt baseRefOid repository { name owner { login } } mergeCommit { oid parents(first: 1) { nodes { oid } } } }`;

/** A board issue as a work item; its state is its Status, "Open" without one. */
export const fromBoard = (b: BoardIssue): WorkItemSummary =>
  summary({ ...b, state: b.status ?? 'Open' });

/** The items part for GitHub. The place of an item is its repository's name. */
export function githubItems(
  client: GitHubClient,
  scope: GitHubScope,
  me: () => Promise<string>,
  /** The connection's shared board read; made here when not given. */
  reader: BoardReader | null = scope.board
    ? new BoardReader(client, scope.owner, scope.ownerKind, scope.board)
    : null,
): ItemsPart {
  const { owner } = scope;
  const statusFieldId = scope.board?.statusFieldId ?? null;
  const path = (key: ItemKey) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(key.place)}/issues/${key.id}`;

  const fromRest = (
    repo: string,
    i: RestIssue,
    status: string | null,
  ): WorkItemSummary =>
    summary({
      number: i.number,
      title: i.title,
      url: i.html_url,
      repo,
      assignees: (i.assignees ?? []).map((a) => a.login),
      labels: (i.labels ?? []).map(labelName).filter(Boolean),
      issueType: i.type?.name ?? null,
      state: status ?? (i.state === 'closed' ? 'Closed' : 'Open'),
    });

  /** The board's Status of an open issue, null when it has none or the issue is not on the board. */
  const statusOf = async (
    repo: string,
    number: number,
  ): Promise<string | null> => {
    if (!reader) return null;
    const read = await reader.read();
    return (
      read.issues.find(
        (i) => !i.closed && i.number === number && sameName(i.repo, repo),
      )?.status ?? null
    );
  };

  const getIssue = (key: ItemKey) => client.rest<RestIssue>('GET', path(key));

  const itemId = async (key: ItemKey, projectId: string) => {
    const data = await client.graphql<{
      repository: {
        issue: {
          id: string;
          projectItems: { nodes: { id: string; project: { id: string } }[] };
        };
      };
    }>(
      `query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ id projectItems(first:20){ nodes{ id project{ id } } } } } }`,
      { owner, name: key.place, number: key.id },
    );
    const issue = data.repository?.issue;
    if (!issue)
      throw new TrackerError('not-found', 'This issue is no longer on GitHub.');
    const on = issue.projectItems.nodes.find((n) => n.project.id === projectId);
    if (on) return on.id;
    const added = await client.graphql<{
      addProjectV2ItemById: { item: { id: string } };
    }>(
      `mutation($projectId:ID!,$contentId:ID!){ addProjectV2ItemById(input:{projectId:$projectId,contentId:$contentId}){ item{ id } } }`,
      { projectId, contentId: issue.id },
    );
    return added.addProjectV2ItemById.item.id;
  };

  /**
   * The open issues of every repository of the project, read one by one: the search API's 30 a minute are shared with
   * the bots. `everything`: the last changed first, as only the first 1,000 of a repository are read, and without the
   * repositories that are gone or have their issues switched off. None that can be seen is an error: the token lost its access.
   */
  const openIssues = async (
    everything = false,
  ): Promise<{ repo: string; issue: RestIssue }[]> => {
    const repos = await scope.repos();
    const unseen: TrackerError[] = [];
    const perRepo = await Promise.all(
      repos.map(async (repo) => {
        try {
          const issues = await client.restAll<RestIssue>(
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open${everything ? '&sort=updated&direction=desc' : ''}`,
          );
          return issues
            .filter((i) => !i.pull_request)
            .map((issue) => ({ repo, issue }));
        } catch (e) {
          if (everything && e instanceof TrackerError) {
            if (e.status === 410) return [];
            if (e.kind === 'not-found') {
              unseen.push(e);
              return [];
            }
          }
          throw e;
        }
      }),
    );
    if (unseen.length > 0 && unseen.length === repos.length) throw unseen[0];
    return perRepo.flat();
  };

  const part: ItemsPart = {
    async list(place, ids) {
      const repo = (await scope.repos()).find((r) => sameName(r, place));
      if (!repo) return [];
      const found = await Promise.all(
        ids.map(async (id) => {
          try {
            const issue = await getIssue({ place: repo, id });
            if (issue.pull_request) return null;
            return fromRest(repo, issue, await statusOf(repo, id));
          } catch (e) {
            if (e instanceof TrackerError && e.kind === 'not-found')
              return null;
            throw e;
          }
        }),
      );
      return found
        .filter((s): s is WorkItemSummary => s !== null)
        .map((s): SprintItem => ({
          ...s,
          remainingWork: null,
          originalEstimate: null,
          completedWork: null,
        }));
    },

    async search({ scope: which, text, iterationPath }) {
      if (which === 'all') {
        const q = text.trim().toLowerCase();
        const found = await openIssues(true);
        const hits = found
          .filter(
            ({ issue: i }) =>
              i.title.toLowerCase().includes(q) || String(i.number).includes(q),
          )
          .sort((a, b) =>
            (b.issue.updated_at ?? '').localeCompare(a.issue.updated_at ?? ''),
          )
          .slice(0, ALL_MAX);
        return Promise.all(
          hits.map(async ({ repo, issue }) =>
            fromRest(repo, issue, await statusOf(repo, issue.number)),
          ),
        );
      }
      // The open issues in the current sprint, whose path is its iteration id; none without a board or a sprint.
      const sprintId = which === 'sprint' ? iterationPath : null;
      if (which === 'sprint' && (!reader || !sprintId)) return [];
      // Each item with all its assignees, for 'mine'.
      let found: { item: WorkItemSummary; assignees: string[] }[];
      if (reader) {
        found = (await reader.read()).issues
          .filter(
            (b) =>
              !b.closed && (sprintId === null || b.iterationId === sprintId),
          )
          .map((b) => ({
            item: fromBoard(b),
            assignees: b.assignees,
          }));
      } else {
        found = (await openIssues()).map(({ repo, issue: i }) => ({
          item: fromRest(repo, i, null),
          assignees: (i.assignees ?? []).map((a) => a.login),
        }));
      }
      if (which === 'mine') {
        const login = await me();
        found = found.filter((f) =>
          f.assignees.some((a) => sameName(a, login)),
        );
      }
      let items = found.map((f) => f.item);
      const q = text.trim().toLowerCase();
      if (q)
        items = items.filter(
          (i) => i.title.toLowerCase().includes(q) || i.id.includes(q),
        );
      return items;
    },

    async byNumber(_place, n) {
      const repos = await scope.repos();
      const found = await Promise.all(
        repos.map((repo) => readIssue(client, owner, repo, n)),
      );
      return Promise.all(
        found.flatMap((f) =>
          // An issue that moved out of the project answers from its new place.
          f && repos.some((r) => sameName(r, f.repo))
            ? [
                (async () => {
                  const { repo, issue } = f;
                  const closed = issue.state === 'closed';
                  const status = closed
                    ? null
                    : await statusOf(repo, issue.number);
                  return { ...fromRest(repo, issue, status), closed };
                })(),
              ]
            : [],
        ),
      );
    },

    async types() {
      const names = ['Issue', 'Bug'];
      if (scope.ownerKind === 'organization') {
        try {
          const data = await client.graphql<{
            organization: {
              issueTypes: { nodes: { name: string }[] } | null;
            } | null;
          }>(
            `query($login:String!){ organization(login:$login){ issueTypes(first:50){ nodes{ name } } } }`,
            { login: owner },
          );
          for (const n of data?.organization?.issueTypes?.nodes ?? [])
            if (!names.some((x) => sameName(x, n.name))) names.push(n.name);
        } catch (e) {
          // A token that may not read issue types is not an error.
          if (!(e instanceof TrackerError) || e.kind === 'unreachable') throw e;
        }
      }
      const states = await part.typeStates('', 'Issue');
      const meta = states.length
        ? states
        : [
            { name: 'Open', category: 'todo' as const },
            { name: 'Closed', category: 'done' as const },
          ];
      return names.map((name) => ({
        name,
        color: null,
        iconUrl: null,
        states: meta.map((s) => ({
          name: s.name,
          color: null,
          category: s.category,
        })),
      }));
    },

    icon: async () => null,

    async typeStates() {
      if (!reader || !statusFieldId) return [];
      const read = await reader.read();
      return read.options.map((o) => ({
        name: o.name,
        category: statusCategory(o.name),
      }));
    },

    async forStart(key, opts) {
      if (opts?.fresh) reader?.drop();
      const issue = await getIssue(key);
      const labels = (issue.labels ?? []).map(labelName);
      return {
        type: typeOf(issue.type?.name ?? null, labels),
        state: (await statusOf(key.place, key.id)) ?? 'Open',
        assignedTo: issue.assignees?.[0]?.login ?? null,
        ...(issue.state === 'closed' ? { closed: true as const } : {}),
      };
    },

    async details(key): Promise<ItemDetails> {
      const issue = await getIssue(key);
      const labels = (issue.labels ?? []).map(labelName).filter(Boolean);
      const status = await statusOf(key.place, key.id);
      const comments = await client.restAll<{
        user?: { login: string } | null;
        created_at: string;
        body?: string | null;
      }>(`${path(key)}/comments`);
      const headline = [
        { label: 'Title', value: issue.title },
        { label: 'Type', value: typeOf(issue.type?.name ?? null, labels) },
        {
          label: 'State',
          value: status ?? (issue.state === 'closed' ? 'Closed' : 'Open'),
        },
      ];
      const assignee = issue.assignees?.[0]?.login;
      if (assignee) headline.push({ label: 'Assigned to', value: assignee });
      if (labels.length)
        headline.push({ label: 'Labels', value: labels.join(', ') });
      if (issue.milestone?.title)
        headline.push({ label: 'Milestone', value: issue.milestone.title });
      return {
        title: issue.title,
        place: key.place,
        headline,
        texts: issue.body?.trim()
          ? [{ label: 'Description', text: issue.body }]
          : [],
        other: [],
        url: issue.html_url,
        links: [],
        comments: comments.map((c) => ({
          author: c.user?.login ?? '',
          createdDate: c.created_at,
          text: c.body ?? '',
          html: false,
        })),
      };
    },

    fields: async () => [],
    async create(_place, o) {
      const repo = (await scope.repos()).find((r) => sameName(r, o.repo ?? ''));
      if (!repo)
        throw new Error(`${o.repo} is not a repository of this project.`);
      const type = sameName(o.type, 'Bug')
        ? { labels: ['bug'] }
        : sameName(o.type, 'Issue')
          ? {}
          : { type: o.type };
      const { number: id } = await client.rest<{ number: number }>(
        'POST',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
        {
          title: o.title,
          body: o.text,
          ...type,
          ...(o.assignTo ? { assignees: [o.assignTo] } : {}),
        },
      );
      if (scope.board) {
        // The issue is there: a board that refuses it is no reason to say that it was not made.
        await itemId({ place: repo, id }, scope.board.id).catch(() => null);
        reader?.drop();
      }
      return { id, place: repo };
    },

    newIn: () => scope.repos(),

    async update(key, change) {
      const board = change.state !== undefined && reader && statusFieldId;
      // Check the status first, so a conflict changes nothing.
      const read = board ? await reader.read() : null;
      const option = read && read.options.find((o) => o.name === change.state);
      if (read && !option)
        throw new TrackerError(
          'conflict',
          `The board has no status "${change.state}".`,
        );
      if (change.assignedTo) {
        await client.rest('POST', `${path(key)}/assignees`, {
          assignees: [change.assignedTo],
        });
        reader?.drop();
      }
      // Only this one: whoever was added beside them stays.
      if (change.unassign) {
        await client.rest('DELETE', `${path(key)}/assignees`, {
          assignees: [change.unassign],
        });
        reader?.drop();
      }
      if (!read || !option || !statusFieldId) return;
      const item = await itemId(key, read.projectId);
      await client.graphql(
        `mutation($projectId:ID!,$itemId:ID!,$fieldId:ID!,$optionId:String!){ updateProjectV2ItemFieldValue(input:{projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{singleSelectOptionId:$optionId}}){ projectV2Item{ id } } }`,
        {
          projectId: read.projectId,
          itemId: item,
          fieldId: statusFieldId,
          optionId: option.id,
        },
      );
      reader?.drop();
    },

    async estimate(key) {
      const issue = await getIssue(key);
      const labels = (issue.labels ?? []).map(labelName);
      return {
        type: typeOf(issue.type?.name ?? null, labels),
        originalEstimate: null,
        remainingWork: null,
        completedWork: null,
      };
    },

    async comments(key) {
      const all = await client.restAll<{
        user?: { login: string } | null;
        created_at: string;
        body?: string | null;
      }>(`${path(key)}/comments`);
      return all.map((c) => ({
        author: c.user?.login ?? '',
        createdDate: c.created_at,
        text: c.body ?? '',
      }));
    },

    async addComment(key, markdown) {
      const made = await client.rest<{ id: number }>(
        'POST',
        `${path(key)}/comments`,
        { body: markdown },
      );
      return { id: made.id };
    },

    link: (key) => `https://github.com/${owner}/${key.place}/issues/${key.id}`,

    async forBot(_place, id, repo) {
      if (repo === null) return null;
      if (!(await scope.repos()).some((r) => sameName(r, repo))) return null;
      const read = await readIssue(client, owner, repo, id);
      // Moved to another repository: not this item any more.
      if (!read || !sameName(read.repo, repo)) return null;
      return botItemOf(read.repo, read.issue);
    },

    recent: (_place, top) =>
      searchBotItems(client, scope, {
        terms: [],
        sort: 'updated',
        order: 'desc',
        want: Math.max(0, Math.min(Math.floor(top), RECENT_MAX)),
      }),

    async pullRequests(_place, id, repo) {
      if (repo === null) return [];
      const data = await client.graphql<{
        repository: {
          issue: {
            closedByPullRequestsReferences: { nodes: LinkedPull[] } | null;
            timelineItems: {
              nodes: { source?: LinkedPull | null }[];
            } | null;
          } | null;
        } | null;
      }>(
        `query($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ closedByPullRequestsReferences(first:20, includeClosedPrs:true){ nodes{ ${PULL_LINK_FIELDS} } } timelineItems(first:100, itemTypes:[CROSS_REFERENCED_EVENT]){ nodes{ ... on CrossReferencedEvent { source { ${PULL_LINK_FIELDS} } } } } } } }`,
        { owner, name: repo, number: id },
      );
      const issue = data.repository?.issue;
      if (!issue) return [];
      const linked = [
        ...(issue.closedByPullRequestsReferences?.nodes ?? []),
        ...(issue.timelineItems?.nodes ?? []).map((n) => n.source ?? {}),
      ];
      const seen = new Set<string>();
      const out: ItemPullRequest[] = [];
      const project = new Set(
        (await scope.repos()).map((r) => r.toLowerCase()),
      );
      for (const p of linked) {
        if (p.__typename !== 'PullRequest' || typeof p.number !== 'number')
          continue;
        // Only the project's repositories: a pull request elsewhere, even of the same owner, is nothing a bot here
        // reads (its description would reach a brief, its code not).
        if (
          !p.repository ||
          !sameName(p.repository.owner.login, owner) ||
          !project.has(p.repository.name.toLowerCase())
        )
          continue;
        // Open and merged; one closed without merging is no evidence of anything.
        const merged = p.merged === true;
        if (!merged && p.state !== 'OPEN') continue;
        const key = `${p.repository.name.toLowerCase()}#${p.number}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          id: p.number,
          repo: p.repository.name,
          repoId: p.repository.name,
          title: p.title ?? '',
          description: p.body ?? '',
          merged,
          closedDate: p.closedAt ?? null,
          // What the merge left on the target branch, and the target right before it (its first parent).
          base: merged
            ? (p.mergeCommit?.parents?.nodes[0]?.oid ?? null)
            : (p.baseRefOid ?? null),
          head: merged ? (p.mergeCommit?.oid ?? null) : null,
        });
      }
      return out;
    },
  };
  return part;
}
