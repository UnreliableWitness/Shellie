import { describe, expect, it } from 'vitest';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { costReport } from './report';
import { workItemsCsv, type WorkItemTask } from './workItemsCsv';

const ACME = 'https://dev.azure.com/acme';
const task = (
  taskId: string,
  workItemId: number | null,
  title: string | null = null,
): Attribution => ({
  level: 'task',
  taskId,
  organization: ACME,
  project: 'Shop',
  workItemId,
  workItemTitle: title,
  workItemType: 'Bug',
  repo: 'web',
});
let n = 0;
const r = (
  a: Attribution,
  costEur: number | null,
  o: Partial<CostRecord> = {},
): CostRecord => ({
  id: `r${++n}`,
  tool: 'claude-code',
  provider: 'anthropic',
  vendor: 'claude',
  model: 'claude-opus-5-5',
  modelLabel: 'Claude Opus 5.5',
  at: '2026-11-10T10:00:00.000Z',
  fast: false,
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  costUsd: costEur,
  costEur,
  rateId: costEur === null ? null : 'x',
  billable: true,
  attribution: a,
  developer: null,
  shellieVersion: '1.0.0',
  ...o,
});
const time = (
  taskId: string,
  workItemId: number | null,
  o: Partial<WorkItemTask> = {},
): WorkItemTask => ({
  taskId,
  organization: ACME,
  project: 'Shop',
  workItemId,
  workItemTitle: workItemId === null ? null : `Item ${workItemId}`,
  workItemType: 'Bug',
  time: {
    activeSeconds: 5400,
    agentSeconds: {
      'claude-code': 1800,
      'copilot-cli': 0,
      opencode: 900,
      codex: 0,
    },
    aloneSeconds: 0,
  },
  bookedSeconds: null,
  estimateHours: null,
  ...o,
});
const q = {
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
  groupBy: 'customer' as const,
  billableOnly: true,
};
const names = { tasks: { t1: 'Token refresh' }, brains: { b1: 'Shop brain' } };
const HEAD =
  'customer,project,work item,title,type,person hours,Claude Code hours,Copilot CLI hours,OpenCode est. hours,booked hours,estimate hours,estimate source,cost EUR people,cost EUR bots,cost EUR dreams,cost EUR brain,cost EUR other,cost EUR total,requests,bot runs,tasks,bot hours,dream hours,brain hours,unattended hours,Codex hours,invoice text';
const bot = (workItemId: number | null): Attribution => ({
  level: 'bot',
  organization: ACME,
  project: 'Shop',
  bot: 'triage',
  workItemId,
  workItemTitle: workItemId === null ? null : 'Token refresh',
});
const dream: Attribution = {
  level: 'dream',
  repo: 'web',
  organization: ACME,
  project: 'Shop',
  dreamId: '2026-11-09-1',
};

