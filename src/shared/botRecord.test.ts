import { describe, expect, it } from 'vitest';
import { kindName, kindOf, kindRecords, opensNow } from './botRecord';
import type { WayUse } from './ways';

const day = (n: number) =>
  `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;
const use = (n: number, over: Partial<WayUse> = {}): WayUse => ({
  format: 1,
  work: `item-${n}`,
  title: `Item ${n}`,
  at: day(n),
  install: 'i1',
  by: 'bot',
  ways: [],
  end: 'good',
  endAt: day(n),
  type: 'Bug',
  size: 's',
  ...over,
});
const five = (...ends: NonNullable<WayUse['end']>[]) =>
  ends.map((end, i) => use(i + 1, { end }));
const good = five('good', 'mixed', 'good', 'good', 'good');
const on = (n: number) => [{ kind: 'bug|s', on: true, at: day(n) }];
const only = (...a: Parameters<typeof kindRecords>) => {
  const all = kindRecords(...a);
  expect(all).toHaveLength(1);
  return all[0];
};

describe('the record of a kind of work', () => {
  it('is ready with five accepted, four of them without a change', () => {
    expect(only(good, [])).toMatchObject({ state: 'ready', asks: true });
    expect(only(good.slice(1), []).state).toBe('building');
    expect(only(five('mixed', 'mixed', 'good', 'good', 'good'), []).state).toBe(
      'building',
    );
    expect(only(five('good', 'good', 'good', 'good', 'bad'), []).state).toBe(
      'building',
    );
  });

  it('counts the last five only, by kind, and only what a bot ended', () => {
    const old = use(1, { end: 'bad', work: 'old', endAt: '2026-11-01' });
    expect(only([old, ...good], []).state).toBe('ready');
    const others = [
      use(6, { by: 'person', end: 'bad' }),
      use(7, { end: null }),
      use(8, { size: null }),
      use(9, { type: undefined }),
    ];
    expect(only([...good, ...others], []).last.map((e) => e.work)).toEqual([
      'item-5',
      'item-4',
      'item-3',
      'item-2',
      'item-1',
    ]);
    const kinds = kindRecords(
      [...good, use(6, { size: 'm' }), use(7, { type: 'bug' })],
      [],
    );
    expect(kinds.map(kindName)).toEqual(['Bug, M', 'Bug, S']);
  });

  it('is on when a person says so, and asks no more after "Not now"', () => {
    expect(only(good, on(6))).toMatchObject({ state: 'on', asks: false });
    expect(only(good, [{ ...on(6)[0], on: false }])).toMatchObject({
      state: 'ready',
      asks: false,
    });
  });

  it('one bad end since stops it and says which, until it is earned anew', () => {
    const bad = use(8, { end: 'bad' });
    expect(only([...good, bad], on(6))).toMatchObject({
      state: 'back',
      asks: true,
      because: { work: 'item-8' },
    });
    const anew = [9, 10, 11, 12, 13].map((n) => use(n));
    expect(only([...good, bad, ...anew], on(6))).toMatchObject({
      state: 'ready',
      asks: true,
    });
  });
});

describe('opening by itself', () => {
  const kind = kindOf(' Bug ', 's');
  it('only what became ready after the switch, of a kind that is on now', () => {
    const now = (uses: WayUse[], endedAt: string | null, k = kind) =>
      opensNow(kindRecords(uses, on(6)), on(6), { kind: k, endedAt });
    expect(now(good, day(7))).toBe(true);
    expect(now(good, day(5))).toBe(false);
    expect(now(good, null)).toBe(false);
    expect(now(good, day(7), 'bug|m')).toBe(false);
    expect(now(good, day(7), null)).toBe(false);
    expect(now([...good, use(8, { end: 'bad' })], day(9))).toBe(false);
    expect(opensNow(kindRecords(good, []), [], { kind, endedAt: day(7) })).toBe(
      false,
    );
  });
});
