import { describe, expect, it, vi } from 'vitest';
import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from './AzureDevOpsTracker';
import type { Tracker } from './Tracker';

const table: [keyof Tracker, keyof AdoClient, unknown[]][] = [
  ['probe', 'verify', ['P']],
  ['currentIteration', 'currentIteration', ['P', 'Team']],
  ['iteration', 'sprint', ['P', 'it-2', 'Team']],
  ['iterations', 'iterations', ['P']],
  ['allIterations', 'allIterations', ['P']],
  ['items', 'workItems', ['P', [1, 2]]],
  ['searchItems', 'searchWorkItems', [{ project: 'P', text: 'x' }]],
  ['iconDataUrl', 'iconDataUrl', ['https://i']],
  ['itemForStart', 'workItemForStart', [7]],
  ['itemDetails', 'workItemDetails', [7]],
  ['updateItem', 'updateWorkItem', [7, { state: 'Active' }]],
  ['itemEstimate', 'workItemEstimate', [7]],
  ['repositoryId', 'repositoryId', ['P', 'repo']],
  ['wikis', 'wikis', ['P']],
  ['wikiPages', 'wikiPages', ['P', 'w1']],
  ['findActivePullRequest', 'findActivePullRequest', ['P', 'r', 'b']],
  ['createPullRequest', 'createPullRequest', ['P', 'r', { title: 't' }]],
  ['pullRequest', 'pullRequest', ['P', 'r', 7]],
  ['addItemComment', 'addComment', ['P', 7, 'hi']],
  ['itemComments', 'workItemComments', ['P', 7]],
  ['itemForBot', 'workItemForBot', ['P', 7]],
  ['updateItemTags', 'updateWorkItemTags', [7, 12, ['a']]],
  ['botCandidates', 'botCandidates', ['P', '2026-12-05T09:00:00Z']],
  ['keeperCandidates', 'keeperCandidates', ['P', '2026-12-05T09:00:00Z']],
  ['itemPullRequests', 'itemPullRequests', ['P', 7]],
  [
    'staleBotClaims',
    'staleBotClaims',
    ['P', '2026-12-05T09:00:00Z', '2026-12-05T09:30:00Z'],
  ],
  ['recentItems', 'recentWorkItems', ['P', 200]],
];

describe('AzureDevOpsTracker', () => {
  it.each(table)(
    '%s delegates to AdoClient.%s',
    async (name, clientName, args) => {
      const fn = vi.fn().mockResolvedValue('result');
      const tracker = new AzureDevOpsTracker({
        [clientName]: fn,
      } as unknown as AdoClient);
      const call = tracker[name] as (...a: unknown[]) => Promise<unknown>;
      await expect(call(...args)).resolves.toBe('result');
      expect(fn).toHaveBeenCalledWith(...args);
    },
  );

  it("itemTypes gives state categories in Shellie's words", async () => {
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
    const tracker = new AzureDevOpsTracker({
      workItemTypes,
    } as unknown as AdoClient);
    const [bug] = await tracker.itemTypes('P');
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
    const tracker = new AzureDevOpsTracker({
      typeStates,
    } as unknown as AdoClient);
    await expect(tracker.typeStates('P', 'Bug')).resolves.toEqual([
      { name: 'New', category: 'todo' },
      { name: 'Resolved', category: 'review' },
      { name: 'Odd', category: null },
    ]);
    expect(typeStates).toHaveBeenCalledWith('P', 'Bug');
  });
});