describe('workItemsCsv', () => {
  it('puts a work item’s person time, agent time and cost by kind on one line', () => {
    const sessions: Record<string, string> = {};
    const a = r(bot(412), 2);
    const b = r(bot(412), 1);
    sessions[a.id] = 'run-a';
    sessions[b.id] = 'run-a';
    const lines = workItemsCsv(
      [r(task('t1', 412, 'Token refresh'), 10), r(task('t2', 412), 5), a, b],
      q,
      { ...names, sessionOf: (id) => sessions[id] ?? null },
      [
        time('t1', 412, {
          bookedSeconds: 7200,
          estimateHours: 8,
        }),
      ],
    ).split('\n');
    expect(lines[0]).toBe(HEAD);
    // t2 is a task removed since: its cost counts, it has no time to add.
    expect(lines[1]).toBe(
      'acme,Shop,412,Token refresh,Bug,1.50,0.50,0.00,0.25,2.00,8,baseline,15.00,3.00,0.00,0.00,0.00,18.00,4,1,2,,,,0.00,0.00,',
    );
    expect(lines.at(-1)).toBe(
      'Total,,,,,1.50,0.50,0.00,0.25,2.00,,,15.00,3.00,0.00,0.00,0.00,18.00,4,1,2,,,,0.00,0.00,',
    );
  });

  it('a line with no task that still exists has empty time cells, not zeros', () => {
    const lines = workItemsCsv([r(task('gone', 9, 'Old'), 1)], q, names, []);
    expect(lines.split('\n')[1]).toBe(
      'acme,Shop,9,Old,Bug,,,,,,,,1.00,0.00,0.00,0.00,0.00,1.00,1,0,1,,,,,,',
    );
  });

  it('a work item with time in the period and no AI request still gets a line; one with neither does not', () => {
    const lines = workItemsCsv([], q, names, [
      time('t5', 77),
      time('t6', 78, {
        time: {
          activeSeconds: 0,
          agentSeconds: {
            'claude-code': 0,
            'copilot-cli': 0,
            opencode: 0,
            codex: 0,
          },
          aloneSeconds: 0,
        },
      }),
      time('t7', 79, {
        bookedSeconds: 3600,
        time: {
          activeSeconds: 0,
          agentSeconds: {
            'claude-code': 0,
            'copilot-cli': 0,
            opencode: 0,
            codex: 0,
          },
          aloneSeconds: 0,
        },
      }),
    ]).split('\n');
    expect(lines.slice(1, -2)).toEqual([
      'acme,Shop,77,Item 77,Bug,1.50,0.50,0.00,0.25,,,,0.00,0.00,0.00,0.00,0.00,0.00,0,0,1,,,,0.00,0.00,',
      'acme,Shop,79,Item 79,Bug,0.00,0.00,0.00,0.00,1.00,,,0.00,0.00,0.00,0.00,0.00,0.00,0,0,1,,,,0.00,0.00,',
    ]);
  });

  it('lists the project’s other lines after its work items, then what is not linked and the total', () => {
    const records = [
      r(task('t1', 412, 'Token refresh'), 10),
      r(task('t3', 30, 'Earlier'), 1),
      r(task('t4', null), 2),
      r(bot(null), 3),
      r(dream, 4),
      r(
        { level: 'brain', brainId: 'b1', organization: ACME, project: 'Shop' },
        5,
        {
          billable: false,
        },
      ),
      r({ level: 'none' }, 6),
    ];
    const all = { ...q, billableOnly: false };
    const lines = workItemsCsv(records, all, names, []).split('\n');
    expect(
      lines.slice(1).map((l) => l.split(',').slice(0, 4).join(',')),
    ).toEqual([
      'acme,Shop,30,Earlier',
      'acme,Shop,412,Token refresh',
      'acme,Shop,,No work item',
      'acme,Shop,,Pull requests and builds',
      'acme,Shop,,Dreams',
      'acme,Shop,,Brain: Shop brain',
      'Not linked to a task,,,',
      'Total,,,',
    ]);
    expect(lines.at(-3)).toContain(',0.00,0.00,0.00,5.00,0.00,5.00,1,0,0');
    expect(lines.at(-2)).toContain(',0.00,0.00,0.00,0.00,6.00,6.00,1,0,0');
    // The file adds up to the page.
    const total = Number(lines.at(-1)!.split(',')[17]);
    expect(total).toBe(costReport(records, all, names).totals.costEur);
    expect(total).toBe(31);
  });

  it('billable only leaves out a not-billable task’s time with its cost, and still adds up', () => {
    const records = [
      r(task('t1', 412, 'Token refresh'), 10),
      r(task('t2', 398, 'Own work'), 4, { billable: false }),
    ];
    const lines = workItemsCsv(records, q, names, [
      time('t1', 412),
      // Nothing marks the task itself: all its AI use in the period is own work, so its hours are too.
      time('t2', 398),
    ]).split('\n');
    expect(lines).toHaveLength(1 + 1 + 2);
    expect(lines[1].startsWith('acme,Shop,412,')).toBe(true);
    expect(Number(lines.at(-1)!.split(',')[17])).toBe(
      costReport(records, q, names).totals.costEur,
    );
    expect(lines.at(-1)!.split(',')[5]).toBe('1.50');
  });

  it('reads the ledger in one walk: the app hands it records that can be walked once', () => {
    const records = [
      r(task('t1', 412, 'Token refresh'), 10),
      r(task('t2', 398, 'Own work'), 4, { billable: false }),
    ];
    const tasks = [time('t1', 412), time('t2', 398)];
    const once = new Map(records.map((x) => [x.id, x])).values();
    expect(workItemsCsv(once, q, names, tasks)).toBe(
      workItemsCsv(records, q, names, tasks),
    );
  });

  it('a title a spreadsheet would run as a formula is written as text', () => {
    const lines = workItemsCsv([r(task('t1', 5, '=1+1'), 1)], q, names, []);
    expect(lines.split('\n')[1]).toContain(",5,'=1+1,Bug,");
  });

  it('counts only the tasks that worked, booked or used AI in the period', () => {
    const idle = {
      time: {
        activeSeconds: 0,
        agentSeconds: {
          'claude-code': 0,
          'copilot-cli': 0,
          opencode: 0,
          codex: 0,
        },
        aloneSeconds: 0,
      },
    };
    const lines = workItemsCsv([r(task('gone', 7, 'Seven'), 1)], q, names, [
      time('idle1', 7, idle),
      time('idle2', 7, idle),
    ]).split('\n');
    // The removed task alone: one task, and no time is known for it.
    expect(lines[1]).toBe(
      'acme,Shop,7,Seven,Bug,,,,,,,,1.00,0.00,0.00,0.00,0.00,1.00,1,0,1,,,,,,',
    );
    expect(lines.at(-1)!.endsWith(',1,0,1,,,,,,')).toBe(true);
  });

  it('rounds a half cent as the page does', () => {
    const records = [r(task('t1', 412, 'Token refresh'), 1.295)];
    const lines = workItemsCsv(records, q, names, []).split('\n');
    expect(costReport(records, q, names).totals.costEur).toBe(1.3);
    expect(lines.at(-1)!.split(',')[17]).toBe('1.30');
  });

  describe('the text for the invoice', () => {
    const cells = (csv: string) =>
      csv.split('\n').map((l) => l.split(',').slice(0, -1).join(','));
    const textOf = (csv: string, start: string) =>
      csv
        .split('\n')
        .find((l) => l.startsWith(start))!
        .split(',')
        .at(-1);
    const done = (text: string, day: number) => ({
      invoice: { text, finishedAt: `2026-11-${10 + day}T00:00:00.000Z` },
    });
    const idle = {
      activeSeconds: 0,
      agentSeconds: {
        'claude-code': 0,
        'copilot-cli': 0,
        opencode: 0,
        codex: 0,
      },
      aloneSeconds: 0,
    };

    it('is the last cell of the item, oldest first and once each, and moves nothing else', () => {
      const records = [r(task('t1', 412, 'Token refresh'), 10)];
      const plain = [time('t1', 412), time('t2', 412), time('t3', 412)];
      const withText = [
        { ...plain[0], ...done('Second.', 2) },
        { ...plain[1], ...done('First.', 1) },
        { ...plain[2], ...done('Second.', 3) },
      ];
      const csv = workItemsCsv(records, q, names, withText);
      expect(textOf(csv, 'acme,Shop,412')).toBe('First. Second.');
      expect(textOf(csv, 'Not linked')).toBe('');
      expect(textOf(csv, 'Total')).toBe('');
      expect(cells(csv)).toEqual(cells(workItemsCsv(records, q, names, plain)));
    });

    it('stands on the line of a task that only finished in the period, and counts no task', () => {
      const csv = workItemsCsv([], q, names, [
        time('t1', 412, { time: idle, ...done('Done.', 1) }),
        time('t2', null, { time: idle, ...done('Loose.', 1) }),
      ]);
      expect(textOf(csv, 'acme,Shop,412')).toBe('Done.');
      expect(textOf(csv, 'acme,Shop,,No work item')).toBe('Loose.');
      expect(csv.split('\n')[1]).toMatch(/,0,0,0,,,,,,Done\.$/);
    });

    it('is left out with a task of own work under Billable only', () => {
      const records = [
        r(task('t1', 412, 'Token refresh'), 4, { billable: false }),
        r(task('t2', 412, 'Token refresh'), 4),
      ];
      const tasks = [
        time('t1', 412, done('Own.', 1)),
        time('t2', 412, done('Paid.', 2)),
      ];
      expect(textOf(workItemsCsv(records, q, names, tasks), 'acme')).toBe(
        'Paid.',
      );
      expect(
        textOf(
          workItemsCsv(records, { ...q, billableOnly: false }, names, tasks),
          'acme',
        ),
      ).toBe('Own. Paid.');
    });

    it('goes by all the use a task ever had, also from before the period', () => {
      const before = { at: '2026-10-20T00:00:00.000Z' };
      const csv = workItemsCsv(
        [
          r(task('t1', 412), 4, { ...before, billable: false }),
          r(task('t2', 413), 4, before),
          r(task('t2', 413), 1, { billable: false }),
        ],
        q,
        names,
        [
          time('t1', 412, { time: idle, ...done('Own.', 1) }),
          time('t2', 413, { time: idle, ...done('Paid.', 1) }),
        ],
      );
      expect(csv).not.toContain('Own.');
      expect(textOf(csv, 'acme,Shop,413')).toBe('Paid.');
    });

    it('fills no older cell of a line that was there', () => {
      const bare = r({ ...bot(412), workItemTitle: 'X' } as Attribution, 1);
      const csv = workItemsCsv([bare], q, names, [
        time('t1', 412, { time: idle, ...done('Done.', 1) }),
      ]);
      expect(cells(csv)).toEqual(cells(workItemsCsv([bare], q, names, [])));
    });

    it('cannot run as a formula', () => {
      const csv = workItemsCsv([], q, names, [
        time('t1', 412, done('=1+1', 1)),
      ]);
      expect(textOf(csv, 'acme')).toBe("'=1+1");
    });
  });
});
