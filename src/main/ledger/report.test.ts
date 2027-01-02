import { describe, expect, it } from 'vitest';
import type { Attribution, CostRecord } from '../../shared/ledger';
import {
  defaultBudgetSettings,
  storedVendorOf,
  VENDORS,
} from '../../shared/budget';
import { budgetView } from '../../shared/budgetView';
import type { CostReportRow } from '../../shared/costReport';
import type { PeriodTime } from '../../shared/time';
import { costReport, kindOf, reportCsv, requestsCsv } from './report';
import { buildOfRecords, practisedRecords } from '../budget/buildSessions';
import { aBuild, aRound, aSteer } from '../test-helpers/build';
import type { AgentRun } from '../time/AgentRuns';
import { runWork } from './runHours';
import { workItemsCsv, type WorkItemTask } from './workItemsCsv';

const task = (
  taskId: string,
  org: string,
  project: string,
  workItemId: number | null,
  title: string | null = null,
): Attribution => ({
  level: 'task',
  taskId,
  organization: `https://dev.azure.com/${org}`,
  project,
  workItemId,
  workItemTitle: title,
  workItemType: 'Issue',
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
  costUsd: costEur === null ? null : costEur / 0.92,
  costEur,
  rateId: costEur === null ? null : 'anthropic-opus-5-5',
  billable: true,
  attribution: a,
  developer: null,
  shellieVersion: '1.0.0',
  ...o,
});

const records = [
  r(task('t1', 'acme', 'Shop', 412, 'Token refresh'), 10),
  r(task('t1', 'acme', 'Shop', 412, 'Token refresh'), 5),
  r(task('t2', 'acme', 'Shop', 398, 'Cost chip'), 3),
  r(task('t3', 'fab', 'Api', 77, 'Checkout'), 7),
  r(task('t3', 'fab', 'Api', 77, 'Checkout'), null, {
    model: 'claude-fable-5-9',
  }),
  r({ level: 'none' }, 2),
  r(
    {
      level: 'brain',
      brainId: 'b1',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
    },
    1,
  ),
  r(task('t2', 'acme', 'Shop', 398, 'Cost chip'), 4, { billable: false }),
  r(task('t1', 'acme', 'Shop', 412), 100, { at: '2026-10-30T10:00:00.000Z' }),
];
const names = {
  tasks: { t1: 'Token refresh', t2: 'Cost chip', t3: 'Checkout' },
  brains: { b1: 'Shop brain' },
};
const nov = {
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
};

