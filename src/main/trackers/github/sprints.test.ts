import { describe, expect, it } from 'vitest';
import type {
  BoardIssue,
  BoardIteration,
  BoardRead,
  BoardReader,
} from './board';
import { githubSprints } from './sprints';

const S1: BoardIteration = {
  id: 'it1',
  title: 'Sprint 1',
  startDate: '2026-12-01',
  duration: 14,
  completed: true,
};
const S2: BoardIteration = {
  id: 'it2',
  title: 'Sprint 2',
  startDate: '2026-12-15',
  duration: 14,
  completed: false,
};
const S3: BoardIteration = {
  id: 'it3',
  title: 'Sprint 3',
  startDate: '2027-01-05',
  duration: 14,
  completed: false,
};

const issue = (
  number: number,
  extra: Partial<BoardIssue> = {},
): BoardIssue => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/acme/app/issues/${number}`,
  repo: 'app',
  assignees: [],
  labels: [],
  issueType: null,
  status: 'Todo',
  iterationId: 'it2',
  closed: false,
  closedAsNotPlanned: false,
  parentNumber: null,
  parentRepo: null,
  ...extra,
});

function setup(
  issues: BoardIssue[],
  today: Date,
  // Board order: current and future first, then completed, as the board read gives them.
  iterations: BoardIteration[] = [S2, S3, S1],
) {
  const read: BoardRead = {
    projectId: 'PVT',
    options: [],
    issues,
    iterations,
  };
  const reader = { read: async () => read } as unknown as BoardReader;
  return githubSprints(
    reader,
    async () => 'Me',
    () => today,
  );
}

/** Local time, the way the app's clock reads. */
const at = (y: number, m: number, d: number, h = 12) =>
  new Date(y, m - 1, d, h);

describe('githubSprints', () => {
  it('turns iterations into sprints, completed first then by start date', async () => {
    const list = await setup([], at(2026, 12, 17)).list('p');
    expect(list.map((s) => s.name)).toEqual([
      'Sprint 1',
      'Sprint 2',
      'Sprint 3',
    ]);
    expect(list[1]).toEqual({
      id: 'it2',
      path: 'it2',
      name: 'Sprint 2',
      startDate: '2026-12-15',
      finishDate: '2026-12-28',
      timeframe: 'current',
    });
    expect(list.map((s) => s.timeframe)).toEqual(['past', 'current', 'future']);
  });

  it('counts the first and last day as inside, by calendar date', async () => {
    // Last day of Sprint 2, late in the evening.
    expect((await setup([], at(2026, 12, 28, 23)).current('p'))?.id).toBe(
      'it2',
    );
    // First day, just after midnight.
    expect((await setup([], at(2026, 12, 15, 0)).current('p'))?.id).toBe('it2');
    // The day before: the last day of Sprint 1.
    expect((await setup([], at(2026, 12, 14, 23)).current('p'))?.id).toBe(
      'it1',
    );
  });

  it('has no current sprint between sprints', async () => {
    const sprints = setup([issue(1)], at(2027, 1, 2));
    expect(await sprints.current('p')).toBeNull();
    expect(await sprints.sprint('p')).toEqual({ iteration: null, rows: [] });
    expect((await sprints.list('p')).map((s) => s.timeframe)).toEqual([
      'past',
      'past',
      'future',
    ]);
  });

  it('gives the rows of a sprint, closed issues as done or removed', async () => {
    const sprints = setup(
      [
        issue(1),
        issue(2, { closed: true, status: 'Done' }),
        issue(3, { closed: true, status: 'Todo' }),
        issue(4, { closed: true, closedAsNotPlanned: true, status: 'Todo' }),
        issue(5, { iterationId: 'it1' }),
        issue(6, { iterationId: null }),
      ],
      at(2026, 12, 17),
    );
    const sprint = await sprints.sprint('p');
    expect(sprint.iteration?.id).toBe('it2');
    expect(sprint.rows.map((r) => [r.item.id, r.item.state])).toEqual([
      ['1', 'Todo'],
      ['2', 'Done'],
      ['3', 'Closed'],
      ['4', 'Removed'],
    ]);
    expect(sprint.rows[0].item).toEqual({
      id: '1',
      type: 'Issue',
      title: 'Issue 1',
      state: 'Todo',
      areaPath: '',
      iterationPath: 'it2',
      assignedTo: null,
      url: 'https://github.com/acme/app/issues/1',
      project: 'app',
      tags: [],
      remainingWork: null,
      originalEstimate: null,
      completedWork: null,
    });
    const past = await sprints.sprint('p', 'it1');
    expect(past.iteration?.name).toBe('Sprint 1');
    expect(past.rows.map((r) => r.item.id)).toEqual(['5']);
  });

  it('puts children under their parent, and keeps a parent outside the sprint out', async () => {
    const sprint = await setup(
      [
        issue(10),
        issue(11, { parentNumber: 10, parentRepo: 'app' }),
        // Parent in another sprint: top level.
        issue(12, { parentNumber: 20, parentRepo: 'app' }),
        issue(20, { iterationId: 'it3' }),
        // Its parent is web#10, not app#10.
        issue(13, { parentNumber: 10, parentRepo: 'web' }),
        issue(10, { repo: 'web' }),
        issue(14, { repo: 'web', parentNumber: 10, parentRepo: 'web' }),
      ],
      at(2026, 12, 17),
    ).sprint('p');
    expect(
      sprint.rows.map((r) => [
        `${r.item.project}#${r.item.id}`,
        r.depth,
        r.parentId,
        r.hasChildren,
      ]),
    ).toEqual([
      ['app#10', 0, null, true],
      ['app#11', 1, 'app#10', false],
      ['app#12', 0, null, false],
      ['web#10', 0, null, true],
      ['app#13', 1, 'web#10', false],
      ['web#14', 1, 'web#10', false],
    ]);
  });

  it('gives my issues, open and closed, in the given sprints', async () => {
    const sprints = setup(
      [
        issue(1, { assignees: ['me'] }),
        issue(2, {
          assignees: ['someone', 'ME'],
          closed: true,
          status: 'Done',
        }),
        issue(3, { assignees: ['someone'] }),
        issue(4, { assignees: ['me'], iterationId: 'it1' }),
        issue(5, { assignees: ['me'], iterationId: null }),
      ],
      at(2026, 12, 17),
    );
    const list = await sprints.list('p');
    const current = list.filter((s) => s.id === 'it2');
    expect((await sprints.mine('p', current)).map((i) => i.id)).toEqual([
      '1',
      '2',
    ]);
    const mine = await sprints.mine('p', list);
    expect(mine.map((i) => [i.id, i.iterationPath])).toEqual([
      ['1', 'it2'],
      ['2', 'it2'],
      ['4', 'it1'],
    ]);
    expect(await sprints.mine('p', [])).toEqual([]);
  });
});
