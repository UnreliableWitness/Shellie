import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TimeBooking } from '../../shared/time';
import type { TrackerProvider } from '../../shared/trackers';
import type { Task } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { TimeStore } from './TimeStore';
import { baselineKeyOf, createTimeHandlers } from './timeHandlers';

const NOW = Date.parse('2026-10-16T12:00:00Z');

const task = (over: Partial<Task> & Pick<Task, 'id'>): Task => ({
  repoId: 'r1',
  name: '',
  workItem: {
    id: '12',
    type: 'Task',
    title: 'Twelve',
    url: null,
    project: null,
  },
  slug: over.id,
  branch: `b-${over.id}`,
  worktreePath: `/wt/${over.id}`,
  baseRef: 'main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  status: 'ready',
  setup: {
    copy: false,
    commands: [],
    startClaude: false,
    openShell: false,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: new Date(NOW - 3_600_000).toISOString(),
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: null,
  mainCheckoutEdits: [],
  environment: 'development',
  environmentUntil: null,
  pendingCleanup: [],
  openPeriods: [],
  time: null,
  ...over,
});

const booking = (bookedSeconds: number): TimeBooking => ({
  bookedSeconds,
  measuredSeconds: bookedSeconds,
  realisticSeconds: bookedSeconds,
  wallClockSeconds: bookedSeconds,
  agentSeconds: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0, codex: 0 },
  bookedAt: new Date(NOW).toISOString(),
});

const aiA = async () => new Map([['a', [12.5, 0, 0, 0, 0, 0, 0]]]);

async function setup(
  tasks: Task[],
  aiByTask: (bounds: number[]) => Promise<Map<string, number[]>> = aiA,
  provider: TrackerProvider | null = 'azure-devops',
) {
  const time = new TimeStore(
    path.join(mkdtempSync(path.join(tmpdir(), 'time-h-')), 'time.json'),
  );
  await time.load();
  const focused: (string | null)[] = [];
  const repoConnection: Record<string, string | null> = {
    r1: 'c1',
    r2: 'c2',
  };
  const h = createTimeHandlers({
    time,
    tasks: () => tasks,
    task: (id) => {
      const t = tasks.find((x) => x.id === id);
      if (!t) throw new Error(`Task ${id} not found`);
      return t;
    },
    settings: defaultSettings,
    connectionOf: (t) => repoConnection[t.repoId!] ?? null,
    providerOf: () => provider,
    projectOf: (t) => ({ r1: 'Alpha', r2: 'Beta' })[t.repoId!] ?? null,
    tracker: { setTask: (id) => focused.push(id) },
    aiByTask,
    now: () => NOW,
  });
  return { h, time, focused };
}

describe('baselineKeyOf', () => {
  const task = {
    workItem: { id: '12', project: 'acme/shop' },
  } as unknown as Parameters<typeof baselineKeyOf>[0];
  it('is the item on its connection, and null when one of the two is not known', () => {
    expect(baselineKeyOf(task, 'c1', 'azure-devops')).toBe('c1:12');
    expect(baselineKeyOf(task, 'c1', 'github')).toBe('c1:acme/shop#12');
    expect(baselineKeyOf(task, null, 'azure-devops')).toBeNull();
    expect(baselineKeyOf(task, 'c1', null)).toBeNull();
    expect(baselineKeyOf({ workItem: null }, 'c1', 'azure-devops')).toBeNull();
  });
});

