import { describe, expect, it, vi } from 'vitest';
import type { BudgetTokens } from '../../shared/budget';
import { OFFICIAL_USD_TO_EUR } from '../../shared/usage';
import { priceBook } from '../pricing/priceBook';
import { priceEur } from '../pricing/requests';
import {
  dayWindow,
  hasPrice,
  limitChecks,
  overLimit,
  usageToday,
} from './limit';

const zero: BudgetTokens = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
};
const at = (d: number, h: number, m: number) =>
  new Date(2026, 10, d, h, m, 0).getTime();

describe('overLimit', () => {
  it('tokens: at the limit is over, below it is not', () => {
    const l = { kind: 'tokens', perDay: 1000 } as const;
    expect(overLimit(l, { day: 'd', tokens: 1000, eur: 0 })).toBe(true);
    expect(overLimit(l, { day: 'd', tokens: 999, eur: 0 })).toBe(false);
  });
  it('none is never over', () => {
    expect(
      overLimit({ kind: 'none' }, { day: 'd', tokens: 1e12, eur: 1e9 }),
    ).toBe(false);
  });
  it('eur: compares euros; an unmeasurable (null) spend is over', () => {
    const l = { kind: 'eur', perDay: 2 } as const;
    expect(overLimit(l, { day: 'd', tokens: 1, eur: 2 })).toBe(true);
    expect(overLimit(l, { day: 'd', tokens: 1, eur: 1.99 })).toBe(false);
    expect(overLimit(l, { day: 'd', tokens: 1, eur: null })).toBe(true);
  });
});

describe('dayWindow', () => {
  it('23:59 and 00:01 the next day are different days that meet', () => {
    const a = dayWindow(at(20, 23, 59));
    const b = dayWindow(at(21, 0, 1));
    expect(a.day).toBe('2026-11-20');
    expect(b.day).toBe('2026-11-21');
    expect(a.until).toBe(b.since);
    expect(a.since).toBe(at(20, 0, 0));
  });
});

describe('usageToday', () => {
  const reader = (byModel: Record<string, BudgetTokens>, tokens = 0) => ({
    dreamTokens: vi.fn(() => ({
      tokens,
      requests: Object.entries(byModel).map(([model, t]) => ({
        model,
        t,
        size: 1,
      })),
    })),
  });
  it('asks for the window of the given time and prices per model', async () => {
    const r = reader(
      {
        'p/a': { ...zero, inputTokens: 1 },
        'p/b': { ...zero, inputTokens: 2 },
      },
      3,
    );
    const price = vi.fn((_m: string, t: BudgetTokens) => t.inputTokens * 0.5);
    const u = await usageToday(r, price, at(20, 12, 0), 'p1');
    expect(r.dreamTokens).toHaveBeenCalledWith(
      at(20, 0, 0),
      at(21, 0, 0),
      'Shellie dream p1:',
    );
    expect(u).toEqual({ day: '2026-11-20', tokens: 3, eur: 1.5 });
  });
  it('eur is null when a used model has no price; zero with no usage', async () => {
    expect(
      (
        await usageToday(
          reader({ 'p/a': { ...zero, inputTokens: 1 } }, 1),
          () => null,
          1,
          'p1',
        )
      ).eur,
    ).toBeNull();
    expect((await usageToday(reader({}), () => null, 1, 'p1')).eur).toBe(0);
  });
});

