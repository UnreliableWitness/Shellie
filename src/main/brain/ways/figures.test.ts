import { describe, expect, it, vi } from 'vitest';
import type { CostRecord } from '../../../shared/ledger';
import type { Task } from '../../../shared/types';
import { eurOf } from '../../../shared/ways';
import { testTask } from '../../test-helpers/task';
import { createFigures, tally, workDays, type LedgerWork } from './figures';

const WORK = {
  organization: 'https://dev.azure.com/acme',
  project: 'Shop',
  workItemId: 7,
};
const TASK = {
  level: 'task',
  taskId: 't1',
  ...WORK,
  workItemTitle: 'Orders',
  workItemType: 'Bug',
  repo: 'shop',
};
/** A made-up request of 15 tokens. */
const rec = (
  costEur: number | null,
  attribution: object = {},
  at = '2026-12-02T09:00:00.000Z',
) =>
  ({
    id: `r${costEur}`,
    at,
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 3,
    cacheWrite5mTokens: 4,
    cacheWrite1hTokens: 5,
    costEur,
    attribution: { ...TASK, ...attribution },
  }) as unknown as CostRecord;

const workCost = (records: CostRecord[], work: LedgerWork) =>
  tally(records)(work).cost;

describe('what work cost', () => {
  it('adds up what its tasks used, a bot’s build among them, in cents', () => {
    expect(workCost([rec(1.111), rec(2.222, { taskId: 't2' })], WORK)).toEqual({
      tokens: 30,
      eur: 3.33,
    });
  });

  it.each([
    ['another work item', { workItemId: 8 }],
    ['no work item', { workItemId: null }],
    ['another project', { project: 'Other' }],
    ['another organization', { organization: 'https://dev.azure.com/other' }],
    ['a bot’s run on the item', { level: 'bot', bot: 'triage' }],
    ['a dream', { level: 'dream' }],
    ['a brain job', { level: 'brain', brainId: 'b1' }],
  ])('leaves out %s', (_name, over) => {
    expect(workCost([rec(5, over)], WORK)).toBeNull();
    expect(workCost([rec(5, over), rec(1)], WORK)).toEqual({
      tokens: 15,
      eur: 1,
    });
  });

  it('is not known without records', () => {
    expect(workCost([], WORK)).toBeNull();
  });

  it.each([
    ['none has a price', [null, null], 30],
    ['one of three has a price', [null, 0.5, null], 45],
    ['one of three has no price', [0.5, null, 0.5], 45],
  ])('has tokens and no known euros when %s', (_name, prices, tokens) => {
    const cost = workCost(
      prices.map((eur) => rec(eur)),
      WORK,
    );
    expect(cost).toEqual({ tokens, eur: null });
    expect(eurOf({ cost })).toBeNull();
  });

  it('is known to be nothing with a model that is free', () => {
    const cost = workCost([rec(0), rec(0)], WORK);
    expect(cost).toEqual({ tokens: 30, eur: 0 });
    expect(eurOf({ cost })).toBe(0);
  });

  it('is known when what has no price used no tokens', () => {
    const none = {
      ...rec(null),
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
    };
    expect(workCost([none, rec(0.5)], WORK)).toEqual({ tokens: 15, eur: 0.5 });
  });
});

describe('how long work took', () => {
  it.each([
    ['2026-12-01T00:00:00Z', '2026-12-03T12:00:00Z', 2.5],
    ['2026-12-01T00:00:00Z', '2026-12-01T01:00:00Z', 0],
    ['2026-12-01T00:00:00Z', null, null],
    [null, '2026-12-01T00:00:00Z', null],
    ['2026-12-01T00:00:00Z', '', null],
    ['2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z', null],
  ])('from %s to %s: %s days', (from, to, days) => {
    expect(workDays(from, to)).toBe(days);
  });
});

describe('the figures of work that ended', () => {
  const task = testTask({ createdAt: '2026-12-01T09:00:00.000Z' });
  const deps = (over: Partial<Parameters<typeof createFigures>[0]> = {}) => ({
    records: vi.fn(async (): Promise<Iterable<CostRecord>> => [rec(1)]),
    item: () => WORK,
    tags: async (): Promise<string[]> => ['size-s'],
    ...over,
  });
  const how = { mergedAt: '2026-12-04T09:00:00.000Z', rounds: 2 };

  it('counts the days from the first request, and reads the ledger once', async () => {
    const d = deps();
    const figures = createFigures(d);
    expect(d.records).not.toHaveBeenCalled();
    const all = { size: 's', cost: { tokens: 15, eur: 1 }, days: 2, rounds: 2 };
    expect(await figures(task, how)).toEqual(all);
    expect(await figures(task, how)).toEqual(all);
    expect(d.records).toHaveBeenCalledOnce();
  });

  it('walks the ledger once for all works', async () => {
    let walks = 0;
    const records = {
      [Symbol.iterator]: () => {
        walks += 1;
        return [
          rec(1),
          rec(5, { workItemId: 8 }),
          rec(2, {}, '2026-12-01T12:00:00.000Z'),
        ].values();
      },
    };
    const item = (t: Task) => (t === task ? WORK : { ...WORK, workItemId: 8 });
    const figures = createFigures(deps({ records: async () => records, item }));
    expect(await figures(task, how)).toMatchObject({
      cost: { tokens: 30, eur: 3 },
      days: 2.9,
    });
    expect(await figures(testTask(), how)).toMatchObject({
      cost: { tokens: 15, eur: 5 },
    });
    expect(walks).toBe(1);
  });

  it('counts them from the task when the ledger holds nothing of it', async () => {
    const figures = createFigures(deps({ records: async () => [] }));
    expect(await figures(task, how)).toMatchObject({ cost: null, days: 3 });
  });

  it('knows no days of work that was not merged', async () => {
    expect(
      await createFigures(deps())(task, { mergedAt: null, rounds: null }),
    ).toEqual({
      size: 's',
      cost: { tokens: 15, eur: 1 },
      days: null,
      rounds: null,
    });
  });

  it('does without a ledger that cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fails = async () => {
      throw new Error('offline');
    };
    const figures = createFigures(deps({ records: fails }));
    expect(await figures(task, how)).toEqual({
      size: 's',
      cost: null,
      days: 3,
      rounds: 2,
    });
    log.mockRestore();
  });

  it('knows no size of an item that is gone, and fails when its tags cannot be read', async () => {
    const gone = createFigures(deps({ tags: async () => null }));
    expect(await gone(task, how)).toMatchObject({ size: null });
    const tags = vi
      .fn(async () => ['size-s'])
      .mockRejectedValueOnce(new Error('offline'));
    const figures = createFigures(deps({ tags }));
    await expect(figures(task, how)).rejects.toThrow('offline');
    expect(await figures(task, how)).toMatchObject({ size: 's' });
  });

  it('knows neither size nor cost of work without a work item', async () => {
    const tags = vi.fn(async () => ['size-s']);
    const figures = createFigures(deps({ item: () => null, tags }));
    expect(await figures(task, how)).toMatchObject({ size: null, cost: null });
    expect(tags).not.toHaveBeenCalled();
    expect(await figures(undefined, how)).toEqual({
      size: null,
      cost: null,
      days: null,
      rounds: 2,
    });
  });
});
