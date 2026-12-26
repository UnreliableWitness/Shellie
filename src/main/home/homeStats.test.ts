import { afterEach, describe, expect, it } from 'vitest';
import type { Interval } from '../../shared/time';
import type { Connection, Repo, Task } from '../../shared/types';
import type { UsageRecord } from '../../shared/usage';
import { priceBook } from '../pricing/priceBook';
import type { CostRecord } from '../../shared/ledger';
import {
  forgetGithubRepoNames,
  rememberGithubRepoName,
} from '../trackers/github/repoNames';
import {
  billableEurByTask,
  costConnectionOf,
  homeStats,
  ledgerEurByTask,
  type HomeStatsInput,
} from './homeStats';

afterEach(() => {
  priceBook.set({ own: [], usdToEur: 0.92 });
  forgetGithubRepoNames();
});

const MON = new Date(2026, 9, 19, 12, 0); // Monday 19 Oct 2026, 12:00 local
const at = (d: number, h: number) => new Date(2026, 9, d, h, 0).getTime();

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    repoId: 'r1',
    connectionId: null,
    workItem: { id: id.replace('t', ''), type: 'Issue', title: id, url: null },
    status: 'ready',
    finishedAt: null,
    pullRequest: null,
    extraWorkspaces: [],
    time: null,
    ...over,
  }) as Task;

const record = (
  taskId: string,
  iso: string,
  costUsd: number,
  tool: UsageRecord['tool'] = 'claude-code',
): UsageRecord =>
  ({
    id: `${taskId}${iso}`,
    taskId,
    tool,
    sessionId: 's',
    at: iso,
    costUsd,
  }) as UsageRecord;

function input(over: Partial<HomeStatsInput> = {}): HomeStatsInput {
  const active: Record<string, Interval[]> = {};
  return {
    period: 'week',
    now: MON,
    tasks: [],
    repos: [{ id: 'r1', connectionId: 'c1' }],
    providerOf: () => 'azure-devops',
    usage: { records: () => [], isBillable: () => true },
    time: {
      activeIntervals: (id) => active[id] ?? [],
      agentIntervals: () => ({
        'claude-code': [],
        'copilot-cli': [],
        opencode: [],
        codex: [],
      }),
      baseline: () => null,
    },
    ...over,
  };
}

