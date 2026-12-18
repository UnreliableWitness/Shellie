import { describe, expect, it, vi } from 'vitest';
import type { HomeConnection, HomeItem, HomeSnapshot } from '../shared/home';
import type { Connection, Repo, TaskView } from '../shared/types';
import {
  chipState,
  connectionNote,
  sprintTotals,
  taskForItem,
  upNext,
  daysLeft,
} from './homeView';

const connection = { id: 'c1', status: 'ok' } as Connection;
const home = (status: HomeConnection['status']) =>
  ({ status }) as HomeConnection;

describe('chipState', () => {
  it('is error when the token is refused or the build never loaded', () => {
    expect(
      chipState(home('ok'), { ...connection, status: 'unauthorized' }),
    ).toBe('error');
    expect(chipState(home('error'), connection)).toBe('error');
  });
  it('is stale when unreachable or the last build failed but data is kept', () => {
    expect(chipState(home('stale'), connection)).toBe('stale');
    expect(
      chipState(home('ok'), { ...connection, status: 'unreachable' }),
    ).toBe('stale');
    expect(chipState(undefined, { ...connection, status: 'unreachable' })).toBe(
      'stale',
    );
  });
  it('is ok otherwise, also before the first build', () => {
    expect(chipState(home('ok'), connection)).toBe('ok');
    expect(chipState(undefined, connection)).toBe('ok');
  });
});

const hi = (id: string, state = 'To Do'): HomeItem => ({
  id,
  type: 'Issue',
  title: `Item ${id}`,
  state,
  areaPath: 'P',
  iterationPath: 'P\\S1',
  assignedTo: 'Me',
  url: `https://x/${id}`,
  project: null,
  tags: [],
  remainingWork: null,
  originalEstimate: null,
  completedWork: null,
});
const snap = (items: HomeItem[]): HomeSnapshot => ({
  version: 1,
  builtAt: '',
  connections: [
    {
      connectionId: 'c1',
      name: 'uw',
      project: 'P',
      provider: 'azure-devops',
      status: 'ok',
      error: null,
      fetchedAt: '',
      sprints: [
        {
          iterationId: 'i',
          name: 'S1',
          path: 'P\\S1',
          startDate: null,
          finishDate: null,
          items,
        },
      ],
      sprintsError: null,
      reviews: [],
      teamReviews: [],
      myPrs: [],
      prsError: null,
    },
  ],
});
const repos = [{ id: 'r1', connectionId: 'c1' }] as Repo[];
const noMeta = () => undefined;

describe('upNext', () => {
  it('skips a connection that is gone instead of guessing its tracker', () => {
    const s = snap([hi('1')]);
    expect(upNext(s, [], repos, noMeta, 3, () => null)).toEqual([]);
  });

  it('takes not-started items, at most three', () => {
    const s = snap([hi('1'), hi('2', 'Doing'), hi('3'), hi('4'), hi('5')]);
    expect(
      upNext(s, [], repos, noMeta, 3, () => 'azure-devops').map(
        (u) => u.item.id,
      ),
    ).toEqual(['1', '3', '4']);
  });
  it('drops an item once it has a task', () => {
    const s = snap([hi('1'), hi('3')]);
    const tasks = [
      {
        id: 't',
        repoId: 'r1',
        connectionId: null,
        workItem: { id: '1' },
        status: 'setting-up',
      },
    ] as TaskView[];
    expect(
      upNext(s, tasks, repos, noMeta, 3, () => 'azure-devops').map(
        (u) => u.item.id,
      ),
    ).toEqual(['3']);
  });
  it('an item with the same id on another connection still counts', () => {
    const s = snap([hi('1')]);
    const tasks = [
      {
        id: 't',
        repoId: 'r2',
        connectionId: 'c2',
        workItem: { id: '1' },
        status: 'ready',
      },
    ] as TaskView[];
    expect(
      upNext(s, tasks, repos, noMeta, 3, () => 'azure-devops'),
    ).toHaveLength(1);
  });
  it('uses the type metadata category', () => {
    const s = snap([hi('1', 'Approved by PO')]);
    expect(
      upNext(
        s,
        [],
        repos,
        () => 'todo',
        3,
        () => 'azure-devops',
      ),
    ).toHaveLength(1);
    expect(
      upNext(
        s,
        [],
        repos,
        () => 'doing',
        3,
        () => 'azure-devops',
      ),
    ).toHaveLength(0);
  });
});

describe('sprintTotals', () => {
  const sprint = {
    iterationId: 'i',
    name: 'S1',
    path: 'P\\S1',
    startDate: null,
    finishDate: null,
    items: [
      { ...hi('1'), originalEstimate: 4 },
      { ...hi('2', 'Doing'), originalEstimate: 2, completedWork: 1 },
      { ...hi('3', 'Done') },
      { ...hi('4', 'Removed') },
    ],
  };
  it('counts my items by state category, without removed ones', () => {
    expect(
      sprintTotals(sprint, {}, () => undefined, 'azure-devops'),
    ).toMatchObject({
      todo: 1,
      doing: 1,
      done: 1,
    });
  });
  it('adds spent and estimate as the Sprint page does', () => {
    const local = {
      '1': {
        spentSeconds: 3600,
        measuredSeconds: 3600,
        agentSeconds: 0,
        booked: false,
        baselineHours: null,
      },
    };
    expect(
      sprintTotals(sprint, local, () => undefined, 'azure-devops'),
    ).toMatchObject({
      spentSeconds: 3600 + 3600,
      estimateHours: 6,
    });
  });
  it('has no estimate when no item has one', () => {
    const bare = { ...sprint, items: [hi('9')] };
    expect(
      sprintTotals(bare, {}, () => undefined, 'azure-devops').estimateHours,
    ).toBeNull();
  });
});

