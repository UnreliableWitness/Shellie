import { describe, expect, it, vi } from 'vitest';
import type { GithubBoard } from '../../../shared/types';
import { TrackerError } from '../TrackerError';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { GitHubClient } from './GitHubClient';
import { githubItems, type GitHubScope } from './items';

const BOARD: GithubBoard = {
  number: 3,
  id: 'PVT_board',
  title: 'Shellie Test',
  statusFieldId: 'F_status',
  iterationFieldId: null,
};

const issueNode = (
  number: number,
  extra: Record<string, unknown> = {},
  status: string | null = 'Todo',
  owner = 'Acme',
) => ({
  id: `item${number}`,
  content: {
    __typename: 'Issue',
    number,
    title: `Issue ${number}`,
    url: `https://github.com/${owner}/app/issues/${number}`,
    state: 'OPEN',
    repository: { name: 'app', owner: { login: owner } },
    assignees: { nodes: [] },
    labels: { nodes: [] },
    issueType: null,
    ...extra,
  },
  fieldValues: {
    nodes: status
      ? [
          {
            __typename: 'ProjectV2ItemFieldSingleSelectValue',
            name: status,
            optionId: 'o',
            field: { id: 'F_status', name: 'Status' },
          },
        ]
      : [],
  },
});

const boardPage = (nodes: unknown[], next: string | null = null) => ({
  organization: {
    projectV2: {
      id: 'PVT_board',
      title: 'Shellie Test',
      fields: {
        nodes: [
          {
            __typename: 'ProjectV2SingleSelectField',
            id: 'F_status',
            name: 'Status',
            options: [
              { id: 'o1', name: 'Todo' },
              { id: 'o2', name: 'In Progress' },
              { id: 'o3', name: 'Done' },
            ],
          },
        ],
      },
      items: {
        pageInfo: { hasNextPage: next !== null, endCursor: next },
        nodes,
      },
    },
  },
});

function setup(
  opts: {
    board?: GithubBoard | null;
    kind?: 'organization' | 'user';
    repos?: string[];
  } = {},
) {
  const board = opts.board === undefined ? BOARD : opts.board;
  const client = {
    rest: vi.fn(),
    restAll: vi.fn(),
    graphql: vi.fn(),
  };
  const scope: GitHubScope = {
    owner: 'Acme',
    ownerKind: opts.kind ?? 'organization',
    board,
    repos: async () => opts.repos ?? ['app'],
  };
  const me = vi.fn().mockResolvedValue('Dries');
  return {
    client,
    me,
    items: githubItems(client as unknown as GitHubClient, scope, me),
  };
}

const search = (
  items: ReturnType<typeof setup>['items'],
  scope: 'mine' | 'open' | 'sprint' | 'all',
  text = '',
  iterationPath: string | null = null,
) => items.search({ place: '', scope, text, iterationPath });