describe('homeStats', () => {
  it('week starts Monday: a task finished Sunday 23:30 does not count', () => {
    const s = homeStats(
      input({
        tasks: [
          task('t1', {
            status: 'done',
            finishedAt: new Date(2026, 9, 18, 23, 30).toISOString(),
          }),
          task('t2', {
            status: 'done',
            finishedAt: new Date(2026, 9, 19, 9, 0).toISOString(),
          }),
        ],
      }),
    );
    expect(s.tasksFinished).toBe(1);
  });

  it('sums billable cost in EUR by tool and by connection', () => {
    const records: Record<string, UsageRecord[]> = {
      t1: [
        record('t1', new Date(2026, 9, 19, 9).toISOString(), 10),
        record('t1', new Date(2026, 9, 19, 10).toISOString(), 5, 'copilot-cli'),
        record('t1', new Date(2026, 9, 17, 10).toISOString(), 100), // last week
      ],
      t2: [record('t2', new Date(2026, 9, 19, 9).toISOString(), 1)],
    };
    const s = homeStats(
      input({
        tasks: [task('t1'), task('t2', { repoId: 'gone' })],
        usage: { records: (id) => records[id] ?? [], isBillable: () => true },
      }),
    );
    expect(s.costEur).toBeCloseTo(16 * 0.92);
    // At the euro rate the person set, as the task view and the CSV.
    priceBook.set({ own: [], usdToEur: 1 });
    const at1 = homeStats(
      input({
        tasks: [task('t1'), task('t2', { repoId: 'gone' })],
        usage: { records: (id) => records[id] ?? [], isBillable: () => true },
      }),
    );
    expect(at1.costEur).toBeCloseTo(16);
    expect(
      billableEurByTask(
        { records: (id) => records[id] ?? [], isBillable: () => true },
        ['t2'],
      ).t2,
    ).toBeCloseTo(1);
    priceBook.set({ own: [], usdToEur: 0.92 });
    expect(s.costByTool['claude-code']).toBeCloseTo(11 * 0.92);
    expect(s.costByTool['copilot-cli']).toBeCloseTo(5 * 0.92);
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: expect.closeTo(15 * 0.92), tasks: 1 },
      { connectionId: null, costEur: expect.closeTo(0.92), tasks: 1 },
    ]);
  });

  it('counts today from midnight, and gives each task its own active time', () => {
    const s = homeStats(
      input({
        period: 'today',
        tasks: [task('t1'), task('t2')],
        time: {
          // t1: from 23:00 yesterday to 01:00 today, and 09:00 to 09:30; t2: last week only.
          activeIntervals: (id) =>
            id === 't1'
              ? [
                  [at(18, 23), at(19, 1)],
                  [at(19, 9), at(19, 9) + 1_800_000],
                ]
              : [[at(12, 9), at(12, 10)]],
          agentIntervals: () => ({
            'claude-code': [],
            'copilot-cli': [],
            opencode: [],
            codex: [],
          }),
          baseline: () => null,
        },
      }),
    );
    expect(s.period).toBe('today');
    expect(new Date(s.from).getHours()).toBe(0);
    expect(new Date(s.from).getDate()).toBe(19);
    expect(s.activeSeconds).toBe(5400);
    expect(s.activeByTask).toEqual({ t1: 5400 });
  });

  it('counts the tasks behind each project’s cost', () => {
    const r = (id: string) => [
      record(id, new Date(2026, 9, 19, 9).toISOString(), 1),
    ];
    const s = homeStats(
      input({
        tasks: [task('t1'), task('t2'), task('t3')],
        usage: {
          records: (id) => (id === 't3' ? [] : r(id)),
          isBillable: () => true,
        },
      }),
    );
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: expect.closeTo(2 * 0.92), tasks: 2 },
    ]);
  });

  it('skips unbillable sessions and unpriced records', () => {
    const s = homeStats(
      input({
        tasks: [task('t1')],
        usage: {
          records: () => [
            record('t1', new Date(2026, 9, 19, 9).toISOString(), 10),
            {
              ...record('t1', new Date(2026, 9, 19, 9).toISOString(), 0),
              costUsd: null,
            },
          ],
          isBillable: () => false,
        },
      }),
    );
    expect(s.costEur).toBe(0);
  });

  it('clips active and agent time to the period', () => {
    const s = homeStats(
      input({
        tasks: [task('t1')],
        time: {
          activeIntervals: () => [[at(18, 23), at(19, 1)]],
          agentIntervals: () => ({
            'claude-code': [[at(19, 9), at(19, 10)]],
            'copilot-cli': [[at(19, 9), at(19, 11)]],
            opencode: [],
            codex: [],
          }),
          baseline: () => null,
        },
      }),
    );
    expect(s.activeSeconds).toBe(3600);
    expect(s.agentSeconds).toBe(7200);
  });

  it('accuracy is booked over estimate for finished tasks with both', () => {
    const done = (id: string, booked: number) =>
      task(id, {
        status: 'done',
        finishedAt: new Date(2026, 9, 19, 9).toISOString(),
        time: { bookedSeconds: booked } as Task['time'],
      });
    const s = homeStats(
      input({
        tasks: [done('t1', 3 * 3600), done('t2', 3600), done('t3', 3600)],
        time: {
          activeIntervals: () => [],
          agentIntervals: () => ({
            'claude-code': [],
            'copilot-cli': [],
            opencode: [],
            codex: [],
          }),
          baseline: (key) => (key === 'c1:1' ? 2 : key === 'c1:2' ? 2 : null),
        },
      }),
    );
    expect(s.accuracy).toBeCloseTo(4 / 4);
    expect(s.accuracyTasks).toBe(2);
  });

  it('counts PRs of tasks finished in the period, extra workspaces too', () => {
    const s = homeStats(
      input({
        tasks: [
          task('t1', {
            status: 'done',
            finishedAt: new Date(2026, 9, 19, 9).toISOString(),
            pullRequest: { id: 1 } as Task['pullRequest'],
            extraWorkspaces: [
              { pullRequest: { id: 2 } },
              { pullRequest: null },
            ] as Task['extraWorkspaces'],
          }),
        ],
      }),
    );
    expect(s.prsOpened).toBe(2);
  });

  it('empty stores give zeros and no accuracy', () => {
    expect(homeStats(input())).toMatchObject({
      costEur: 0,
      activeSeconds: 0,
      agentSeconds: 0,
      accuracy: null,
      tasksFinished: 0,
      prsOpened: 0,
    });
  });
});