describe('sprintTotals for GitHub', () => {
  it("counts two repositories' #3 each once", () => {
    const t = (spentSeconds: number) => ({
      spentSeconds,
      measuredSeconds: spentSeconds,
      agentSeconds: 0,
      booked: false,
      baselineHours: null,
    });
    const totals = sprintTotals(
      {
        items: [
          { ...hi('3'), project: 'webshop' },
          { ...hi('3'), project: 'api' },
        ],
      },
      { 'webshop#3': t(100), 'api#3': t(200) },
      () => undefined,
      'github',
    );
    expect(totals.spentSeconds).toBe(300);
    expect(totals.todo).toBe(2);
  });
});

describe('a GitHub sprint on Home', () => {
  // The board's Status options are the type metadata; a closed issue reads "Closed" or "Removed", an issue with
  // no Status "Open".
  const board: Record<string, string> = {
    todo: 'todo',
    'in progress': 'doing',
    'done ✅': 'done',
  };
  const categoryOf = (_type: string, state: string) =>
    board[state.toLowerCase()];
  const items = [
    hi('1', 'Open'),
    hi('2', 'Todo'),
    hi('3', 'In progress'),
    hi('4', 'Closed'),
    hi('5', 'Removed'),
    hi('6', 'Done ✅'),
  ];

  it('totals: closed and done count as done, not planned is left out', () => {
    expect(sprintTotals({ items }, {}, categoryOf, 'github')).toMatchObject({
      todo: 2,
      doing: 1,
      done: 2,
      estimateHours: null,
    });
  });

  it('up next: the open issues not started', () => {
    expect(
      upNext(
        snap(items),
        [],
        repos,
        (_c, type, state) => categoryOf(type, state),
        5,
        () => 'github',
      ).map((u) => u.item.id),
    ).toEqual(['1', '2']);
  });
});

describe('connectionNote', () => {
  const c = (over: Partial<HomeConnection>) =>
    ({
      name: 'uw',
      project: 'Shellie',
      status: 'ok',
      error: null,
      fetchedAt: null,
      ...over,
    }) as HomeConnection;
  it('is null when ok', () => {
    expect(connectionNote(c({}))).toBeNull();
  });
  it('says stale since the fetch time', () => {
    expect(
      connectionNote(
        c({
          status: 'stale',
          fetchedAt: '2026-10-17T09:12:00Z',
          error: 'down',
        }),
      ),
    ).toMatch(/^Stale since \d\d:\d\d for uw\/Shellie: down$/);
  });
  it('says it could not load with the error', () => {
    expect(connectionNote(c({ status: 'error', error: 'refused' }))).toBe(
      "Couldn't load uw/Shellie: refused",
    );
  });
});

describe('daysLeft', () => {
  const at = (now: string, finish: string | null) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    try {
      return daysLeft(finish);
    } finally {
      vi.useRealTimers();
    }
  };

  it('says how long ago a past sprint ended', () => {
    expect(at('2026-11-26T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ended 32 days ago',
    );
    expect(at('2026-10-27T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ended 2 days ago',
    );
    expect(at('2026-10-26T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ended yesterday',
    );
  });

  it('says Ends today on the finish day, never "Ended 0 days ago"', () => {
    expect(at('2026-10-25T00:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ends today',
    );
    expect(at('2026-10-25T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ends today',
    );
    expect(at('2026-10-25T23:59:00Z', '2026-10-25T00:00:00Z')).toBe(
      'Ends today',
    );
  });

  it('counts the days before the finish date', () => {
    expect(at('2026-10-24T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      '1 day left',
    );
    expect(at('2026-10-21T10:00:00Z', '2026-10-25T00:00:00Z')).toBe(
      '4 days left',
    );
  });

  it('is null without a finish date or with one that is no date', () => {
    expect(at('2026-10-25T10:00:00Z', null)).toBeNull();
    expect(at('2026-10-25T10:00:00Z', 'soon')).toBeNull();
  });
});

describe('taskForItem', () => {
  const task = (project: string) =>
    ({
      id: 't',
      repoId: 'r1',
      connectionId: null,
      status: 'ready',
      workItem: { id: '42', project },
    }) as TaskView;
  it('does not match a task to a GitHub issue of another repository', () => {
    expect(
      taskForItem(
        { id: '42', project: 'web' },
        'c1',
        'github',
        [task('api')],
        repos,
      ),
    ).toBeNull();
  });
  it('matches the same GitHub issue, and an Azure DevOps id whatever its project', () => {
    const t = task('api');
    expect(
      taskForItem({ id: '42', project: 'api' }, 'c1', 'github', [t], repos),
    ).toBe(t);
    expect(
      taskForItem(
        { id: '42', project: 'web' },
        'c1',
        'azure-devops',
        [t],
        repos,
      ),
    ).toBe(t);
  });
});