describe('githubItems.search with a board', () => {
  it('leaves out drafts, pull requests, other owners and closed issues', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(
      boardPage([
        issueNode(1),
        {
          id: 'd',
          content: { __typename: 'DraftIssue' },
          fieldValues: { nodes: [] },
        },
        {
          id: 'p',
          content: { __typename: 'PullRequest' },
          fieldValues: { nodes: [] },
        },
        issueNode(4, {}, 'Todo', 'Other'),
        issueNode(5, { state: 'CLOSED' }),
        { id: 'n', content: null, fieldValues: { nodes: [] } },
      ]),
    );
    const found = await search(items, 'open');
    expect(found.map((i) => i.id)).toEqual(['1']);
    expect(found[0]).toMatchObject({
      project: 'app',
      state: 'Todo',
      areaPath: '',
      iterationPath: '',
      assignedTo: null,
    });
  });

  it('pages the board with the cursor', async () => {
    const { client, items } = setup();
    client.graphql
      .mockResolvedValueOnce(boardPage([issueNode(1)], 'CUR'))
      .mockResolvedValueOnce(boardPage([issueNode(2)]));
    const found = await search(items, 'open');
    expect(found.map((i) => i.id)).toEqual(['1', '2']);
    expect(client.graphql.mock.calls[1][1]).toMatchObject({ after: 'CUR' });
  });

  it('keeps the read for 30 seconds', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([issueNode(1)]));
    await search(items, 'open');
    await search(items, 'open');
    expect(client.graphql).toHaveBeenCalledTimes(1);
  });

  it("'mine' keeps issues with me among the assignees, any casing; 'open' keeps all", async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(
      boardPage([
        issueNode(1, { assignees: { nodes: [{ login: 'dries' }] } }),
        issueNode(2),
        issueNode(3, {
          assignees: { nodes: [{ login: 'ann' }, { login: 'Dries' }] },
        }),
      ]),
    );
    expect((await search(items, 'mine')).map((i) => i.id)).toEqual(['1', '3']);
    expect((await search(items, 'open')).map((i) => i.id)).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(await search(items, 'sprint')).toEqual([]);
  });

  it("'sprint' keeps the open issues in the current sprint, filtered on text", async () => {
    const { client, items } = setup({
      board: { ...BOARD, iterationFieldId: 'F_iter' },
    });
    const inSprint = (
      number: number,
      iterationId: string,
      extra: Record<string, unknown> = {},
    ) => {
      const n = issueNode(number, extra);
      return {
        ...n,
        fieldValues: {
          nodes: [
            ...n.fieldValues.nodes,
            {
              __typename: 'ProjectV2ItemFieldIterationValue',
              iterationId,
              field: { id: 'F_iter' },
            },
          ],
        },
      };
    };
    client.graphql.mockResolvedValue(
      boardPage([
        inSprint(1, 'it2'),
        inSprint(2, 'it1'),
        issueNode(3),
        inSprint(4, 'it2', { state: 'CLOSED' }),
        inSprint(5, 'it2', { title: 'Fix login' }),
      ]),
    );
    expect((await search(items, 'sprint', '', 'it2')).map((i) => i.id)).toEqual(
      ['1', '5'],
    );
    expect(
      (await search(items, 'sprint', 'login', 'it2')).map((i) => i.id),
    ).toEqual(['5']);
  });

  it("'sprint' is empty between sprints", async () => {
    const { client, items } = setup({
      board: { ...BOARD, iterationFieldId: 'F_iter' },
    });
    client.graphql.mockResolvedValue(boardPage([issueNode(1)]));
    expect(await search(items, 'sprint')).toEqual([]);
  });

  it('filters on title and number, any casing', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(
      boardPage([issueNode(1, { title: 'Fix LOGIN' }), issueNode(22)]),
    );
    expect((await search(items, 'open', 'login')).map((i) => i.id)).toEqual([
      '1',
    ]);
    expect((await search(items, 'open', '22')).map((i) => i.id)).toEqual([
      '22',
    ]);
  });

  it('types an item by issue type, then bug label, then Issue', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(
      boardPage([
        issueNode(1, {
          issueType: { name: 'Task' },
          labels: { nodes: [{ name: 'bug' }] },
        }),
        issueNode(2, { labels: { nodes: [{ name: 'BUG' }] } }),
        issueNode(3),
      ]),
    );
    const found = await search(items, 'open');
    expect(found.map((i) => i.type)).toEqual(['Task', 'Bug', 'Issue']);
    expect(found[1].tags).toEqual(['BUG']);
  });

  it('uses the user root for a user owner', async () => {
    const { client, items } = setup({ kind: 'user' });
    client.graphql.mockResolvedValue({
      user: boardPage([issueNode(1)]).organization,
    });
    expect(await search(items, 'open')).toHaveLength(1);
    expect(client.graphql.mock.calls[0][0]).toContain('user(login');
  });
});

describe('githubItems.search without a board', () => {
  it('reads each repository and drops pull requests', async () => {
    const { client, items } = setup({ board: null });
    client.restAll.mockResolvedValue([
      {
        number: 7,
        title: 'Seven',
        html_url: 'https://github.com/Acme/app/issues/7',
        state: 'open',
        assignees: [{ login: 'dries' }],
        labels: [{ name: 'bug' }],
      },
      {
        number: 8,
        title: 'A pull',
        html_url: 'u',
        state: 'open',
        pull_request: {},
      },
    ]);
    const found = await search(items, 'mine');
    expect(client.restAll).toHaveBeenCalledWith(
      '/repos/Acme/app/issues?state=open',
    );
    expect(found).toEqual([
      expect.objectContaining({
        id: '7',
        type: 'Bug',
        state: 'Open',
        project: 'app',
        assignedTo: 'dries',
        tags: ['bug'],
      }),
    ]);
  });
});

