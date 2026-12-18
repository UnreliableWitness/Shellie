import { expect, it } from 'vitest';
import { pausedUntil } from './waits';

const now = new Date('2026-12-18T10:00:00Z');

it('a pause runs from the last try, and one from the future is none', () => {
  const t = { tries: 1, at: '2026-12-18T09:58:00.000Z' };
  expect(pausedUntil(t, now)).toBe(Date.parse('2026-12-18T10:03:00Z'));
  expect(pausedUntil(undefined, now)).toBe(0);
  // the clock was ahead when it was written
  expect(pausedUntil({ tries: 9, at: '2027-06-01T00:00:00.000Z' }, now)).toBe(
    0,
  );
});