describe('costReport', () => {
  it('sums the period by customer, ranked, with the billable and own work apart', () => {
    const rep = costReport(
      records,
      { ...nov, groupBy: 'customer', billableOnly: true },
      names,
    );
    expect(rep.totals).toMatchObject({
      costEur: 28,
      billableEur: 28,
      ownWorkEur: 4,
      requests: 7,
      unpriced: { requests: 1, models: ['claude-fable-5-9'] },
      notLinkedEur: 2,
    });
    expect(
      rep.rows.map((x) => [x.label, x.costEur, x.tasks, x.requests]),
    ).toEqual([
      ['acme', 19, 2, 4],
      ['fab', 7, 1, 2],
    ]);
  });

  it('costs what the four budgets hold together: no euro is in two of them, or in none', () => {
    const a = task('t1', 'acme', 'Shop', 412);
    const oc = (provider: string, eur: number) =>
      r(a, eur, {
        tool: 'opencode',
        provider,
        vendor: storedVendorOf({ tool: 'opencode', provider }),
      });
    const all = [
      r(a, 1),
      r(a, 2, {
        tool: 'copilot-cli',
        provider: 'github-copilot',
        vendor: 'copilot',
      }),
      oc('anthropic', 4),
      oc('github-copilot', 8),
      oc('openai', 16),
      oc('zai', 32),
    ];
    const inBudgets = VENDORS.map(
      (vendor) =>
        budgetView({
          days: {
            '2026-11-10': all.map((x) => ({
              ...x,
              inShellie: true,
              requests: 1,
            })),
          },
          vendor,
          settings: defaultBudgetSettings(),
          now: new Date(2026, 10, 20),
          monthOffset: 0,
          fired: [],
          sources: { claudeCode: true, openCode: true, codex: false },
        }).spentEur,
    );
    expect(inBudgets).toEqual([5, 10, 16, 32]);
    const rep = costReport(
      all,
      { ...nov, groupBy: 'customer', billableOnly: true },
      names,
    );
    expect(inBudgets.reduce((x, y) => x + y)).toBe(rep.totals.costEur);
  });

  it('opens a customer to its projects, a project to its work items, a work item to its tasks', () => {
    const rep = costReport(
      records,
      { ...nov, groupBy: 'customer', billableOnly: true },
      names,
    );
    const acme = rep.rows[0];
    expect(acme.children.map((x) => x.label)).toEqual(['Shop']);
    const items = acme.children[0].children;
    expect(items.map((x) => [x.label, x.costEur])).toEqual([
      ['412 Token refresh', 15],
      ['398 Cost chip', 3],
      ['Brain: Shop brain', 1],
    ]);
    expect(items[0].children.map((x) => x.label)).toEqual(['Token refresh']);
  });

  it('groups by work item at the top, and counts what has no price per row', () => {
    const rep = costReport(
      records,
      { ...nov, groupBy: 'workItem', billableOnly: true },
      names,
    );
    const checkout = rep.rows.find((x) => x.label === '77 Checkout')!;
    expect(checkout).toMatchObject({ costEur: 7, unpriced: 1, requests: 2 });
  });

  it('with not billable included, the own work counts', () => {
    const rep = costReport(
      records,
      { ...nov, groupBy: 'task', billableOnly: false },
      names,
    );
    expect(rep.rows.find((x) => x.label === 'Cost chip')!.costEur).toBe(7);
  });

  it('the summary ends with the cost not linked to a task and the total, so it adds up to the page', () => {
    const q = { ...nov, groupBy: 'customer' as const, billableOnly: true };
    const sum = reportCsv(costReport(records, q, names)).split('\n');
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,2.00,0,,,,,,,,,,');
    expect(sum.at(-1)).toBe('Total,,,,7,28.00,1,,,,,,,,,,');
  });

  it('a title that a spreadsheet would run as a formula is written as text', () => {
    const q = { ...nov, groupBy: 'customer' as const, billableOnly: true };
    const evil = [r(task('t9', 'acme', 'Shop', 5, '=HYPERLINK("x")'), 1)];
    const lines = requestsCsv(evil, q, {
      tasks: { t9: '+cmd' },
      brains: {},
    }).split('\n');
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain(",'+cmd,");
  });

  it('a task no longer in Shellie keeps its work item’s title, not its id', () => {
    const rep = costReport(
      [r(task('gone', 'acme', 'Shop', 9, 'Old work'), 1)],
      { ...nov, groupBy: 'task', billableOnly: true },
      { tasks: {}, brains: {} },
    );
    expect(rep.rows[0].label).toBe('Old work (removed task)');
  });

  it('the summary CSV has a line per row with its parents; every request a line per request', () => {
    const q = { ...nov, groupBy: 'customer' as const, billableOnly: true };
    const sum = reportCsv(costReport(records, q, names)).split('\n');
    expect(sum[0]).toBe(
      'customer,project,work item,task,requests,cost EUR,not priced,kind,person hours,Claude Code hours,Copilot CLI hours,OpenCode est. hours,bot hours,dream hours,brain hours,unattended hours,Codex hours',
    );
    expect(sum).toContain(
      'acme,Shop,412 Token refresh,Token refresh,2,15.00,0,person,,,,,,,,,',
    );
    const lines = requestsCsv(records, q, names).split('\n');
    expect(lines[0]).toBe(
      'date,customer,project,work item,title,task,tool,model,input tokens,output tokens,cache read tokens,cache write tokens,rate,cost EUR,billable,kind,bot or dream,session,developer',
    );
    expect(lines).toHaveLength(1 + 7);
    expect(
      lines.some(
        (l) => l.includes('claude-fable-5-9') && l.endsWith(',,yes,person,,,'),
      ),
    ).toBe(true);
  });
  it('a bot’s run counts on its work item beside the tasks, not as a task; one with no work item under its project', () => {
    const bot = (workItemId: number | null): Attribution => ({
      level: 'bot',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      bot: 'triage',
      workItemId,
      workItemTitle: workItemId === null ? null : 'Token refresh',
    });
    const q = { ...nov, groupBy: 'customer' as const, billableOnly: true };
    const rep = costReport(
      [
        r(task('t1', 'acme', 'Shop', 412, 'Token refresh'), 10),
        r(bot(412), 2),
        r(bot(null), 1),
      ],
      q,
      names,
    );
    const item = rep.rows[0].children[0].children[0];
    expect([item.label, item.costEur, item.tasks]).toEqual([
      '412 Token refresh',
      12,
      1,
    ]);
    expect(item.children.map((x) => [x.label, x.costEur])).toEqual([
      ['Token refresh', 10],
      ['Bot: Triage', 2],
    ]);
    expect(rep.totals).toMatchObject({ billableEur: 13, notLinkedEur: 0 });
    const overhead = rep.rows[0].children[0].children[1];
    expect([overhead.label, overhead.costEur, overhead.tasks]).toEqual([
      'Pull requests and builds',
      1,
      0,
    ]);
    expect(overhead.children.map((x) => x.label)).toEqual(['Bot: Triage']);
    const lines = requestsCsv([r(bot(412), 2)], q, names).split('\n');
    expect(lines[1]).toContain(',acme,Shop,412,Token refresh,Bot: Triage,');
  });

  const ACME = 'https://dev.azure.com/acme';
  const dream = (dreamId?: string, linked = true): Attribution => ({
    level: 'dream',
    repo: 'web',
    ...(linked ? { organization: ACME, project: 'Shop' } : {}),
    ...(dreamId ? { dreamId } : {}),
  });
  const botOn = (
    bot: string,
    workItemId: number | null,
    organization = ACME,
  ): Attribution => ({
    level: 'bot',
    organization,
    project: organization ? 'Shop' : '',
    bot,
    workItemId,
    workItemTitle: workItemId === null ? null : 'Token refresh',
  });
  const q = { ...nov, groupBy: 'customer' as const, billableOnly: true };

  it('a dream counts under its project, named by its id and the task made from it; none without a project', () => {
    const rep = costReport(
      [
        r(dream('2026-11-09-1'), 3),
        r(dream('2026-11-09-1'), 1),
        r(dream('2026-11-08-2'), 2),
        r(dream(), 0.5),
        r(dream('2026-11-07-1', false), 4),
      ],
      q,
      { ...names, dreams: { 'web/2026-11-09-1': 'Cache the sprint read' } },
    );
    const project = rep.rows[0].children[0];
    expect([project.label, project.costEur, project.tasks]).toEqual([
      'Shop',
      6.5,
      0,
    ]);
    expect(project.children.map((x) => x.label)).toEqual(['Dreams']);
    expect(
      project.children[0].children.map((x) => [x.label, x.costEur]),
    ).toEqual([
      ['Dream 2026-11-09-1 (web): Cache the sprint read', 4],
      ['Dream 2026-11-08-2 (web)', 2],
      ['Dreams', 0.5],
    ]);
    expect(rep.totals).toMatchObject({
      costEur: 10.5,
      notLinkedEur: 4,
      notLinkedRequests: 1,
    });
  });

  it('a bot’s run with no connection or no known bot is not linked', () => {
    const rep = costReport(
      [r(botOn('reviewer', null, ''), 1), r(botOn('', null), 2)],
      q,
      names,
    );
    expect(rep.rows).toEqual([]);
    expect(rep.totals.notLinkedEur).toBe(3);
  });

  it('splits the total by kind, with the bot runs and the dreams counted', () => {
    const sessions: Record<string, string> = {};
    const withSession = (rec: CostRecord, s: string) => {
      sessions[rec.id] = s;
      return rec;
    };
    const taskless = r(
      { level: 'repo', organization: null, project: null, repo: 'web' },
      6,
    );
    const lookup = {
      ...names,
      sessionOf: (id: string) => sessions[id] ?? null,
      taskOf: (id: string) => (id === taskless.id ? 't7' : null),
    };
    const all = [
      r(task('t1', 'acme', 'Shop', 412, 'Token refresh'), 10),
      taskless,
      withSession(r(botOn('triage', 412), 2), 'run-a'),
      withSession(r(botOn('triage', 412), 1), 'run-a'),
      withSession(r(botOn('reviewer', null), 3), 'run-b'),
      r(botOn('reviewer', null), 0.5),
      // A try of a bot: not billable, never a run.
      withSession(r(botOn('triage', 412), 9, { billable: false }), 'run-c'),
      r(dream('2026-11-09-1'), 3),
      r(dream('2026-11-08-2'), 2),
      r(dream(), 1),
      r(
        { level: 'brain', brainId: 'b1', organization: ACME, project: 'Shop' },
        7,
        {
          billable: false,
        },
      ),
      r({ level: 'none' }, 4),
      r({ level: 'repo', organization: ACME, project: 'Shop', repo: 'web' }, 5),
    ];
    const rep = costReport(all, { ...q, billableOnly: false }, lookup);
    expect(rep.totals.kinds).toEqual([
      {
        kind: 'person',
        costEur: 16,
        requests: 2,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
      {
        kind: 'bot',
        costEur: 15.5,
        requests: 5,
        agentSeconds: null,
        unattendedSeconds: null,
        count: 2,
      },
      {
        kind: 'dream',
        costEur: 6,
        requests: 3,
        agentSeconds: null,
        unattendedSeconds: null,
        count: 2,
      },
      {
        kind: 'brain',
        costEur: 7,
        requests: 1,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
      {
        kind: 'other',
        costEur: 9,
        requests: 2,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
    ]);
    // The task without a connection is a person's work, and still has no customer.
    expect(kindOf(taskless, lookup)).toBe('person');
    expect(rep.totals.notLinkedEur).toBe(15);
    const billable = costReport(all, q, lookup);
    expect(billable.totals.kinds.map((k) => k.kind)).toEqual([
      'person',
      'bot',
      'dream',
      'other',
    ]);
    expect(
      billable.totals.kinds.reduce((sum, k) => sum + k.costEur, 0),
    ).toBeCloseTo(billable.totals.costEur, 6);
  });

  it('counts no runs or dreams when none is known', () => {
    const rep = costReport(
      [r(botOn('triage', 412), 2), r(dream(), 1)],
      q,
      names,
    );
    expect(rep.totals.kinds).toEqual([
      {
        kind: 'bot',
        costEur: 2,
        requests: 1,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
      {
        kind: 'dream',
        costEur: 1,
        requests: 1,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
    ]);
  });

  it('the CSVs say the kind, the bot or the dream, the session and the developer', () => {
    const a = r(dream('2026-11-09-1'), 3, { developer: 'an@acme.example' });
    const b = r(botOn('reviewer', null), 1);
    const c = r(dream('2026-11-08-2', false), 2);
    const lookup = {
      ...names,
      dreams: { 'web/2026-11-09-1': '=SUM(1)' },
      sessionOf: (id: string) => (id === a.id ? 'ses_1' : null),
    };
    const sum = reportCsv(costReport([a, b, c], q, lookup)).split('\n');
    expect(sum).toContain(
      'acme,Shop,Dreams,Dream 2026-11-09-1 (web): =SUM(1),1,3.00,0,dream,,,,,,,,,',
    );
    expect(sum).toContain(
      'acme,Shop,Pull requests and builds,Bot: reviewer,1,1.00,0,bot,,,,,,,,,',
    );
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,2.00,0,,,,,,,,,,');
    const lines = requestsCsv([a, b, c], q, lookup).split('\n');
    expect(lines[1]).toContain(
      ',acme,Shop,,,Dream 2026-11-09-1 (web): =SUM(1),',
    );
    expect(
      lines[1].endsWith(
        ',yes,dream,web 2026-11-09-1: =SUM(1),ses_1,an@acme.example',
      ),
    ).toBe(true);
    expect(lines[2].endsWith(',yes,bot,reviewer,,')).toBe(true);
    // A bot's id a spreadsheet would run as a formula is written as text.
    const evil = requestsCsv([r(botOn('=1+1', 412), 1)], q, names).split('\n');
    expect(evil[1].endsWith(",yes,bot,'=1+1,,")).toBe(true);
    // Not linked: no customer, and still a dream by its id.
    expect(lines[3]).toContain(',,,,,,claude-code,');
    expect(lines[3].endsWith(',yes,dream,web 2026-11-08-2,,')).toBe(true);
  });

  it('dreams of two repos that share an id are two dreams, each with its own name', () => {
    const of = (repo: string, organization = ACME): Attribution => ({
      level: 'dream',
      repo,
      organization,
      project: 'Shop',
      dreamId: '2026-11-09-1',
    });
    const rep = costReport(
      [
        r(of('web'), 3),
        r(of('api'), 2),
        r(of('web', 'https://dev.azure.com/fab'), 4),
      ],
      q,
      { ...names, dreams: { 'web/2026-11-09-1': 'Cache the sprint read' } },
    );
    expect(rep.totals.kinds).toEqual([
      {
        kind: 'dream',
        costEur: 9,
        requests: 3,
        agentSeconds: null,
        unattendedSeconds: null,
        count: 3,
      },
    ]);
    const acme = rep.rows.find((x) => x.label === 'acme')!;
    expect(
      acme.children[0].children[0].children.map((x) => [x.label, x.costEur]),
    ).toEqual([
      ['Dream 2026-11-09-1 (web): Cache the sprint read', 3],
      ['Dream 2026-11-09-1 (api)', 2],
    ]);
  });

  it('grouped by task, a dream and a bot stay with their own customer in the summary', () => {
    const fab = 'https://dev.azure.com/fab';
    const byTask = { ...q, groupBy: 'task' as const };
    const sum = reportCsv(
      costReport(
        [
          r(dream('2026-11-09-1'), 3),
          r(
            {
              ...dream('2026-11-09-1'),
              organization: fab,
              project: 'Api',
            } as Attribution,
            4,
          ),
          r(dream(), 1),
          r(
            { ...dream(), organization: fab, project: 'Api' } as Attribution,
            2,
          ),
          r(botOn('reviewer', null), 5),
          r(botOn('reviewer', null, fab), 6),
          r(botOn('triage', 412), 7),
          r(botOn('triage', 413), 8),
        ],
        byTask,
        names,
      ),
    ).split('\n');
    expect(sum).toContain(
      'acme,Shop,Dreams,Dream 2026-11-09-1 (web),1,3.00,0,dream,,,,,,,,,',
    );
    expect(sum).toContain(
      'fab,Api,Dreams,Dream 2026-11-09-1 (web),1,4.00,0,dream,,,,,,,,,',
    );
    expect(sum).toContain('acme,Shop,Dreams,Dreams,1,1.00,0,dream,,,,,,,,,');
    expect(sum).toContain('fab,Api,Dreams,Dreams,1,2.00,0,dream,,,,,,,,,');
    expect(sum).toContain(
      'acme,Shop,Pull requests and builds,Bot: reviewer,1,5.00,0,bot,,,,,,,,,',
    );
    expect(sum).toContain(
      'fab,Shop,Pull requests and builds,Bot: reviewer,1,6.00,0,bot,,,,,,,,,',
    );
    // A bot's runs on two work items are two lines, each under its own.
    expect(sum).toContain(
      'acme,Shop,412 Token refresh,Bot: Triage,1,7.00,0,bot,,,,,,,,,',
    );
    expect(sum).toContain(
      'acme,Shop,413 Token refresh,Bot: Triage,1,8.00,0,bot,,,,,,,,,',
    );
  });
});

describe('costReport: time', () => {
  const time = (
    activeSeconds: number,
    claude = 0,
    opencode = 0,
  ): PeriodTime => ({
    activeSeconds,
    agentSeconds: {
      'claude-code': claude,
      'copilot-cli': 0,
      opencode,
      codex: 0,
    },
    aloneSeconds: 0,
  });
  const wt = (
    taskId: string,
    org: string,
    project: string,
    workItemId: number | null,
    t: PeriodTime,
  ): WorkItemTask => ({
    taskId,
    organization: `https://dev.azure.com/${org}`,
    project,
    workItemId,
    workItemTitle: workItemId === null ? null : `Item ${workItemId}`,
    workItemType: 'Issue',
    time: t,
    bookedSeconds: null,
    estimateHours: null,
  });
  const q = { ...nov, groupBy: 'customer' as const, billableOnly: false };
  const tn = { tasks: { t1: 'Token refresh', t2: 'Cost chip' }, brains: {} };
  /** The first row at each level, from the top down. */
  const chain = (row: CostReportRow): CostReportRow[] =>
    row.children[0] ? [row, ...chain(row.children[0])] : [row];

  it("puts a task's time on its row and on every level above it", () => {
    const t = time(3600, 7200, 1800);
    const rep = costReport([r(task('t1', 'acme', 'Shop', 412), 2)], q, tn, [
      wt('t1', 'acme', 'Shop', 412, t),
    ]);
    const rows = chain(rep.rows[0]);
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row.time).toEqual(t);
    expect(rep.totals.time).toEqual(t);
  });

  it("adds its children's time on a row", () => {
    const rep = costReport(
      [
        r(task('t1', 'acme', 'Shop', 412), 2),
        r(task('t2', 'acme', 'Shop', 412), 1),
      ],
      { ...q, groupBy: 'workItem' },
      tn,
      [
        wt('t1', 'acme', 'Shop', 412, time(600, 60)),
        wt('t2', 'acme', 'Shop', 412, time(300, 30)),
      ],
    );
    expect(rep.rows[0].time).toEqual(time(900, 90));
    expect(rep.rows[0].children.map((c) => c.time?.activeSeconds)).toEqual([
      600, 300,
    ]);
  });

  it('counts a task with only booked time, as the Work items file does', () => {
    const booked: WorkItemTask = {
      ...wt('t2', 'acme', 'Shop', 11, time(0, 0)),
      bookedSeconds: 3600,
    };
    const rep = costReport(
      [r(task('t1', 'acme', 'Shop', 8), 2)],
      { ...q, groupBy: 'workItem' },
      tn,
      [wt('t1', 'acme', 'Shop', 8, time(600, 60)), booked],
    );
    expect(rep.rows.map((x) => x.label)).toHaveLength(2);
    // The booked hours travel with the row, so the page can show why the task counts.
    expect(rep.rows.map((x) => x.bookedSeconds)).toContain(3600);
    expect(rep.rows.filter((x) => x.bookedSeconds === undefined)).toHaveLength(
      1,
    );
  });

  it('has no time on a row without a task that still exists', () => {
    const rep = costReport(
      [
        r(task('t1', 'acme', 'Shop', 412), 5),
        r(task('gone', 'acme', 'Shop', 412), 3),
        r(
          {
            level: 'bot',
            bot: 'triage',
            organization: 'https://dev.azure.com/acme',
            project: 'Shop',
            workItemId: 412,
            workItemTitle: null,
            repo: 'web',
          } as Attribution,
          2,
        ),
        r(
          {
            level: 'dream',
            repo: 'web',
            dreamId: 'd1',
            organization: 'https://dev.azure.com/acme',
            project: 'Shop',
          } as Attribution,
          1,
        ),
      ],
      { ...q, groupBy: 'workItem' },
      tn,
      [wt('t1', 'acme', 'Shop', 412, time(600))],
    );
    const item = rep.rows.find((x) => x.label.startsWith('412'));
    expect(item?.time).toEqual(time(600));
    expect(item?.children.map((c) => c.time)).toEqual([time(600), null, null]);
    const dreams = rep.rows.find((x) => x.label === 'Dreams');
    expect(dreams?.time).toBeNull();
    expect(dreams?.children[0].time).toBeNull();
  });

  it('gives a task with time and no request a row at 0', () => {
    const rep = costReport([], q, tn, [
      wt('t1', 'acme', 'Shop', 412, time(600)),
    ]);
    expect(rep.rows).toHaveLength(1);
    expect(rep.rows[0]).toMatchObject({
      label: 'acme',
      requests: 0,
      costEur: 0,
      tasks: 1,
      time: time(600),
    });
    const leaf = chain(rep.rows[0])[3];
    expect(leaf.label).toBe('Token refresh');
    expect(leaf.path).toEqual({
      customer: 'acme',
      project: 'Shop',
      workItem: '412 Item 412',
      task: 'Token refresh',
      kind: 'person',
    });
  });

  it('gives a task that did nothing no row', () => {
    const rep = costReport([], q, tn, [wt('t1', 'acme', 'Shop', 412, time(0))]);
    expect(rep.rows).toEqual([]);
    expect(rep.totals.time).toBeNull();
  });

  it('shows zero, not nothing, for a task with requests and no time', () => {
    const rep = costReport([r(task('t1', 'acme', 'Shop', 412), 2)], q, tn, [
      wt('t1', 'acme', 'Shop', 412, time(0)),
    ]);
    expect(chain(rep.rows[0])[3].time).toEqual(time(0));
    expect(rep.totals.time).toEqual(time(0));
  });

  it('drops the hours of a task whose use is all own work when billable only', () => {
    const recs = [r(task('t1', 'acme', 'Shop', 412), 2, { billable: false })];
    const tasks = [wt('t1', 'acme', 'Shop', 412, time(3600))];
    const only = costReport(recs, { ...q, billableOnly: true }, tn, tasks);
    expect(only.rows).toEqual([]);
    expect(only.totals.time).toBeNull();
    const all = costReport(recs, q, tn, tasks);
    expect(all.rows[0].time).toEqual(time(3600));
  });

  it('reads the ledger in one walk: the app hands it records that can be walked once', () => {
    const recs = [
      r(task('t1', 'acme', 'Shop', 412), 2, { billable: false }),
      r(task('t2', 'acme', 'Shop', 413), 3),
    ];
    const tasks = [
      wt('t1', 'acme', 'Shop', 412, time(3600)),
      wt('t2', 'acme', 'Shop', 413, time(600)),
    ];
    const only = { ...q, billableOnly: true };
    const once = new Map(recs.map((x) => [x.id, x])).values();
    const rep = costReport(once, only, tn, tasks);
    expect(rep).toEqual(costReport(recs, only, tn, tasks));
    expect(rep.totals.time).toEqual(time(600));
  });

  it('keeps a task with time and no request when billable only', () => {
    const rep = costReport([], { ...q, billableOnly: true }, tn, [
      wt('t1', 'acme', 'Shop', 412, time(600)),
    ]);
    expect(rep.rows[0].time).toEqual(time(600));
  });

  it("puts the time on the task's current work item when it changed", () => {
    const rep = costReport(
      [r(task('t1', 'acme', 'Shop', 10), 2)],
      { ...q, groupBy: 'workItem' },
      tn,
      [wt('t1', 'acme', 'Shop', 11, time(600))],
    );
    const by = (n: string) => rep.rows.find((x) => x.label.startsWith(n));
    expect(by('10')).toMatchObject({ costEur: 2, time: null });
    expect(by('11')).toMatchObject({ costEur: 0, time: time(600) });
    expect(rep.totals.time).toEqual(time(600));
  });

  it('ends the summary file with the hours, per agent', () => {
    const rep = costReport(
      [
        r(task('t1', 'acme', 'Shop', 412), 2),
        r(
          {
            level: 'bot',
            bot: 'triage',
            organization: 'https://dev.azure.com/acme',
            project: 'Shop',
            workItemId: 412,
            workItemTitle: null,
            repo: 'web',
          } as Attribution,
          1,
        ),
        r({ level: 'none' }, 3),
      ],
      q,
      tn,
      [wt('t1', 'acme', 'Shop', 412, time(3600, 7200, 1800))],
    );
    const sum = reportCsv(rep).split('\n');
    expect(sum[0]).toBe(
      'customer,project,work item,task,requests,cost EUR,not priced,kind,person hours,Claude Code hours,Copilot CLI hours,OpenCode est. hours,bot hours,dream hours,brain hours,unattended hours,Codex hours',
    );
    expect(sum[1]).toBe(
      'acme,Shop,412,Token refresh,1,2.00,0,person,1.00,2.00,0.00,0.50,,,,0.00,0.00',
    );
    expect(sum[2]).toMatch(/,1,1\.00,0,bot,,,,,,,,,$/);
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,3.00,0,,,,,,,,,,');
    expect(sum.at(-1)).toBe(
      'Total,,,,3,6.00,0,,1.00,2.00,0.00,0.50,,,,0.00,0.00',
    );
  });

  it('leaves the hours of the summary file empty when no task is measured', () => {
    const sum = reportCsv(
      costReport([r(task('gone', 'acme', 'Shop', 412), 2)], q, tn),
    ).split('\n');
    expect(sum[1]).toMatch(/,person,,,,,,,,,$/);
    expect(sum.at(-1)).toBe('Total,,,,1,2.00,0,,,,,,,,,,');
  });

  it("keeps two customers' tasks apart when grouped by task", () => {
    const rep = costReport(
      [
        r(task('t1', 'acme', 'Shop', 412), 2),
        r(task('t2', 'fab', 'Shop', 412), 1),
      ],
      { ...q, groupBy: 'task' },
      tn,
      [
        wt('t1', 'acme', 'Shop', 412, time(600)),
        wt('t2', 'fab', 'Shop', 412, time(300)),
      ],
    );
    expect(rep.rows.map((x) => [x.label, x.time?.activeSeconds])).toEqual([
      ['Token refresh', 600],
      ['Cost chip', 300],
    ]);
  });
});

describe('the hours of runs', () => {
  const H = 3_600_000;
  const at = (day: number, h: number) => Date.UTC(2026, 10, day, h);
  const org = { organization: 'https://dev.azure.com/acme', project: 'Shop' };
  const item = { workItemId: 412, workItemTitle: 'Token refresh' };
  const run = (
    session: string,
    from: number,
    hours: number,
    o: Partial<AgentRun> = {},
  ): AgentRun => ({
    id: `${session}-${from}`,
    tool: 'claude-code',
    session,
    at: [[from, from + hours * H]],
    ...o,
  });
  const t1 = task('t1', 'acme', 'Shop', 412, 'Token refresh');
  const session = new Map<string, string>();
  const s = (id: string, rec: CostRecord): CostRecord => {
    session.set(rec.id, id);
    return rec;
  };
  const ledger = [
    s('mine', r(t1, 10)),
    s('builder', r(t1, 4)),
    s('reviewer', r(t1, 1)),
    // The person took the build over and went on in its session.
    s('builder', r(t1, 3, { at: '2026-11-12T10:00:00.000Z' })),
    s('triage', r({ level: 'bot', ...org, ...item, bot: 'triage' }, 2)),
    s(
      'dream',
      r({ level: 'dream', repo: 'web', ...org, dreamId: '2026-11-10-1' }, 5),
    ),
    s(
      'brain',
      r({ level: 'brain', brainId: 'b1', ...org }, 1, { billable: false }),
    ),
    s(
      'try',
      r(
        {
          level: 'bot',
          organization: '',
          project: '',
          bot: '',
          workItemId: null,
          workItemTitle: null,
        },
        1,
        { billable: false },
      ),
    ),
    // Asked for in October, still at work in November.
    s(
      'night',
      r({ level: 'brain', brainId: 'b1', ...org }, 1, {
        at: '2026-10-31T23:30:00.000Z',
        billable: false,
      }),
    ),
  ];
  const build = { id: 'b1', bot: 'implementer', project: 'c1', taskId: 't1' };
  const runs = [
    run('builder', at(10, 9), 1.5, { build }),
    run('builder', at(10, 11), 0.5, { build }),
    run('reviewer', at(10, 12), 0.25, { build }),
    run('triage', at(10, 9), 0.1),
    run('dream', at(10, 2), 3),
    run('brain', at(10, 2), 0.5),
    run('brain', at(10, 5), 0.5, { asked: true }),
    run('try', at(10, 2), 0.05),
    run('night', at(1, 0) - H, 2),
    run('no-request', at(10, 2), 7),
  ];
  const sessionOf = (id: string) => session.get(id) ?? null;
  const known = {
    ...names,
    sessionOf,
    buildOf: buildOfRecords({ tasks: [], builds: [], runs, sessionOf }),
  };
  const work = runWork(ledger, {
    runs,
    sessionOf,
    fromMs: Date.parse(nov.from),
    toMs: Date.parse(nov.to),
  });
  const mine: WorkItemTask = {
    taskId: 't1',
    ...org,
    ...item,
    workItemType: 'Issue',
    time: {
      activeSeconds: 7200,
      agentSeconds: {
        'claude-code': 3600,
        'copilot-cli': 0,
        opencode: 0,
        codex: 0,
      },
      aloneSeconds: 900,
    },
    bookedSeconds: null,
    estimateHours: null,
  };
  const rep = (billableOnly: boolean) =>
    costReport(
      ledger,
      { ...nov, groupBy: 'workItem', billableOnly },
      known,
      [mine],
      work,
    );

  it('stand where the cost of their session stands, a build with the bot', () => {
    const { rows, totals } = rep(true);
    const [first] = rows;
    expect(first).toMatchObject({
      label: '412 Token refresh',
      costEur: 20,
      tasks: 1,
      runs: { bot: 2.35 * 3600, dream: 0, brain: 0, asked: 0 },
    });
    expect(
      first!.children.map((c) => [c.label, c.costEur, c.time !== null, c.runs]),
    ).toEqual([
      ['Token refresh', 13, true, null],
      [
        'Bot: Implementer',
        5,
        false,
        { bot: 8100, dream: 0, brain: 0, asked: 0 },
      ],
      ['Bot: Triage', 2, false, { bot: 360, dream: 0, brain: 0, asked: 0 }],
    ]);
    expect(totals.kinds).toMatchObject([
      {
        kind: 'person',
        costEur: 13,
        agentSeconds: 3600,
        unattendedSeconds: 900,
      },
      {
        kind: 'bot',
        costEur: 7,
        agentSeconds: 8460,
        unattendedSeconds: 8460,
        count: 2,
      },
      { kind: 'dream', costEur: 5, agentSeconds: 10_800 },
    ]);
    expect(totals.runs).toEqual({
      bot: 8460,
      dream: 10_800,
      brain: 0,
      asked: 0,
    });
  });

  it('are all there with own work, also of what no customer has and of a run over the end of a month', () => {
    const { totals } = rep(false);
    expect(totals.runs).toEqual({
      bot: 8640,
      dream: 10_800,
      brain: 7200,
      asked: 1800,
    });
    expect(totals.notLinkedRuns).toEqual({
      bot: 180,
      dream: 0,
      brain: 0,
      asked: 0,
    });
  });

  it.each([true, false])(
    'add up to the same in the page and both files (billable only: %s)',
    (billableOnly) => {
      const page = rep(billableOnly);
      const summary = reportCsv(page).split('\n');
      const items = workItemsCsv(ledger, page.query, known, [mine], work).split(
        '\n',
      );
      const hours = (seconds: number) => (seconds / 3600).toFixed(2);
      const { bot, dream, brain, asked } = page.totals.runs!;
      // A quarter of an hour of the person's own task, and no question they waited for.
      const alone = 900 + bot + dream + brain - asked;
      for (const file of [summary, items]) {
        expect(file[0]).toMatch(
          /,bot hours,dream hours,brain hours,unattended hours,Codex hours/,
        );
        const at = file[0].split(',').indexOf('bot hours');
        const cells = file.map((l) => l.split(',').slice(at, at + 4));
        expect(cells.at(-1)).toEqual([bot, dream, brain, alone].map(hours));
        const sum = (i: number) =>
          cells.slice(1, -1).reduce((n, c) => n + Number(c[i]), 0);
        [bot, dream, brain, alone].forEach((n, i) =>
          expect(Math.abs(sum(i) - n / 3600)).toBeLessThan(0.02),
        );
      }
      const at412 = items.find((l) => l.includes(',412,'))!.split(',');
      const column = (name: string) =>
        at412[items[0]!.split(',').indexOf(name)];
      expect(column('cost EUR people')).toBe('13.00');
      expect(column('cost EUR bots')).toBe('7.00');
      expect(column('Claude Code hours')).toBe('1.00');
      expect(column('bot hours')).toBe('2.35');
      expect(column('bot runs')).toBe('2');
      expect(column('unattended hours')).toBe('2.60');
    },
  );

  describe('of a build that practises, which a person had for a while', () => {
    const rounds = [aRound({ session: 'builder', reviewSession: 'reviewer' })];
    const steers = [
      aSteer({
        from: '2026-11-12T09:00:00.000Z',
        until: '2026-11-12T11:00:00.000Z',
        told: true,
        changed: true,
      }),
    ];
    const both = (own: CostRecord[] = [], practising = true) => {
      const of = {
        tasks: [],
        builds: [aBuild({ practising, rounds, steers })],
        sessionOf,
      };
      const free = ledger
        .filter((x) => ['builder', 'reviewer'].includes(sessionOf(x.id) ?? ''))
        .map((x) => ({ ...x, billable: false }));
      const all = [...free, ...own];
      const named = {
        ...known,
        buildOf: buildOfRecords(of),
        practised: practisedRecords(of),
      };
      const q = { ...nov, groupBy: 'workItem' as const, billableOnly: true };
      const csv = workItemsCsv(all, q, named, [mine]).split('\n');
      const head = csv[0].split(',');
      const total = csv.at(-1)!.split(',');
      return {
        page: costReport(all, q, named, [mine]).totals,
        hours: total[head.indexOf('Claude Code hours')],
      };
    };

    it('the hours of the person and of their tab count at once, the AI cost there does not', () => {
      const { page, hours } = both();
      expect(page.costEur).toBe(0);
      expect(page.time).toEqual(mine.time);
      expect(hours).toBe('1.00');
    });

    it('a conversation the person began counts with its cost', () => {
      const { page } = both([s('mine', r(t1, 6))]);
      expect(page.costEur).toBe(6);
      expect(page.time).toEqual(mine.time);
    });

    it('work the person marked as not billable stays own work', () => {
      const own = [s('mine', r(t1, 6, { billable: false }))];
      expect(both(own).page.time).toBeNull();
      expect(both([], false).page.time).toBeNull();
    });
  });

  it('know a build by the build itself too, until it ended', () => {
    const buildOf = buildOfRecords({
      tasks: [],
      builds: [
        aBuild({
          endedAt: '2026-11-10T11:00:00.000Z',
          rounds: [aRound({ session: 'builder', reviewSession: 'reviewer' })],
        }),
      ],
      sessionOf: () => null,
      // A helper of OpenCode.
      parentOf: sessionOf,
    });
    expect(ledger.map((x) => buildOf(x)?.bot ?? null).slice(0, 5)).toEqual([
      null,
      'implementer',
      'implementer',
      null,
      null,
    ]);
  });
});