const restIssue = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Issue ${number}`,
  html_url: `https://github.com/Acme/app/issues/${number}`,
  state: 'open',
  assignees: [],
  labels: [],
  updated_at: new Date(Date.UTC(2027, 0, 1, 0, number)).toISOString(),
  ...extra,
});

describe('githubItems.search for everything open', () => {
  it('finds issues that are not on the board; one that is keeps its status', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(
      boardPage([issueNode(1, {}, 'In Progress')]),
    );
    client.restAll.mockResolvedValue([
      restIssue(1),
      restIssue(2),
      restIssue(3, { pull_request: {} }),
    ]);
    expect((await search(items, 'all')).map((i) => [i.id, i.state])).toEqual([
      ['2', 'Open'],
      ['1', 'In Progress'],
    ]);
  });

  it('gives the 50 that changed last, and matches text before that cut', async () => {
    const { client, items } = setup({ board: null });
    client.restAll.mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => restIssue(i + 1)),
    );
    const found = await search(items, 'all');
    expect(found).toHaveLength(50);
    expect(found[0].id).toBe('60');
    expect(found[49].id).toBe('11');
    expect((await search(items, 'all', 'issue 3')).at(-1)?.id).toBe('3');
  });

  it.each([404, 410])(
    'goes on without a repository that answers %s',
    async (status) => {
      const { client, items } = setup({ board: null, repos: ['off', 'app'] });
      client.restAll.mockImplementation(async (url: string) => {
        if (url.includes('/off/'))
          throw new TrackerError(
            status === 404 ? 'not-found' : 'http',
            'no issues',
            status,
          );
        return [restIssue(1)];
      });
      expect((await search(items, 'all')).map((i) => i.id)).toEqual(['1']);
    },
  );

  it('fails when no repository can be seen: the token lost its access', async () => {
    const { client, items } = setup({ board: null, repos: ['app', 'shop'] });
    client.restAll.mockRejectedValue(
      new TrackerError('not-found', 'Not found', 404),
    );
    await expect(search(items, 'all')).rejects.toThrow('Not found');
  });

  it('is empty when issues are switched off everywhere', async () => {
    const { client, items } = setup({ board: null });
    client.restAll.mockRejectedValue(new TrackerError('http', 'off', 410));
    expect(await search(items, 'all')).toEqual([]);
  });

  it('asks for the last changed first: only the first 1,000 are read', async () => {
    const { client, items } = setup({ board: null });
    client.restAll.mockResolvedValue([]);
    await search(items, 'all');
    expect(client.restAll).toHaveBeenCalledWith(
      '/repos/Acme/app/issues?state=open&sort=updated&direction=desc',
    );
  });

  it('fails when a repository could not be read for another reason', async () => {
    const { client, items } = setup({ board: null });
    client.restAll.mockRejectedValue(new TrackerError('http', 'down', 500));
    await expect(search(items, 'all')).rejects.toThrow('down');
  });
});

describe('githubItems.byNumber', () => {
  it('asks each repository and says which is closed', async () => {
    const { client, items } = setup({
      board: null,
      repos: ['app', 'shop', 'off', 'gone'],
    });
    client.rest.mockImplementation(async (_method: string, url: string) => {
      if (url.includes('/app/')) return restIssue(7, { state: 'closed' });
      if (url.includes('/shop/')) return restIssue(7);
      if (url.includes('/off/')) return restIssue(7, { pull_request: {} });
      throw new TrackerError('http', 'deleted', 410);
    });
    expect(
      (await items.byNumber('', 7)).map((i) => [i.project, i.closed]),
    ).toEqual([
      ['app', true],
      ['shop', false],
    ]);
  });
});