describe('pricing', () => {
  it('hasPrice is true for a model with a rate (provider prefix ignored), false without', () => {
    expect(hasPrice('anthropic/claude-sonnet-5-5')).toBe(true);
    expect(hasPrice('nobody/not-a-model-7')).toBe(false);
  });
  it('a day of small requests has the price of small requests', async () => {
    // One request over 100K of input costs five times as much on this model.
    const t = { ...zero, inputTokens: 1_000_000 };
    const model = 'anthropic/claude-haiku-5-5';
    expect(priceEur(model, t, 50_000)).toBeCloseTo(
      priceEur(model, t, 150_000)! / 5,
      5,
    );
    const day = async (size: number) =>
      (
        await usageToday(
          {
            dreamTokens: () => ({ tokens: 1, requests: [{ model, t, size }] }),
          },
          priceEur,
          1,
          'p1',
        )
      ).eur;
    expect(await day(50_000)).toBe(priceEur(model, t, 50_000));
  });
  it('priceEur prices with the official table, null without a rate', () => {
    const t = { ...zero, inputTokens: 1_000_000 };
    expect(priceEur('anthropic/claude-sonnet-5-5', t)).toBeGreaterThan(0);
    expect(priceEur('nobody/not-a-model-7', t)).toBeNull();
  });
  it('a price the person set in Settings counts, and stops counting when it is taken away', () => {
    const t = { ...zero, inputTokens: 1_000_000 };
    priceBook.set({
      own: [
        {
          model: 'not-a-model-7',
          inputPerM: 2,
          cachedInputPerM: 0,
          cacheWritePerM: 0,
          outputPerM: 0,
        },
      ],
      usdToEur: 0.5,
    });
    try {
      expect(hasPrice('nobody/not-a-model-7')).toBe(true);
      expect(priceEur('nobody/not-a-model-7', t)).toBe(1);
    } finally {
      priceBook.set({ own: [], usdToEur: OFFICIAL_USD_TO_EUR });
    }
    expect(hasPrice('nobody/not-a-model-7')).toBe(false);
  });
});

