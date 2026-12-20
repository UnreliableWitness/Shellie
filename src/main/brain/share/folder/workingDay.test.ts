import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { afterWorkingDay } from './workingDay';

const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Brussels';
});
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

describe('afterWorkingDay', () => {
  it.each([
    ['a Wednesday', [2026, 11, 16, 9, 30], [2026, 11, 17, 9, 30]],
    ['Friday 15:00', [2026, 11, 18, 15, 0], [2026, 11, 21, 15, 0]],
    ['Saturday 10:00', [2026, 11, 19, 10, 0], [2026, 11, 22, 0, 0]],
    // the clocks go forward on Sunday 2027-03-28, and back on Sunday 2027-10-31
    ['a Friday before summer time', [2027, 2, 26, 15, 0], [2027, 2, 29, 15, 0]],
    ['a Friday before winter time', [2027, 9, 29, 15, 0], [2027, 10, 1, 15, 0]],
  ])('%s', (_, from, to) => {
    const date = (p: number[]) => new Date(p[0], p[1], p[2], p[3], p[4]);
    expect(afterWorkingDay(date(from))).toEqual(date(to));
  });

  it('counts in local time', () => {
    // Friday 23:30 in Brussels, Friday 22:30 UTC: half an hour of it counts, the rest on Monday
    expect(
      afterWorkingDay(new Date('2026-12-18T22:30:00Z')).toISOString(),
    ).toBe('2026-12-21T22:30:00.000Z');
  });
});