describe('githubItems.create', () => {
  const o = { title: 'T', text: 'Body', repo: 'APP' };
  const made = async () => ({ number: 12 });

  it('makes an issue in a repository of the project, a bug by its label, and puts it on the board', async () => {
    const { client, items } = setup();
    client.rest.mockImplementation(made);
    client.graphql.mockImplementation(async (q: string) =>
      q.startsWith('mutation')
        ? { addProjectV2ItemById: { item: { id: 'i' } } }
        : {
            repository: { issue: { id: 'I_12', projectItems: { nodes: [] } } },
          },
    );
    expect(await items.create('', { ...o, type: 'Bug' })).toEqual({
      id: 12,
      place: 'app',
    });
    expect(client.rest).toHaveBeenCalledWith('POST', '/repos/Acme/app/issues', {
      title: 'T',
      body: 'Body',
      labels: ['bug'],
    });
    expect(client.graphql).toHaveBeenLastCalledWith(
      expect.stringContaining('addProjectV2ItemById'),
      { projectId: 'PVT_board', contentId: 'I_12' },
    );
  });

  it('gives it to a person in the call that makes it', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockImplementation(made);
    await items.create('', { ...o, type: 'Issue', assignTo: 'octo' });
    expect(client.rest.mock.calls).toEqual([
      [
        'POST',
        '/repos/Acme/app/issues',
        { title: 'T', body: 'Body', assignees: ['octo'] },
      ],
    ]);
  });

  it('gives a type of the organization as one, and a plain issue nothing', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockImplementation(made);
    await items.create('', { ...o, type: 'Task' });
    expect(client.rest.mock.lastCall?.[2]).toMatchObject({ type: 'Task' });
    await items.create('', { ...o, type: 'Issue' });
    expect(client.rest.mock.lastCall?.[2]).toEqual({
      title: 'T',
      body: 'Body',
    });
  });

  it('is made also when the board refuses it', async () => {
    const { client, items } = setup();
    client.rest.mockImplementation(made);
    client.graphql.mockRejectedValue(new Error('no'));
    expect(await items.create('', { ...o, type: 'Issue' })).toMatchObject({
      id: 12,
    });
  });

  it('makes none in a repository that is not the project’s', async () => {
    const { client, items } = setup();
    await expect(
      items.create('', { ...o, repo: 'other', type: 'Bug' }),
    ).rejects.toThrow('other');
    expect(client.rest).not.toHaveBeenCalled();
    expect(await items.newIn()).toEqual(['app']);
  });
});

