import { describe, expect, it, vi } from 'vitest';
import type { GithubBoard } from '../../../shared/types';
import type { GitHubClient } from './GitHubClient';
import { BoardReader, boardQuery } from './board';

const BOARD: GithubBoard = {
  number: 3,
  id: 'PVT_board',
  title: 'Shellie Test',
  statusFieldId: 'F_status',
  iterationFieldId: null,
};

const page = {
  organization: {
    projectV2: {
      id: 'PVT_board',
      title: 'Shellie Test',
      fields: { nodes: [] },
      items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
    },
  },
};

describe('BoardReader.drop', () => {
  it('keeps a read that was already in flight out of the cache', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const graphql = vi
      .fn()
      .mockImplementationOnce(async () => {
        await gate;
        return page;
      })
      .mockResolvedValue(page);
    const reader = new BoardReader(
      { graphql } as unknown as GitHubClient,
      'Acme',
      'organization',
      BOARD,
    );
    const first = reader.read();
    reader.drop();
    release();
    await expect(first).resolves.toBeTruthy();
    await reader.read();
    expect(graphql).toHaveBeenCalledTimes(2);
  });

  it('still caches a read that no drop interrupted', async () => {
    const graphql = vi.fn().mockResolvedValue(page);
    const reader = new BoardReader(
      { graphql } as unknown as GitHubClient,
      'Acme',
      'organization',
      BOARD,
    );
    await reader.read();
    await reader.read();
    expect(graphql).toHaveBeenCalledTimes(1);
  });
});

/** The shape GitHub answers with for the test board (recorded 2026-12-17). */
const SPRINT_BOARD: GithubBoard = { ...BOARD, iterationFieldId: 'F_sprint' };

const iterationValue = (iterationId: string) => ({
  __typename: 'ProjectV2ItemFieldIterationValue',
  iterationId,
  field: { id: 'F_sprint' },
});
const statusValue = (name: string) => ({
  __typename: 'ProjectV2ItemFieldSingleSelectValue',
  name,
  optionId: 'o',
  field: { id: 'F_status', name: 'Status' },
});
const issue = (
  number: number,
  values: unknown[],
  extra: Record<string, unknown> = {},
) => ({
  id: `PVTI_${number}`,
  content: {
    __typename: 'Issue',
    number,
    title: `Issue ${number}`,
    url: `https://github.com/Acme/app/issues/${number}`,
    state: 'OPEN',
    stateReason: null,
    parent: null,
    repository: { name: 'app', owner: { login: 'Acme' } },
    assignees: { nodes: [] },
    labels: { nodes: [] },
    issueType: null,
    ...extra,
  },
  fieldValues: { nodes: values },
});

const sprintPage = {
  organization: {
    projectV2: {
      id: 'PVT_board',
      title: 'Shellie Test',
      fields: {
        nodes: [
          { __typename: 'ProjectV2Field' },
          {
            __typename: 'ProjectV2SingleSelectField',
            id: 'F_status',
            name: 'Status',
            options: [
              { id: 'o1', name: 'Todo' },
              { id: 'o3', name: 'Done' },
            ],
          },
          {
            __typename: 'ProjectV2IterationField',
            id: 'F_sprint',
            name: 'Sprint',
            configuration: {
              iterations: [
                {
                  id: '710ab270',
                  title: 'Sprint 2',
                  startDate: '2026-12-14',
                  duration: 14,
                },
                {
                  id: 'd534e34e',
                  title: 'Sprint 3',
                  startDate: '2026-12-28',
                  duration: 14,
                },
              ],
              completedIterations: [
                {
                  id: '135faa9e',
                  title: 'Sprint 1',
                  startDate: '2026-11-30',
                  duration: 14,
                },
              ],
            },
          },
        ],
      },
      items: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [
          issue(1, [statusValue('Todo'), iterationValue('710ab270')]),
          issue(2, [statusValue('Done'), iterationValue('135faa9e')]),
          issue(3, [statusValue('Todo')]),
          issue(4, [statusValue('Done'), iterationValue('710ab270')], {
            state: 'CLOSED',
            stateReason: 'COMPLETED',
          }),
          issue(5, [iterationValue('710ab270')], {
            state: 'CLOSED',
            stateReason: 'NOT_PLANNED',
          }),
          issue(6, [iterationValue('710ab270')], {
            parent: {
              number: 1,
              repository: { name: 'app', owner: { login: 'acme' } },
            },
          }),
          issue(7, [], {
            parent: {
              number: 9,
              repository: { name: 'lib', owner: { login: 'Other' } },
            },
          }),
          issue(8, [], { state: 'CLOSED', stateReason: 'DUPLICATE' }),
          issue(9, [
            {
              __typename: 'ProjectV2ItemFieldIterationValue',
              iterationId: 'elsewhere',
              field: { id: 'F_other_iteration' },
            },
          ]),
        ],
      },
    },
  },
};

