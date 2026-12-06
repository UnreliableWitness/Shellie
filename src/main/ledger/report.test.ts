import { describe, expect, it } from 'vitest';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { costReport, reportCsv, requestsCsv } from './report';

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
    model: 'claude-fable-5-2',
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
      unpriced: { requests: 1, models: ['claude-fable-5-2'] },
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
    expect(sum.at(-2)).toBe('Not linked to a task,,,,1,2.00,0');
    expect(sum.at(-1)).toBe('Total,,,,7,28.00,1');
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
      'customer,project,work item,task,requests,cost EUR,not priced',
    );
    expect(sum).toContain(
      'acme,Shop,412 Token refresh,Token refresh,2,15.00,0',
    );
    const lines = requestsCsv(records, q, names).split('\n');
    expect(lines[0]).toBe(
      'date,customer,project,work item,title,task,tool,model,input tokens,output tokens,cache read tokens,cache write tokens,rate,cost EUR,billable',
    );
    expect(lines).toHaveLength(1 + 7);
    expect(
      lines.some((l) => l.includes('claude-fable-5-2') && l.endsWith(',,yes')),
    ).toBe(true);
  });
  it('a bot’s run counts on its work item beside the tasks, not as a task; one with no work item is not linked', () => {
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
    expect(rep.totals).toMatchObject({ billableEur: 13, notLinkedEur: 1 });
    const lines = requestsCsv([r(bot(412), 2)], q, names).split('\n');
    expect(lines[1]).toContain(',acme,Shop,412,Token refresh,Bot: Triage,');
  });
});