describe('githubItems other methods', () => {
  it('list answers for a known repository with null estimates', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockImplementation(async (_m: string, p: string) => {
      if (p.endsWith('/9')) throw new TrackerError('not-found', 'nope');
      return { number: 7, title: 'Seven', html_url: 'u', state: 'open' };
    });
    const got = await items.list('APP', [7, 9]);
    expect(got).toEqual([
      expect.objectContaining({
        id: '7',
        remainingWork: null,
        originalEstimate: null,
        completedWork: null,
      }),
    ]);
    expect(await items.list('other', [7])).toEqual([]);
  });

  it('types lists Issue, Bug and the organization issue types with board states', async () => {
    const { client, items } = setup();
    client.graphql.mockImplementation(async (q: string) =>
      q.includes('issueTypes')
        ? {
            organization: {
              issueTypes: { nodes: [{ name: 'Task' }, { name: 'Bug' }] },
            },
          }
        : boardPage([]),
    );
    const types = await items.types('');
    expect(types.map((t) => t.name)).toEqual(['Issue', 'Bug', 'Task']);
    expect(types[0]).toMatchObject({ color: null, iconUrl: null });
    expect(types[0].states).toEqual([
      { name: 'Todo', color: null, category: 'todo' },
      { name: 'In Progress', color: null, category: 'doing' },
      { name: 'Done', color: null, category: 'done' },
    ]);
  });

  it('types survives a refused issue types query and has Open/Closed without a board', async () => {
    const { client, items } = setup({ board: null });
    client.graphql.mockRejectedValue(new TrackerError('unauthorized', 'no'));
    const types = await items.types('');
    expect(types.map((t) => t.name)).toEqual(['Issue', 'Bug']);
    expect(types[0].states.map((s) => [s.name, s.category])).toEqual([
      ['Open', 'todo'],
      ['Closed', 'done'],
    ]);
  });

  it('typeStates is empty without a board', async () => {
    const { items } = setup({ board: null });
    expect(await items.typeStates('app', 'Issue')).toEqual([]);
  });

  it('forStart answers type, board state and assignee', async () => {
    const { client, items } = setup();
    client.rest.mockResolvedValue({
      number: 1,
      title: 't',
      html_url: 'u',
      state: 'open',
      assignees: [{ login: 'x' }],
      labels: [{ name: 'bug' }],
    });
    client.graphql.mockResolvedValue(
      boardPage([issueNode(1, {}, 'In Progress')]),
    );
    expect(await items.forStart({ place: 'app', id: 1 })).toEqual({
      type: 'Bug',
      state: 'In Progress',
      assignedTo: 'x',
    });
    expect(await items.forStart({ place: 'app', id: 99 })).toMatchObject({
      state: 'Open',
    });
  });

  it('forStart says that an issue is closed, on the board or not', async () => {
    for (const x of [setup(), setup({ board: null })]) {
      x.client.rest.mockResolvedValue({
        number: 1,
        title: 't',
        html_url: 'u',
        state: 'closed',
      });
      x.client.graphql.mockResolvedValue(
        boardPage([issueNode(1, { state: 'CLOSED' }, 'Done')]),
      );
      expect(await x.items.forStart({ place: 'app', id: 1 })).toMatchObject({
        closed: true,
      });
    }
  });

  it('a closed issue on the board shows Closed, not its board Status', async () => {
    const { client, items } = setup();
    client.rest.mockResolvedValue({
      number: 5,
      title: 'Five',
      html_url: 'u',
      state: 'closed',
    });
    client.graphql.mockResolvedValue(
      boardPage([issueNode(5, { state: 'CLOSED' }, 'In Progress')]),
    );
    expect((await items.list('app', [5]))[0].state).toBe('Closed');
    expect(await search(items, 'open')).toEqual([]);
  });

  it('details for an empty body has no texts, and shows what is set', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockResolvedValue({
      number: 1,
      title: 'T',
      html_url: 'https://github.com/Acme/app/issues/1',
      state: 'open',
      body: '',
      labels: [],
    });
    client.restAll.mockResolvedValue([
      { user: { login: 'a' }, created_at: '2026-12-01T00:00:00Z', body: 'hi' },
    ]);
    const d = await items.details({ place: 'app', id: 1 });
    expect(d.texts).toEqual([]);
    expect(d.headline.map((h) => h.label)).toEqual(['Title', 'Type', 'State']);
    expect(d.place).toBe('app');
    expect(d.comments).toEqual([
      {
        author: 'a',
        createdDate: '2026-12-01T00:00:00Z',
        text: 'hi',
        html: false,
      },
    ]);
  });

  it('details with a body, assignee, labels and milestone', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockResolvedValue({
      number: 1,
      title: 'T',
      html_url: 'u',
      state: 'open',
      body: '# Hello',
      assignees: [{ login: 'a' }],
      labels: [{ name: 'x' }, { name: 'y' }],
      milestone: { title: 'M1' },
    });
    client.restAll.mockResolvedValue([]);
    const d = await items.details({ place: 'app', id: 1 });
    expect(d.texts).toEqual([{ label: 'Description', text: '# Hello' }]);
    expect(d.headline.slice(3)).toEqual([
      { label: 'Assigned to', value: 'a' },
      { label: 'Labels', value: 'x, y' },
      { label: 'Milestone', value: 'M1' },
    ]);
  });

  it('estimate, comments, addComment and link', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockImplementation(async (m: string) =>
      m === 'POST'
        ? { id: 55 }
        : { number: 1, title: 't', html_url: 'u', state: 'open' },
    );
    client.restAll.mockResolvedValue([
      { user: { login: 'a' }, created_at: 'd', body: 'b' },
    ]);
    const key = { place: 'app', id: 1 };
    expect(await items.estimate(key)).toEqual({
      type: 'Issue',
      originalEstimate: null,
      remainingWork: null,
      completedWork: null,
    });
    expect(await items.comments(key)).toEqual([
      { author: 'a', createdDate: 'd', text: 'b' },
    ]);
    expect(await items.addComment(key, 'yo')).toEqual({ id: 55 });
    expect(client.rest).toHaveBeenCalledWith(
      'POST',
      '/repos/Acme/app/issues/1/comments',
      {
        body: 'yo',
      },
    );
    expect(items.link(key)).toBe('https://github.com/Acme/app/issues/1');
  });
});

