import { describe, expect, it, vi } from 'vitest';
import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from './AzureDevOpsTracker';
import type { Tracker } from './Tracker';

type Part = keyof Tracker;
// The last, optional column is what reaches the client when it differs from what the part is given.
const table: [Part, string, keyof AdoClient, unknown[], unknown[]?][] = [
  ['repos', 'probe', 'verify', ['P']],
  ['sprints', 'current', 'currentIteration', ['P', 'Team']],
  ['sprints', 'sprint', 'sprint', ['P', 'it-2', 'Team']],
  ['sprints', 'list', 'allIterations', ['P']],
  ['repos', 'myId', 'me', []],
  ['repos', 'myTeams', 'myTeams', ['P']],
  ['items', 'list', 'workItems', ['P', [1, 2]]],
  [
    'items',
    'search',
    'searchWorkItems',
    [{ place: 'P', text: 'x' }],
    [{ project: 'P', text: 'x' }],
  ],
  ['items', 'icon', 'iconDataUrl', ['https://i']],
  ['items', 'forStart', 'workItemForStart', [{ place: 'P', id: 7 }], [7]],
  [
    'items',
    'update',
    'updateWorkItem',
    [{ place: 'P', id: 7 }, { state: 'Active' }],
    [7, { state: 'Active' }],
  ],
  ['items', 'estimate', 'workItemEstimate', [{ place: 'P', id: 7 }], [7]],
  ['repos', 'whoAmI', 'whoAmI', []],
  ['repos', 'list', 'repositories', ['P']],
  ['repos', 'memberIds', 'teamMemberIds', ['P']],
  ['wiki', 'wikis', 'wikis', ['P']],
  ['wiki', 'wikiPages', 'wikiPages', ['P', 'w1']],
  ['pulls', 'createForBot', 'createPullRequest', ['P', 'r', { title: 't' }]],
  ['pulls', 'get', 'pullRequest', ['P', 'r', 7]],
  [
    'items',
    'addComment',
    'addComment',
    [{ place: 'P', id: 7 }, 'hi'],
    ['P', 7, 'hi'],
  ],
  ['items', 'comments', 'workItemComments', [{ place: 'P', id: 7 }], ['P', 7]],
  // Work item and pull request ids are the organization's: no repository reaches the client.
  ['items', 'forBot', 'workItemForBot', ['P', 7, null], ['P', 7]],
  ['pulls', 'forBot', 'botPullRequest', ['P', 9, null], ['P', 9]],
  [
    'marks',
    'updateItemTags',
    'updateWorkItemTags',
    [7, 12, ['a'], null],
    [7, 12, ['a']],
  ],
  [
    'marks',
    'botCandidates',
    'botCandidates',
    ['P', '2026-12-05T09:00:00Z'],
    ['P', '2026-12-05T09:00:00Z', undefined, undefined],
  ],
  // What this computer leaves alone reaches Azure DevOps as the ids among the keys, as before keys had a repository.
  [
    'marks',
    'botCandidates',
    'botCandidates',
    ['P', '2026-12-05T09:00:00Z', ['7', 'web#3', '1000000009']],
    ['P', '2026-12-05T09:00:00Z', [7, 1000000009], undefined],
  ],
  [
    'marks',
    'keeperCandidates',
    'keeperCandidates',
    ['P', '2026-12-05T09:00:00Z', ['20'], { done: 'd' }],
    ['P', '2026-12-05T09:00:00Z', [20], { done: 'd' }],
  ],
  ['items', 'pullRequests', 'itemPullRequests', ['P', 7, null], ['P', 7]],
  [
    'marks',
    'taggedItems',
    'taggedItems',
    ['P', { all: ['a'], none: ['b'] }, ['7', 'web#3']],
    ['P', { all: ['a'], none: ['b'] }, [7]],
  ],
  // Visibility is the project's on Azure DevOps: the repository does not reach the client.
  ['repos', 'isPublic', 'projectIsPublic', ['P', 'web'], ['P']],
  [
    'marks',
    'staleBotClaims',
    'staleBotClaims',
    ['P', '2026-12-05T09:00:00Z', '2026-12-05T09:30:00Z'],
  ],
  ['items', 'recent', 'recentWorkItems', ['P', 200]],
];

