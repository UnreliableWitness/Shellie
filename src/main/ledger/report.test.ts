import { describe, expect, it } from 'vitest';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { costReport, kindOf, reportCsv, requestsCsv } from './report';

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
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,2.00,0,');
    expect(sum.at(-1)).toBe('Total,,,,7,28.00,1,');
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
      'customer,project,work item,task,requests,cost EUR,not priced,kind',
    );
    expect(sum).toContain(
      'acme,Shop,412 Token refresh,Token refresh,2,15.00,0,person',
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
      { kind: 'person', costEur: 16, requests: 2, count: null },
      { kind: 'bot', costEur: 15.5, requests: 5, count: 2 },
      { kind: 'dream', costEur: 6, requests: 3, count: 2 },
      { kind: 'brain', costEur: 7, requests: 1, count: null },
      { kind: 'other', costEur: 9, requests: 2, count: null },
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
      { kind: 'bot', costEur: 2, requests: 1, count: null },
      { kind: 'dream', costEur: 1, requests: 1, count: null },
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
      'acme,Shop,Dreams,Dream 2026-11-09-1 (web): =SUM(1),1,3.00,0,dream',
    );
    expect(sum).toContain(
      'acme,Shop,Pull requests and builds,Bot: reviewer,1,1.00,0,bot',
    );
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,2.00,0,');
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
      { kind: 'dream', costEur: 9, requests: 3, count: 3 },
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
      'acme,Shop,Dreams,Dream 2026-11-09-1 (web),1,3.00,0,dream',
    );
    expect(sum).toContain(
      'fab,Api,Dreams,Dream 2026-11-09-1 (web),1,4.00,0,dream',
    );
    expect(sum).toContain('acme,Shop,Dreams,Dreams,1,1.00,0,dream');
    expect(sum).toContain('fab,Api,Dreams,Dreams,1,2.00,0,dream');
    expect(sum).toContain(
      'acme,Shop,Pull requests and builds,Bot: reviewer,1,5.00,0,bot',
    );
    expect(sum).toContain(
      'fab,Shop,Pull requests and builds,Bot: reviewer,1,6.00,0,bot',
    );
    // A bot's runs on two work items are two lines, each under its own.
    expect(sum).toContain(
      'acme,Shop,412 Token refresh,Bot: Triage,1,7.00,0,bot',
    );
    expect(sum).toContain(
      'acme,Shop,413 Token refresh,Bot: Triage,1,8.00,0,bot',
    );
  });
});