describe('githubItems.update', () => {
  const key = { place: 'app', id: 1 };

  it('adds an assignee', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockResolvedValue({});
    await items.update(key, { assignedTo: 'dries' });
    expect(client.rest).toHaveBeenCalledWith(
      'POST',
      '/repos/Acme/app/issues/1/assignees',
      {
        assignees: ['dries'],
      },
    );
  });

  it('takes one person off, and leaves whoever else is on it', async () => {
    const { client, items } = setup({ board: null });
    client.rest.mockResolvedValue({});
    await items.update(key, { unassign: 'an', rev: 4 });
    expect(client.rest.mock.calls).toEqual([
      ['DELETE', '/repos/Acme/app/issues/1/assignees', { assignees: ['an'] }],
    ]);
  });

  it('a fresh read for a start does not use the board as it was', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([issueNode(1)]));
    client.rest.mockResolvedValue({ number: 1, state: 'open', assignees: [] });
    await items.forStart(key);
    client.graphql.mockResolvedValue(
      boardPage([issueNode(1, {}, 'In Progress')]),
    );
    expect((await items.forStart(key)).state).toBe('Todo');
    expect((await items.forStart(key, { fresh: true })).state).toBe(
      'In Progress',
    );
  });

  it('adds the issue to the board before moving it', async () => {
    const { client, items } = setup();
    const calls: string[] = [];
    client.graphql.mockImplementation(async (q: string) => {
      if (q.includes('projectItems')) {
        calls.push('find');
        return {
          repository: { issue: { id: 'I1', projectItems: { nodes: [] } } },
        };
      }
      if (q.includes('addProjectV2ItemById')) {
        calls.push('add');
        return { addProjectV2ItemById: { item: { id: 'NEW' } } };
      }
      if (q.includes('updateProjectV2ItemFieldValue')) {
        calls.push('move');
        return {};
      }
      calls.push('board');
      return boardPage([]);
    });
    await items.update(key, { state: 'In Progress' });
    expect(calls).toEqual(['board', 'find', 'add', 'move']);
    const move = client.graphql.mock.calls.find((c) =>
      c[0].includes('updateProjectV2ItemFieldValue'),
    )!;
    expect(move[1]).toEqual({
      projectId: 'PVT_board',
      itemId: 'NEW',
      fieldId: 'F_status',
      optionId: 'o2',
    });
  });

  it('moves an issue already on the board without adding it, then drops the cache', async () => {
    const { client, items } = setup();
    client.graphql.mockImplementation(async (q: string) => {
      if (q.includes('projectItems'))
        return {
          repository: {
            issue: {
              id: 'I1',
              projectItems: {
                nodes: [{ id: 'EXIST', project: { id: 'PVT_board' } }],
              },
            },
          },
        };
      if (q.includes('updateProjectV2ItemFieldValue')) return {};
      return boardPage([]);
    });
    await items.update(key, { state: 'Done' });
    expect(
      client.graphql.mock.calls.some((c) =>
        c[0].includes('addProjectV2ItemById'),
      ),
    ).toBe(false);
    const before = client.graphql.mock.calls.length;
    await search(items, 'open');
    expect(client.graphql.mock.calls.length).toBeGreaterThan(before);
  });

  it('refuses an unknown status with a conflict and changes nothing', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([]));
    await expect(items.update(key, { state: 'Nope' })).rejects.toMatchObject({
      kind: 'conflict',
      message: 'The board has no status "Nope".',
    });
    expect(client.graphql).toHaveBeenCalledTimes(1);
  });

  it('makes no GraphQL call without a Status field', async () => {
    const noStatus = setup({ board: { ...BOARD, statusFieldId: null } });
    await noStatus.items.update(key, { state: 'Done' });
    const noBoard = setup({ board: null });
    await noBoard.items.update(key, { state: 'Done' });
    expect(noStatus.client.graphql).not.toHaveBeenCalled();
    expect(noBoard.client.graphql).not.toHaveBeenCalled();
  });
});