describe('AzureDevOpsTracker', () => {
  it('has exactly the seven parts', () => {
    expect(
      Object.keys(new AzureDevOpsTracker({} as AdoClient, '')).sort(),
    ).toEqual([
      'builds',
      'items',
      'marks',
      'pulls',
      'repos',
      'sprints',
      'wiki',
    ]);
  });

  it.each(table)(
    '%s.%s delegates to AdoClient.%s',
    async (part, name, clientName, args, clientArgs = args) => {
      const fn = vi.fn().mockResolvedValue('result');
      const tracker = new AzureDevOpsTracker(
        {
          [clientName]: fn,
        } as unknown as AdoClient,
        '',
      );
      const call = (tracker[part] as unknown as Record<string, unknown>)[
        name
      ] as (...a: unknown[]) => Promise<unknown>;
      await expect(call(...args)).resolves.toBe('result');
      expect(fn).toHaveBeenCalledWith(...clientArgs);
    },
  );

  it('pulls.active gives Home rows, without the pull requests Azure DevOps named no id or repository of', async () => {
    const activePullRequests = vi.fn().mockResolvedValue([
      {
        pullRequestId: 4,
        title: 'Fix',
        repository: { name: 'web' },
        createdBy: { id: 'anna', displayName: 'Anna' },
        reviewers: [{ id: 'me', vote: -10 }],
      },
      { title: 'no id' },
    ]);
    const tracker = new AzureDevOpsTracker(
      { activePullRequests } as unknown as AdoClient,
      'https://dev.azure.com/acme',
    );
    await expect(
      tracker.pulls.active('P', { reviewerId: 'me' }),
    ).resolves.toEqual([
      {
        id: 4,
        title: 'Fix',
        createdAt: '',
        isDraft: false,
        conflicts: false,
        repo: 'web',
        author: { id: 'anna', name: 'Anna' },
        reviewers: [{ id: 'me', vote: 'rejected' }],
        url: 'https://dev.azure.com/acme/P/_git/web/pullrequest/4',
      },
    ]);
    expect(activePullRequests).toHaveBeenCalledWith('P', { reviewerId: 'me' });
  });

  it('marks.refsWithCreator asks once and keeps what a pick keeps', async () => {
    const refs = [
      { name: 'shellie/bots/x/build-2', creator: 'Ann' },
      { name: 'shellie/bots/x/pr-1', creator: 'Bo' },
    ];
    const fn = vi.fn().mockResolvedValue(refs);
    const tracker = new AzureDevOpsTracker(
      { refsUnder: fn } as unknown as AdoClient,
      '',
    );
    expect(await tracker.marks.refsWithCreator('P', 'r', 'shellie/')).toBe(
      refs,
    );
    expect(
      await tracker.marks.refsWithCreator('P', 'r', 'shellie/', (n) =>
        n.filter((x) => x.includes('build')),
      ),
    ).toEqual([refs[0]]);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('P', 'r', 'shellie/');
  });

  it('pulls.workItems names each linked item without a repository', async () => {
    const pullRequestWorkItems = vi.fn().mockResolvedValue([12, 13]);
    const tracker = new AzureDevOpsTracker(
      { pullRequestWorkItems } as unknown as AdoClient,
      '',
    );
    await expect(tracker.pulls.workItems('P', 'r', 9)).resolves.toEqual([
      { repo: null, id: 12 },
      { repo: null, id: 13 },
    ]);
    expect(pullRequestWorkItems).toHaveBeenCalledWith('P', 'r', 9);
  });

  it('mine asks for my items in the sprints, then reads them', async () => {
    const assignedInIterations = vi.fn().mockResolvedValue([1, 2]);
    const workItems = vi.fn().mockResolvedValue(['one', 'two']);
    const tracker = new AzureDevOpsTracker(
      { assignedInIterations, workItems } as unknown as AdoClient,
      '',
    );
    const sprint = (path: string) => ({
      id: path,
      name: path,
      path,
      startDate: null,
      finishDate: null,
    });
    await expect(
      tracker.sprints.mine('P', [sprint('P\\S1'), sprint('P\\S2')]),
    ).resolves.toEqual(['one', 'two']);
    expect(assignedInIterations).toHaveBeenCalledWith('P', ['P\\S1', 'P\\S2']);
    expect(workItems).toHaveBeenCalledWith('P', [1, 2]);
  });

  it('mine reads no items when none of mine are in the sprints', async () => {
    const workItems = vi.fn();
    const tracker = new AzureDevOpsTracker(
      {
        assignedInIterations: vi.fn().mockResolvedValue([]),
        workItems,
      } as unknown as AdoClient,
      '',
    );
    await expect(tracker.sprints.mine('P', [])).resolves.toEqual([]);
    expect(workItems).not.toHaveBeenCalled();
  });

  it('details gives the client details as text', async () => {
    const workItemDetails = vi.fn().mockResolvedValue({
      fields: { 'System.Title': 'Login fails', 'System.TeamProject': 'P' },
      url: null,
      links: [],
      comments: [],
    });
    const tracker = new AzureDevOpsTracker(
      {
        workItemDetails,
      } as unknown as AdoClient,
      '',
    );
    const d = await tracker.items.details({ place: 'P', id: 7 });
    expect(workItemDetails).toHaveBeenCalledWith(7);
    expect(d.title).toBe('Login fails');
    expect(d.place).toBe('P');
  });

  it("types gives state categories in Shellie's words", async () => {
    const workItemTypes = vi.fn().mockResolvedValue([
      {
        name: 'Bug',
        color: null,
        iconUrl: null,
        states: [
          { name: 'New', color: null, category: 'Proposed' },
          { name: 'Active', color: null, category: 'InProgress' },
          { name: 'Resolved', color: null, category: 'Resolved' },
          { name: 'Closed', color: null, category: 'Completed' },
          { name: 'Gone', color: null, category: 'Removed' },
          { name: 'Odd', color: null, category: 'Custom' },
          { name: 'None', color: null, category: null },
        ],
      },
    ]);
    const tracker = new AzureDevOpsTracker(
      {
        workItemTypes,
      } as unknown as AdoClient,
      '',
    );
    const [bug] = await tracker.items.types('P');
    expect(workItemTypes).toHaveBeenCalledWith('P');
    expect(bug.states.map((s) => s.category)).toEqual([
      'todo',
      'doing',
      'review',
      'done',
      'removed',
      null,
      null,
    ]);
  });

  it("typeStates gives state categories in Shellie's words", async () => {
    const typeStates = vi.fn().mockResolvedValue([
      { name: 'New', category: 'Proposed' },
      { name: 'Resolved', category: 'Resolved' },
      { name: 'Odd', category: null },
    ]);
    const tracker = new AzureDevOpsTracker(
      {
        typeStates,
      } as unknown as AdoClient,
      '',
    );
    await expect(tracker.items.typeStates('P', 'Bug')).resolves.toEqual([
      { name: 'New', category: 'todo' },
      { name: 'Resolved', category: 'review' },
      { name: 'Odd', category: null },
    ]);
    expect(typeStates).toHaveBeenCalledWith('P', 'Bug');
  });
});