const readSprints = (board: GithubBoard = SPRINT_BOARD) =>
  new BoardReader(
    {
      graphql: vi.fn().mockResolvedValue(sprintPage),
    } as unknown as GitHubClient,
    'Acme',
    'organization',
    board,
  ).read();

describe('BoardReader sprints, closed issues and parents', () => {
  it('asks for iterations, iteration values, state and parent', () => {
    const q = boardQuery('organization');
    expect(q).toContain(
      'configuration{ iterations{ id title startDate duration } completedIterations{ id title startDate duration } }',
    );
    expect(q).toContain('... on ProjectV2ItemFieldIterationValue{ iterationId');
    expect(q).toContain('stateReason');
    expect(q).toContain('parent{ number repository{ name owner{ login } } }');
  });

  it('reads the iterations of the stored iteration field, completed ones marked', async () => {
    const read = await readSprints();
    expect(read.iterations).toEqual([
      {
        id: '710ab270',
        title: 'Sprint 2',
        startDate: '2026-12-14',
        duration: 14,
        completed: false,
      },
      {
        id: 'd534e34e',
        title: 'Sprint 3',
        startDate: '2026-12-28',
        duration: 14,
        completed: false,
      },
      {
        id: '135faa9e',
        title: 'Sprint 1',
        startDate: '2026-11-30',
        duration: 14,
        completed: true,
      },
    ]);
  });

  it('has no iterations and no iteration values without an iteration field', async () => {
    const read = await readSprints(BOARD);
    expect(read.iterations).toEqual([]);
    expect(read.issues.every((i) => i.iterationId === null)).toBe(true);
  });

  it('gives each issue its iteration, closed state and parent', async () => {
    const read = await readSprints();
    const pick = (n: number) => {
      const i = read.issues.find((x) => x.number === n);
      return (
        i && {
          iterationId: i.iterationId,
          closed: i.closed,
          closedAsNotPlanned: i.closedAsNotPlanned,
          parentNumber: i.parentNumber,
          parentRepo: i.parentRepo,
        }
      );
    };
    const open = { closed: false, closedAsNotPlanned: false };
    const noParent = { parentNumber: null, parentRepo: null };
    expect(pick(1)).toEqual({ iterationId: '710ab270', ...open, ...noParent });
    expect(pick(2)).toEqual({ iterationId: '135faa9e', ...open, ...noParent });
    expect(pick(3)).toEqual({ iterationId: null, ...open, ...noParent });
    expect(pick(4)).toEqual({
      iterationId: '710ab270',
      closed: true,
      closedAsNotPlanned: false,
      ...noParent,
    });
    expect(pick(5)).toEqual({
      iterationId: '710ab270',
      closed: true,
      closedAsNotPlanned: true,
      ...noParent,
    });
    expect(pick(6)).toEqual({
      iterationId: '710ab270',
      ...open,
      parentNumber: 1,
      parentRepo: 'app',
    });
    // A parent of another owner is not one Shellie can show.
    expect(pick(7)).toEqual({ iterationId: null, ...open, ...noParent });
    expect(pick(8)).toMatchObject({ closed: true, closedAsNotPlanned: true });
    // The value of another iteration field is not the sprint.
    expect(pick(9)).toMatchObject({ iterationId: null });
  });
});