describe('githubItems review points', () => {
  const key = { place: 'app', id: 1 };

  it('two searches at once share one board read, and a failed read is retried', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([issueNode(1)]));
    await Promise.all([search(items, 'open'), search(items, 'open')]);
    expect(client.graphql).toHaveBeenCalledTimes(1);

    const again = setup();
    again.client.graphql
      .mockRejectedValueOnce(new TrackerError('http', 'boom'))
      .mockResolvedValueOnce(boardPage([issueNode(1)]));
    await expect(search(again.items, 'open')).rejects.toThrow('boom');
    expect(await search(again.items, 'open')).toHaveLength(1);
    expect(again.client.graphql).toHaveBeenCalledTimes(2);
  });

  it('an assignee-only update drops the board cache', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([issueNode(1)]));
    client.rest.mockResolvedValue({});
    await search(items, 'open');
    await items.update(key, { assignedTo: 'dries' });
    await search(items, 'open');
    expect(client.graphql).toHaveBeenCalledTimes(2);
  });

  it('an unknown state changes nothing, not even the assignee', async () => {
    const { client, items } = setup();
    client.graphql.mockResolvedValue(boardPage([]));
    await expect(
      items.update(key, { assignedTo: 'dries', state: 'Nope' }),
    ).rejects.toMatchObject({ kind: 'conflict' });
    expect(client.rest).not.toHaveBeenCalled();
  });

  it('a missing issue is not-found, not a TypeError', async () => {
    for (const missing of [
      { repository: null },
      { repository: { issue: null } },
    ]) {
      const { client, items } = setup();
      client.graphql.mockImplementation(async (q: string) =>
        q.includes('projectItems') ? missing : boardPage([]),
      );
      await expect(items.update(key, { state: 'Done' })).rejects.toMatchObject({
        kind: 'not-found',
        message: 'This issue is no longer on GitHub.',
      });
    }
  });

  it('types swallows a refused issue types query but not an unreachable one', async () => {
    for (const kind of ['unauthorized', 'http', 'not-found'] as const) {
      const { client, items } = setup({ board: null });
      client.graphql.mockRejectedValue(new TrackerError(kind, 'no'));
      expect((await items.types('')).map((t) => t.name)).toEqual([
        'Issue',
        'Bug',
      ]);
    }
    const { client, items } = setup({ board: null });
    client.graphql.mockRejectedValue(new TrackerError('unreachable', 'down'));
    await expect(items.types('')).rejects.toMatchObject({
      kind: 'unreachable',
    });
  });
});

