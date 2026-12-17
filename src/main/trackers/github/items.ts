import type { ItemDetails, ItemKey } from '../../../shared/tracker';
import type { SprintItem, WorkItemSummary } from '../../../shared/types';
import type { GithubBoard } from '../../../shared/types';
import type { ItemsPart } from '../Tracker';
import { TrackerError } from '../TrackerError';
import { BoardReader, type BoardIssue } from './board';
import type { GitHubClient } from './GitHubClient';
import { notYet } from './notYet';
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
};

const labelName = (l: { name?: string } | string): string =>
  typeof l === 'string' ? l : (l.name ?? '');

function typeOf(issueType: string | null, labels: string[]): string {
  if (issueType) return issueType;
  return labels.some((l) => l.toLowerCase() === 'bug') ? 'Bug' : 'Issue';
}

const same = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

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
  /** The board's current sprint, when the board has sprints; without it the 'sprint' scope is empty. */
  currentSprint?: () => Promise<{ id: string } | null>,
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
        (i) => !i.closed && i.number === number && same(i.repo, repo),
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

  const part: ItemsPart = {
    async list(place, ids) {
      const repo = (await scope.repos()).find((r) => same(r, place));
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

    async search({ scope: which, text }) {
      // The open issues in the current sprint: none without sprints or between them.
      let sprintId: string | null = null;
      if (which === 'sprint') {
        const current = reader ? await currentSprint?.() : null;
        if (!current) return [];
        sprintId = current.id;
      }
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
        const perRepo = await Promise.all(
          (await scope.repos()).map(async (repo) => {
            const issues = await client.restAll<RestIssue>(
              `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open`,
            );
            return issues
              .filter((i) => !i.pull_request)
              .map((i) => ({
                item: fromRest(repo, i, null),
                assignees: (i.assignees ?? []).map((a) => a.login),
              }));
          }),
        );
        found = perRepo.flat();
      }
      if (which === 'mine') {
        const login = await me();
        found = found.filter((f) => f.assignees.some((a) => same(a, login)));
      }
      let items = found.map((f) => f.item);
      const q = text.trim().toLowerCase();
      if (q)
        items = items.filter(
          (i) => i.title.toLowerCase().includes(q) || i.id.includes(q),
        );
      return items;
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
            if (!names.some((x) => same(x, n.name))) names.push(n.name);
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

    async forStart(key) {
      const issue = await getIssue(key);
      const labels = (issue.labels ?? []).map(labelName);
      return {
        type: typeOf(issue.type?.name ?? null, labels),
        state: (await statusOf(key.place, key.id)) ?? 'Open',
        assignedTo: issue.assignees?.[0]?.login ?? null,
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

    forBot: notYet<ItemsPart['forBot']>('Bots'),
    recent: notYet<ItemsPart['recent']>('Bots'),
    pullRequests: notYet<ItemsPart['pullRequests']>('Bots'),
  };
  return part;
}