describe('cost from the ledger', () => {
  const rec = (o: Partial<CostRecord>): CostRecord =>
    ({
      id: `l${Math.random()}`,
      tool: 'claude-code',
      at: new Date(2026, 9, 19, 9).toISOString(),
      costEur: 2,
      billable: true,
      attribution: {
        level: 'task',
        taskId: 't1',
        organization: 'https://dev.azure.com/x',
        project: 'P',
        workItemId: null,
        workItemTitle: null,
        workItemType: null,
        repo: 'r',
      },
      ...o,
    }) as CostRecord;
  const ledger = [
    rec({}),
    rec({ tool: 'opencode', costEur: 3 }),
    rec({ costEur: 50, at: new Date(2026, 9, 12, 9).toISOString() }), // last week
    rec({ costEur: 7, billable: false }),
    rec({ costEur: null }),
    rec({ costEur: 9, attribution: { level: 'none' } }),
  ];

  it('counts the period’s billable task cost as the ledger priced it, so Home agrees with the report', () => {
    const s = homeStats(input({ tasks: [task('t1')], ledger }));
    expect(s.costEur).toBe(5);
    expect(s.costByTool).toMatchObject({ 'claude-code': 2, opencode: 3 });
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: 5, tasks: 1 },
    ]);
  });

  it('a task removed since still counts for its project', () => {
    const s = homeStats(
      input({ tasks: [], ledger: [rec({})], connectionOf: () => 'c1' }),
    );
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: 2, tasks: 1 },
    ]);
  });

  it('a bot’s run adds to the AI cost and its project, not to the tasks counted', () => {
    const bot = rec({
      costEur: 4,
      attribution: {
        level: 'bot',
        organization: 'https://dev.azure.com/x',
        project: 'P',
        bot: 'triage',
        workItemId: 7,
        workItemTitle: 'x',
      },
    });
    const s = homeStats(
      input({ tasks: [], ledger: [rec({}), bot], connectionOf: () => 'c1' }),
    );
    expect(s.costEur).toBe(6);
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: 6, tasks: 1 },
    ]);
    expect(ledgerEurByTask([bot], ['t1'])).toEqual({});
  });

  it('a dream adds to the AI cost and its project, not to the tasks counted; one without a project to none', () => {
    const dream = (linked: boolean) =>
      rec({
        costEur: 3,
        attribution: {
          level: 'dream',
          repo: 'web',
          dreamId: '2026-12-10-1',
          ...(linked
            ? { organization: 'https://dev.azure.com/x', project: 'P' }
            : {}),
        },
      });
    const s = homeStats(
      input({
        tasks: [],
        ledger: [rec({}), dream(true), dream(false)],
        connectionOf: () => 'c1',
      }),
    );
    expect(s.costEur).toBe(8);
    expect(s.costByConnection).toEqual([
      { connectionId: 'c1', costEur: 5, tasks: 1 },
      { connectionId: null, costEur: 3, tasks: 0 },
    ]);
    // The setup's model test in the dreams folder is not billable and counts nowhere.
    const test = rec({
      costEur: 9,
      billable: false,
      attribution: { level: 'dream', repo: '' },
    });
    expect(
      homeStats(input({ tasks: [], ledger: [test], connectionOf: () => 'c1' }))
        .costEur,
    ).toBe(0);
    expect(ledgerEurByTask([dream(true)], ['t1'])).toEqual({});
  });

  it('the task chips: each task’s billable cost, in a range when asked', () => {
    expect(ledgerEurByTask(ledger, ['t1', 't2'])).toEqual({ t1: 55 });
    expect(
      ledgerEurByTask(ledger, ['t1'], {
        from: new Date(2026, 9, 15).toISOString(),
        to: new Date(2026, 9, 30).toISOString(),
      }),
    ).toEqual({ t1: 5 });
  });

  it('walks the ledger once for every screen that asks, per range, until its records change', () => {
    let walks = 0;
    const store = (): Iterable<CostRecord> => ({
      [Symbol.iterator]: () => {
        walks++;
        return ledger[Symbol.iterator]();
      },
    });
    const records = store();
    expect(ledgerEurByTask(records, ['t1'])).toEqual({ t1: 55 });
    expect(ledgerEurByTask(records, ['t2', 't1'])).toEqual({ t1: 55 });
    expect(walks).toBe(1);
    const range = {
      from: new Date(2026, 9, 15).toISOString(),
      to: new Date(2026, 9, 30).toISOString(),
    };
    expect(ledgerEurByTask(records, ['t1'], range)).toEqual({ t1: 5 });
    expect(ledgerEurByTask(records, ['t1'], range)).toEqual({ t1: 5 });
    expect(walks).toBe(2);
    expect(ledgerEurByTask(store(), ['t1'])).toEqual({ t1: 55 });
    expect(walks).toBe(3);
  });

  describe('the connection of a gone task’s cost', () => {
    const ado = {
      id: 'ado',
      organizationUrl: 'https://dev.azure.com/x/',
      project: 'P',
      provider: 'azure-devops',
    } as Connection;
    const gh = (id: string, owner = 'acme'): Connection =>
      ({
        id,
        organizationUrl: `https://github.com/${owner}`,
        project: `Board ${id}`,
        provider: 'github',
        github: { owner, ownerKind: 'organization', board: null },
      }) as Connection;
    const repo = (id: string, connectionId: string, name: string): Repo =>
      ({ id, connectionId, name, path: `/src/${id}` }) as Repo;

    it('Azure DevOps: the organization and project, as before', () => {
      const of = costConnectionOf([ado, gh('g1')], []);
      expect(of('https://dev.azure.com/x', 'P')).toBe('ado');
      expect(of('https://dev.azure.com/x', 'Q')).toBeNull();
    });

    it('GitHub: the only connection of the owner, whatever the repository', () => {
      const of = costConnectionOf([ado, gh('g1'), gh('o', 'other')], []);
      expect(of('https://github.com/acme', 'web')).toBe('g1');
      expect(of('https://github.com/ACME/', 'web')).toBe('g1');
      expect(of('https://github.com/nobody', 'web')).toBeNull();
    });

    it('GitHub: two connections of one owner split by their linked repositories', () => {
      // The folder is "web-checkout", its name on GitHub is "web".
      rememberGithubRepoName('/src/r1', 'web');
      const of = costConnectionOf(
        [gh('g1'), gh('g2')],
        [repo('r1', 'g1', 'web-checkout'), repo('r2', 'g2', 'api')],
      );
      expect(of('https://github.com/acme', 'web')).toBe('g1');
      expect(of('https://github.com/acme', 'API')).toBe('g2');
      // Neither links it, and the owner has two: no guess.
      expect(of('https://github.com/acme', 'docs')).toBeNull();
      // A record named by the connection's own project (no repository known).
      expect(of('https://github.com/acme', 'Board g2')).toBe('g2');
    });

    it('a gone task on a GitHub repository lands on its connection on Home', () => {
      const r = rec({
        costEur: 4,
        attribution: {
          level: 'task',
          taskId: 'gone',
          organization: 'https://github.com/acme',
          project: 'api',
          workItemId: 3,
          workItemTitle: null,
          workItemType: null,
          repo: 'api',
        },
      });
      const s = homeStats(
        input({
          tasks: [],
          ledger: [r],
          connectionOf: costConnectionOf(
            [gh('g1'), gh('g2')],
            [repo('r1', 'g1', 'web'), repo('r2', 'g2', 'api')],
          ),
        }),
      );
      expect(s.costByConnection).toEqual([
        { connectionId: 'g2', costEur: 4, tasks: 1 },
      ]);
    });
  });
});