describe('githubItems for bots', () => {
  const UPDATED = '2026-12-17T09:00:00Z';
  const restIssue = (
    repo: string,
    number: number,
    over: Record<string, unknown> = {},
  ) => ({
    number,
    title: `Issue ${number}`,
    html_url: `https://github.com/acme/${repo}/issues/${number}`,
    repository_url: `https://api.github.com/repos/acme/${repo}`,
    state: 'open',
    labels: [],
    created_at: '2026-12-16T08:00:00Z',
    updated_at: UPDATED,
    closed_at: null,
    ...over,
  });
  const make = (
    rest: Record<string, FakeAnswer>,
    graphql?: Parameters<typeof fakeGithub>[1],
  ) => {
    const gh = fakeGithub(rest, graphql);
    const client = new GitHubClient(async () => 't', gh.fetch);
    const items = githubItems(
      client,
      {
        owner: 'acme',
        ownerKind: 'organization',
        board: null,
        repos: async () => ['web', 'api'],
      },
      async () => 'me',
    );
    return { items, calls: gh.calls };
  };

  it('reads #3 of each repository as its own item', async () => {
    const { items } = make({
      'GET /repos/acme/web/issues/3': {
        body: restIssue('web', 3, { labels: [{ name: 'bug' }, 'triaging'] }),
      },
      'GET /repos/acme/api/issues/3': {
        body: restIssue('api', 3, {
          state: 'closed',
          closed_at: '2026-12-17T08:30:00Z',
          type: { name: 'Feature' },
        }),
      },
    });
    expect(await items.forBot('Shellie', 3, 'web')).toEqual({
      id: 3,
      rev: Date.parse(UPDATED),
      project: 'web',
      repo: 'web',
      type: 'Bug',
      title: 'Issue 3',
      state: 'Open',
      tags: ['bug', 'triaging'],
      createdDate: '2026-12-16T08:00:00Z',
      changedDate: UPDATED,
      changedBy: null,
      closedDate: null,
    });
    expect(await items.forBot('Shellie', 3, 'api')).toMatchObject({
      repo: 'api',
      type: 'Feature',
      state: 'Closed',
      closedDate: '2026-12-17T08:30:00Z',
    });
  });

  it('has no item that is gone, moved, a pull request, or outside the project', async () => {
    const { items, calls } = make({
      'GET /repos/acme/web/issues/4': { status: 410, body: {} },
      'GET /repos/acme/web/issues/6': { body: restIssue('other', 6) },
      'GET /repos/acme/web/issues/7': {
        body: restIssue('web', 7, { pull_request: {} }),
      },
    });
    expect(await items.forBot('S', 4, 'web')).toBeNull();
    expect(await items.forBot('S', 5, 'web')).toBeNull();
    expect(await items.forBot('S', 6, 'web')).toBeNull();
    expect(await items.forBot('S', 7, 'web')).toBeNull();
    expect(await items.forBot('S', 3, 'elsewhere')).toBeNull();
    expect(await items.forBot('S', 3, null)).toBeNull();
    expect(calls).toHaveLength(4);
  });

  it('gives the most recently changed issues of the repositories, at most 200', async () => {
    const { items, calls } = make({
      'GET /search/issues': {
        body: {
          items: [
            restIssue('web', 3, { updated_at: '2026-12-17T08:00:00Z' }),
            restIssue('api', 3, { updated_at: '2026-12-17T09:00:00Z' }),
          ],
        },
      },
    });
    const recent = await items.recent('S', 500);
    expect(recent.map((i) => i.repo)).toEqual(['api', 'web']);
    const p = new URL(`https://x${calls[0].path}`).searchParams;
    expect(p.get('q')).toBe('is:issue repo:acme/web repo:acme/api');
    expect([p.get('sort'), p.get('order')]).toEqual(['updated', 'desc']);
    expect(await items.recent('S', 0)).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('gives the open and merged pull requests of the project’s repositories linked to an issue, each once', async () => {
    const pull = (n: number, over: Record<string, unknown> = {}) => ({
      __typename: 'PullRequest',
      number: n,
      title: `PR ${n}`,
      body: 'Closes #3',
      state: 'MERGED',
      merged: true,
      closedAt: '2026-12-16T12:00:00Z',
      baseRefOid: 'b'.repeat(40),
      repository: { name: 'web', owner: { login: 'Acme' } },
      mergeCommit: {
        oid: 'm'.repeat(40),
        parents: { nodes: [{ oid: 'p'.repeat(40) }] },
      },
      ...over,
    });
    let asked: Record<string, unknown> = {};
    const { items } = make({}, (query, vars) => {
      asked = vars;
      expect(query).toContain('closedByPullRequestsReferences');
      expect(query).toContain('CROSS_REFERENCED_EVENT');
      return {
        body: {
          data: {
            repository: {
              issue: {
                closedByPullRequestsReferences: { nodes: [pull(8)] },
                timelineItems: {
                  nodes: [
                    { source: pull(8) },
                    {
                      source: pull(9, {
                        state: 'OPEN',
                        merged: false,
                        closedAt: null,
                        mergeCommit: null,
                        repository: { name: 'api', owner: { login: 'acme' } },
                      }),
                    },
                    { source: pull(10, { state: 'CLOSED', merged: false }) },
                    {
                      source: pull(11, {
                        repository: { name: 'x', owner: { login: 'other' } },
                      }),
                    },
                    {
                      source: pull(13, {
                        repository: {
                          name: 'not-added',
                          owner: { login: 'acme' },
                        },
                      }),
                    },
                    { source: { __typename: 'Issue', number: 12 } },
                    {},
                  ],
                },
              },
            },
          },
        },
      };
    });
    const prs = await items.pullRequests('S', 3, 'web');
    expect(asked).toEqual({ owner: 'acme', name: 'web', number: 3 });
    expect(prs).toEqual([
      {
        id: 8,
        repo: 'web',
        repoId: 'web',
        title: 'PR 8',
        description: 'Closes #3',
        merged: true,
        closedDate: '2026-12-16T12:00:00Z',
        base: 'p'.repeat(40),
        head: 'm'.repeat(40),
      },
      {
        id: 9,
        repo: 'api',
        repoId: 'api',
        title: 'PR 9',
        description: 'Closes #3',
        merged: false,
        closedDate: null,
        base: 'b'.repeat(40),
        head: null,
      },
    ]);
    expect(await items.pullRequests('S', 3, null)).toEqual([]);
  });
});