describe('time handlers', () => {
  it('time:focus passes the task on screen to the tracker', async () => {
    const { h, focused } = await setup([task({ id: 't1' })]);
    await h['time:focus']('t1');
    await h['time:focus'](null);
    expect(focused).toEqual(['t1', null]);
  });

  it('time:focus never counts a finished or unknown task', async () => {
    const done = task({ id: 'd1', status: 'done' });
    const open = task({ id: 'o1', status: 'ready' });
    const { h, focused } = await setup([done, open]);
    await h['time:focus']('d1');
    await h['time:focus']('o1');
    await h['time:focus']('gone');
    expect(focused).toEqual([null, 'o1', null]);
  });

  it('time:task sums active, agent and realistic time from the store', async () => {
    const t = task({ id: 't1' });
    const { h, time } = await setup([t]);
    await time.addActive('t1', [NOW - 600_000, NOW - 300_000]);
    await time.addAgent('t1', 'copilot-cli', [[NOW - 400_000, NOW - 100_000]]);
    const r = await h['time:task']('t1');
    expect(r.taskId).toBe('t1');
    expect(r.activeSeconds).toBe(300);
    expect(r.agentSeconds).toEqual({
      'claude-code': 0,
      'copilot-cli': 300,
      opencode: 0,
      codex: 0,
    });
    expect(r.realisticSeconds).toBe(500);
    expect(r.booking).toBeNull();
    expect(r.estimate).toBeNull();
  });

  it('time:task gives the recorded baseline as the estimate, also for a done task', async () => {
    const t = task({
      id: 't1',
      status: 'done',
      finishedAt: new Date(NOW).toISOString(),
      time: booking(1800),
    });
    const { h, time } = await setup([t]);
    await time.recordBaseline('c1:12', 6);
    const r = await h['time:task']('t1');
    expect(r.estimate).toEqual({ hours: 6, source: 'baseline' });
    expect(r.booking?.bookedSeconds).toBe(1800);
  });

  it('keeps Azure DevOps baseline keys as they were stored', async () => {
    const { h, time } = await setup([task({ id: 't1' })]);
    await time.recordBaseline('c1:12', 8);
    expect((await h['time:task']('t1')).estimate).toEqual({
      hours: 8,
      source: 'baseline',
    });
  });

  it('keeps two GitHub issues with one number apart in time:sprint', async () => {
    const wi = (project: string) => ({
      id: '42',
      type: 'Issue',
      title: 'Forty-two',
      url: null,
      project,
    });
    const a = task({ id: 'a', workItem: wi('web') });
    const b = task({ id: 'b', workItem: wi('api') });
    const { h, time } = await setup([a, b], aiA, 'github');
    await time.recordBaseline('c1:api#42', 3);
    const out = await h['time:sprint']('c1');
    expect(Object.keys(out).sort()).toEqual(['api#42', 'web#42']);
    expect(out['api#42'].baselineHours).toBe(3);
    expect(out['web#42'].baselineHours).toBeNull();
  });

  it('answers nothing, and does not throw, for a connection that is gone', async () => {
    const t = task({ id: 't1' });
    const { h } = await setup([t], aiA, null);
    expect(await h['time:sprint']('c1')).toEqual({});
    expect((await h['time:task']('t1')).estimate).toBeNull();
  });

  it('time:exportCsv gives one row for the task', async () => {
    const t = task({ id: 't1' });
    const { h, time } = await setup([t]);
    await time.addActive('t1', [NOW - 600_000, NOW - 300_000]);
    const csv = await h['time:exportCsv']('t1');
    expect(csv.split('\r\n')[1]).toMatch(/^b-t1,12,,300,300,\d+,0,0,0,0$/);
  });

  it('time:sprint sums the tasks of a work item on the connection', async () => {
    const done = task({
      id: 'done',
      status: 'done',
      finishedAt: new Date(NOW - 1_800_000).toISOString(),
      time: booking(3600),
    });
    const open = task({ id: 'open' });
    const other = task({ id: 'other', repoId: 'r2' });
    const unlinked = task({ id: 'nowi', workItem: null });
    const { h, time } = await setup([done, open, other, unlinked]);
    await time.addActive('done', [NOW - 3_600_000, NOW - 1_800_000]);
    await time.addActive('open', [NOW - 600_000, NOW]);
    await time.addAgent('open', 'claude-code', [[NOW - 120_000, NOW]]);
    await time.addActive('other', [NOW - 900_000, NOW]);
    await time.recordBaseline('c1:12', 4);
    const r = await h['time:sprint']('c1');
    expect(Object.keys(r)).toEqual(['12']);
    expect(r['12']).toEqual({
      spentSeconds: 4200,
      measuredSeconds: 2400,
      agentSeconds: 120,
      booked: true,
      baselineHours: 4,
    });
    expect((await h['time:sprint']('c2'))['12'].spentSeconds).toBe(900);
  });

  it('time:sprint counts a reopened task as its booking plus the time since the reopen', async () => {
    const reopened = task({
      id: 'r',
      time: booking(3600),
      openPeriods: [
        {
          start: new Date(NOW - 7_200_000).toISOString(),
          end: new Date(NOW - 3_600_000).toISOString(),
        },
        { start: new Date(NOW - 600_000).toISOString(), end: null },
      ],
    });
    const { h, time } = await setup([reopened]);
    await time.addActive('r', [NOW - 7_000_000, NOW - 4_000_000]);
    await time.addActive('r', [NOW - 300_000, NOW]);
    const r = await h['time:sprint']('c1');
    expect(r['12'].spentSeconds).toBe(3900);
    expect(r['12'].booked).toBe(true);
  });

  it('time:week gives every task with time in the week, across projects, per local day', async () => {
    // NOW is Friday 16 October 2026; the week runs from Monday the 12th.
    const day = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
    const created = new Date(day(1, 0)).toISOString();
    const a = task({ id: 'a', createdAt: created });
    const b = task({
      id: 'b',
      repoId: 'r2',
      workItem: null,
      name: 'Spike',
      createdAt: created,
    });
    const idle = task({ id: 'idle', createdAt: created });
    const { h, time } = await setup([a, b, idle]);
    await time.addActive('a', [day(12, 9), day(12, 11)]);
    await time.addAgent('a', 'claude-code', [[day(13, 9), day(13, 10)]]);
    await time.addActive('b', [day(13, 14), day(13, 14) + 1_800_000]);
    // Last week's time is left out.
    await time.addActive('idle', [day(9, 9), day(9, 12)]);
    const r = await h['time:week']('2026-10-12');
    expect(r.weekStart).toBe('2026-10-12');
    expect(r.rows).toEqual([
      {
        taskId: 'a',
        title: 'Twelve',
        project: 'Alpha',
        workItem: { id: '12', title: 'Twelve' },
        perDay: [7200, 3600, 0, 0, 0, 0, 0],
        connectionId: 'c1',
        done: false,
        bookedSeconds: null,
        bookedDay: null,
        aiPerDay: [12.5, 0, 0, 0, 0, 0, 0],
        stretches: [
          [{ start: day(12, 9), seconds: 7200 }],
          [{ start: day(13, 9), seconds: 3600 }],
          [],
          [],
          [],
          [],
          [],
        ],
        totalSeconds: 10_800,
      },
      {
        taskId: 'b',
        title: 'Spike',
        project: 'Beta',
        workItem: null,
        perDay: [0, 1800, 0, 0, 0, 0, 0],
        connectionId: 'c2',
        done: false,
        bookedSeconds: null,
        bookedDay: null,
        aiPerDay: [0, 0, 0, 0, 0, 0, 0],
        stretches: [
          [],
          [{ start: day(13, 14), seconds: 1800 }],
          [],
          [],
          [],
          [],
          [],
        ],
        totalSeconds: 1800,
      },
    ]);
    expect(r.dayTotals).toEqual([7200, 5400, 0, 0, 0, 0, 0]);
    expect(r.totalSeconds).toBe(12_600);
  });

  it('time:week says what a task booked when it was finished that week', async () => {
    const day = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
    const created = new Date(day(1, 0)).toISOString();
    const booking = (at: number) => ({
      bookedSeconds: 5400,
      measuredSeconds: 3600,
      realisticSeconds: 3600,
      wallClockSeconds: 7200,
      agentSeconds: {
        'claude-code': 0,
        'copilot-cli': 0,
        opencode: 0,
        codex: 0,
      },
      bookedAt: new Date(at).toISOString(),
    });
    const now = task({
      id: 'a',
      createdAt: created,
      status: 'done',
      time: booking(day(14, 17)),
    });
    const before = task({
      id: 'b',
      createdAt: created,
      status: 'done',
      time: booking(day(9, 17)),
    });
    const { h, time } = await setup([now, before]);
    await time.addActive('a', [day(13, 9), day(13, 10)]);
    await time.addActive('b', [day(12, 9), day(12, 10)]);
    const r = await h['time:week']('2026-10-12');
    expect(r.rows.find((x) => x.taskId === 'a')).toMatchObject({
      done: true,
      bookedSeconds: 5400,
      // Booked on Wednesday the 14th.
      bookedDay: 2,
    });
    // Booked in an earlier week: nothing booked in this one.
    expect(r.rows.find((x) => x.taskId === 'b')).toMatchObject({
      done: true,
      bookedSeconds: 0,
    });
  });

  it('time:week lists a task finished this week though it has no time in it', async () => {
    const day = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
    const t = task({
      id: 'f',
      createdAt: new Date(day(1, 0)).toISOString(),
      status: 'done',
      time: {
        bookedSeconds: 7200,
        measuredSeconds: 7200,
        realisticSeconds: 7200,
        wallClockSeconds: 7200,
        agentSeconds: {
          'claude-code': 0,
          'copilot-cli': 0,
          opencode: 0,
          codex: 0,
        },
        bookedAt: new Date(day(15, 17)).toISOString(),
      },
    });
    const { h } = await setup([t]);
    const r = await h['time:week']('2026-10-12');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      totalSeconds: 0,
      bookedSeconds: 7200,
      bookedDay: 3,
    });
  });

  it('time:week asks the AI cost once for the week and puts each task’s days on its row', async () => {
    const day = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
    const created = new Date(day(1, 0)).toISOString();
    const asked: number[][] = [];
    const { h, time } = await setup(
      ['a', 'b', 'c'].map((id) => task({ id, createdAt: created })),
      async (bounds) => {
        asked.push(bounds);
        return new Map([
          ['a', [1, 0, 0, 0, 0, 0, 0]],
          ['b', [0, 2, 0, 0, 0, 0, 0]],
        ]);
      },
    );
    for (const id of ['a', 'b', 'c'])
      await time.addActive(id, [day(12, 9), day(12, 10)]);
    const r = await h['time:week']('2026-10-12');
    expect(asked).toHaveLength(1);
    expect(asked[0][0]).toBe(day(12, 0));
    expect(r.rows.map((x) => [x.taskId, x.aiPerDay])).toEqual([
      ['a', [1, 0, 0, 0, 0, 0, 0]],
      ['b', [0, 2, 0, 0, 0, 0, 0]],
      ['c', [0, 0, 0, 0, 0, 0, 0]],
    ]);
  });

  it('time:week waits for the AI cost, and lists a task that only had AI cost', async () => {
    const created = new Date(2026, 9, 1).toISOString();
    const { h } = await setup(
      [task({ id: 'paid', createdAt: created })],
      () =>
        new Promise((resolve) =>
          setTimeout(
            () => resolve(new Map([['paid', [0, 0, 3.2, 0, 0, 0, 0]]])),
            5,
          ),
        ),
    );
    const r = await h['time:week']('2026-10-12');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      taskId: 'paid',
      totalSeconds: 0,
      aiPerDay: [0, 0, 3.2, 0, 0, 0, 0],
    });
  });

  it('time:week rejects a week start that is not a date', async () => {
    const { h } = await setup([]);
    await expect(h['time:week']('next week')).rejects.toThrow();
  });
});
