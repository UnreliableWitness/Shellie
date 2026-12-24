import { describe, expect, it, vi } from 'vitest';
import type { CostRecord } from '../../../shared/ledger';
import { testTask } from '../../test-helpers/task';
import { createFigures, sizeOfTags, workCost, workDays } from './figures';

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

  it('is not known without records, nor when none has a price', () => {
    expect(workCost([], WORK)).toBeNull();
    expect(workCost([rec(null), rec(null)], WORK)).toBeNull();
    expect(workCost([rec(null), rec(0.5)], WORK)).toEqual({
      tokens: 30,
      eur: 0.5,
    });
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

it('reads the size from the tags', () => {
  expect(sizeOfTags(['ai', 'Size-M'])).toBe('m');
  expect(sizeOfTags(['ai'])).toBeNull();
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

  it('walks the ledger once for each work', async () => {
    let walks = 0;
    const records = {
      [Symbol.iterator]: () => {
        walks += 1;
        return [rec(1), rec(2, {}, '2026-12-01T12:00:00.000Z')].values();
      },
    };
    const figures = createFigures(deps({ records: async () => records }));
    expect(await figures(task, how)).toMatchObject({
      cost: { tokens: 30, eur: 3 },
      days: 2.9,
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

  it('does without what cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fails = async () => {
      throw new Error('offline');
    };
    const figures = createFigures(deps({ records: fails, tags: fails }));
    expect(await figures(task, how)).toEqual({
      size: null,
      cost: null,
      days: 3,
      rounds: 2,
    });
    log.mockRestore();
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
