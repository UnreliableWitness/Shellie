import { expect, it } from 'vitest';
import { asRecord } from './guards';

it('asRecord gives a plain object back, and null for anything else', () => {
  const o = { a: 1 };
  expect(asRecord(o)).toBe(o);
  for (const v of [null, undefined, [], 'x', 1]) expect(asRecord(v)).toBeNull();
});