describe('limitChecks', () => {
  const NONE = { tokens: 0, eur: 0 };
  /** `p1` and `p2` dream for brain `b1`; OpenCode has 500 tokens of `p1`'s dreams on the 20th. */
  const make = (over: Partial<Parameters<typeof limitChecks>[0]> = {}) => {
    const clock = { t: at(20, 10, 0) };
    const dreamTokens = vi.fn(
      (since: number, _until: number, prefix?: string) => ({
        tokens:
          since === at(20, 0, 0) && prefix === 'Shellie dream p1:' ? 500 : 0,
        requests: [],
      }),
    );
    const c = limitChecks({
      reader: { dreamTokens },
      readerNow: { dreamTokens },
      priceEur: () => 0,
      dreamsWith: (p) =>
        p === 'none'
          ? null
          : {
              brainId: 'b1',
              brainName: 'B',
              model: 'x/y',
              limit: { kind: 'tokens' as const, perDay: 1000 },
            },
      projectsOf: () => ['p1', 'p2'],
      brainUsed: () => NONE,
      reported: () => NONE,
      now: () => clock.t,
      ...over,
    });
    return { c, clock, dreamTokens };
  };

  it('leaves out what OpenCode read from the cache', async () => {
    const dreamTokens = () => ({
      tokens: 500,
      requests: [
        { model: 'x/y', t: { ...zero, cacheReadTokens: 450 }, size: 1 },
      ],
    });
    const { c } = make({
      reader: { dreamTokens },
      readerNow: { dreamTokens },
      projectsOf: () => ['p1'],
    });
    expect((await c.usage('p1')).tokens).toBe(50);
    expect(c.dreamsToday('b1').tokens).toBe(50);
    // What the dream itself used is all of it.
    expect(await c.tokens('p1', at(20, 0, 0), 2)).toBe(500);
  });

  it('has no room without a brain', async () => {
    expect(await make().c.hasRoom('none', true)).toBe(false);
    expect(await make().c.overLimitFor('none', at(20, 10, 0))).toBe(true);
  });

  it('starts by itself while half of the day is left; one asked for may use the rest', async () => {
    const using = (tokens: number) =>
      make({ brainUsed: () => ({ tokens, eur: 0 }) }).c;
    // With the 500 the dreams used, half of 1000 is gone.
    expect(await using(0).hasRoom('p1')).toBe(false);
    expect(await using(499).hasRoom('p1', true)).toBe(true);
    expect(await using(500).hasRoom('p1', true)).toBe(false);
    expect(await make({ projectsOf: () => ['p2'] }).c.hasRoom('p2')).toBe(true);
  });

  it('adds the brain, the dreams of every project of it, and what Claude Code reported', async () => {
    const { c } = make({
      brainUsed: (id) => ({ tokens: id === 'b1' ? 30 : 9999, eur: 0.5 }),
      reported: (p, day) =>
        p === 'p2' && day === '2026-11-20' ? { tokens: 7, eur: 1 } : NONE,
    });
    const all = { day: '2026-11-20', tokens: 537, eur: 1.5 };
    expect(await c.usage('p1')).toEqual(all);
    expect(await c.usage('p2')).toEqual(all);
    // Without the brain's own runs, which add these themselves.
    expect(c.dreamsToday('b1')).toEqual({ tokens: 507, eur: 1 });
  });

  it('counts a Claude Code run while it runs, until it ended', async () => {
    const { c, clock } = make();
    c.using('p1', { tokens: 600, eur: null });
    expect(await c.usage('p1')).toMatchObject({ tokens: 1100, eur: null });
    expect(await c.overLimitFor('p1', clock.t)).toBe(true);
    c.using('p1', null);
    expect((await c.usage('p1')).tokens).toBe(500);
    expect(await c.overLimitFor('p1', clock.t)).toBe(false);
  });

  it('measures a run against the day it started in, also after midnight', async () => {
    const { c, clock } = make({
      brainUsed: (_id, t) => ({ tokens: t < at(21, 0, 0) ? 500 : 0, eur: 0 }),
    });
    const startedAt = (clock.t = at(20, 23, 59));
    expect(await c.overLimitFor('p1', startedAt)).toBe(true);
    clock.t = at(21, 0, 1);
    expect(await c.overLimitFor('p1', startedAt)).toBe(true); // still yesterday's day
    expect(await c.hasRoom('p1')).toBe(true); // a new dream sees zero
  });

  it('one that started by itself leaves the last fifth, one a person asked for does not', async () => {
    // The limit is 1 000 tokens; the dreams of p1 use 500 and the brain 300.
    const { c, clock } = make({
      brainUsed: () => ({ tokens: 300, eur: 0 }),
    });
    expect((await c.usage('p1')).tokens).toBe(800);
    expect(await c.overLimitFor('p1', clock.t)).toBe(true);
    expect(await c.overLimitFor('p1', clock.t, true)).toBe(false);
  });

  it('waits for the figure, holds to the limit as it is then, and passes on a read that failed', async () => {
    let read!: {
      resolve: (tokens: number) => void;
      reject: (e: Error) => void;
    };
    let perDay = 1000;
    const { c } = make({
      reader: {
        dreamTokens: () =>
          new Promise((resolve, reject) => {
            read = {
              resolve: (tokens) => resolve({ tokens, requests: [] }),
              reject,
            };
          }),
      },
      projectsOf: () => ['p1'],
      dreamsWith: () => ({
        brainId: 'b1',
        brainName: 'B',
        model: 'x/y',
        limit: { kind: 'tokens', perDay },
      }),
    });
    const said = vi.fn();
    const room = c.hasRoom('p1').then(said);
    await new Promise((done) => setTimeout(done, 5));
    expect(said).not.toHaveBeenCalled();
    perDay = 500;
    read.resolve(300);
    await room;
    expect(said).toHaveBeenCalledWith(false);
    const failed = c.hasRoom('p1');
    read.reject(new Error('database is locked'));
    await expect(failed).rejects.toThrow('locked');
  });

  it('tokens pass through', async () => {
    const { c, dreamTokens } = make();
    expect(await c.tokens('p1', at(20, 0, 0), 2)).toBe(500);
    expect(dreamTokens).toHaveBeenLastCalledWith(
      at(20, 0, 0),
      2,
      'Shellie dream p1:',
    );
  });
});
