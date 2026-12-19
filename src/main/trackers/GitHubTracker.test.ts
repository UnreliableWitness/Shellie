import { describe, expect, it, vi } from 'vitest';
import type { GitHubClient } from './github/GitHubClient';
import { NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import { GitHubTracker } from './GitHubTracker';

describe('GitHubTracker without repositories', () => {
  const tracker = new GitHubTracker(
    {
      rest: vi.fn(),
      restAll: vi.fn(),
      graphql: vi.fn(),
    } as unknown as GitHubClient,
    {
      owner: 'Acme',
      ownerKind: 'organization',
      board: null,
      repos: async () => [],
    },
    NO_WIKI_CLONES,
  );
  it('has no wikis and no builds, and asks nothing', async () => {
    expect(await tracker.wiki.wikis('x')).toEqual([]);
    expect(
      await tracker.builds.failedBuilds('x', '2026-12-01T00:00:00Z'),
    ).toEqual([]);
  });
});

describe('GitHubTracker sprints', () => {
  const board = (iterationFieldId: string | null) => ({
    number: 3,
    id: 'PVT_board',
    title: 'Shellie Test',
    statusFieldId: 'F_status',
    iterationFieldId,
  });
  const make = (b: ReturnType<typeof board> | null) => {
    const graphql = vi.fn(async () => ({
      organization: {
        projectV2: {
          id: 'PVT_board',
          title: 'Shellie Test',
          fields: {
            nodes: [
              {
                __typename: 'ProjectV2IterationField',
                id: 'F_iter',
                name: 'Sprint',
                configuration: {
                  iterations: [
                    {
                      id: 'it2',
                      title: 'Sprint 2',
                      startDate: '2026-12-15',
                      duration: 14,
                    },
                  ],
                  completedIterations: [],
                },
              },
            ],
          },
          items: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [],
          },
        },
      },
    }));
    const tracker = new GitHubTracker(
      { rest: vi.fn(), restAll: vi.fn(), graphql } as unknown as GitHubClient,
      {
        owner: 'Acme',
        ownerKind: 'organization',
        board: b,
        repos: async () => [],
      },
      NO_WIKI_CLONES,
    );
    return { tracker, graphql };
  };

  it('has none without a board or without an iteration field', () => {
    expect(make(null).tracker.sprints).toBeNull();
    expect(make(board(null)).tracker.sprints).toBeNull();
  });

  it('reads the board once for issues and sprints', async () => {
    const { tracker, graphql } = make(board('F_iter'));
    const [list] = await Promise.all([
      tracker.sprints!.list('p'),
      tracker.items.search({
        place: '',
        scope: 'open',
        text: '',
        iterationPath: null,
      }),
    ]);
    expect(list.map((s) => s.name)).toEqual(['Sprint 2']);
    expect(graphql).toHaveBeenCalledTimes(1);
  });
});
