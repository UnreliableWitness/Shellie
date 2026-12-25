import { describe, expect, it } from 'vitest';
import {
  buildLimitOf,
  computerLimitOf,
  defaultBots,
  ownLimitOf,
  withComputerLimit,
  withLimit,
  withoutBot,
} from './bots';
import { brainLimitOf, brainLimitPatch } from './brain';
import { readDayLimit, usedOf, type DayLimit } from './dayLimit';

const eur: DayLimit = { kind: 'eur', perDay: 1.5 };
const tokens: DayLimit = { kind: 'tokens', perDay: 9_000_000 };

describe('a daily limit in the unit it was typed in', () => {
  it('counts in its own unit; euros nobody can count leave no room', () => {
    const used = { tokens: 10, eur: 2 };
    expect(usedOf(eur, used)).toBe(2);
    expect(usedOf(tokens, used)).toBe(10);
    expect(usedOf(eur, { tokens: 0, eur: null })).toBe(Infinity);
  });
  it.each([0, -1, NaN, Infinity, '5', undefined])('refuses %s', (perDay) => {
    expect(() => readDayLimit({ kind: 'eur', perDay })).toThrow();
    expect(() => readDayLimit({ kind: 'tokens', perDay })).toThrow();
  });
  it('refuses half a token, no kind and none', () => {
    for (const bad of [
      { kind: 'tokens', perDay: 1.5 },
      { perDay: 5 },
      { kind: 'none' },
      null,
    ])
      expect(() => readDayLimit(bad)).toThrow();
  });
  it('is kept for a bot, its builds, the computer and a brain, and the last one typed holds', () => {
    let s = defaultBots();
    for (const l of [eur, tokens, eur]) {
      s = withLimit(withLimit(s, 'limits', 'b', l), 'buildLimits', 'b', l);
      expect(ownLimitOf(s, 'b')).toEqual(l);
      expect(buildLimitOf(s, 'b')).toEqual(l);
      expect(computerLimitOf(withComputerLimit({ projects: {} }, l))).toEqual(
        l,
      );
      expect(
        brainLimitOf({
          dailyTokenCap: 5,
          dailyEurCap: 3,
          ...brainLimitPatch(l),
        }),
      ).toEqual(l);
    }
    const gone = withoutBot(s, 'b');
    expect(ownLimitOf(gone, 'b')).toBeNull();
    expect(buildLimitOf(gone, 'b')).toEqual({
      kind: 'tokens',
      perDay: 20_000_000,
    });
  });
});
