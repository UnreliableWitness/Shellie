import { describe, expect, it } from 'vitest';
import type { Staged } from '../../../../shared/ways';
import { reviewRows } from './reviewRows';

const staged = (...known: (string | null)[]): Staged[] =>
  known.map((k, i) => ({
    id: `s${i}`,
    work: `item-${i}`,
    title: `Task ${i}`,
    ways: [{ id: `${i}`, known: k, title: '', when: `it is ${i}`, do: 'x' }],
  }));
const PAGE = 'wiki/way-tidy.md';
const ids = (s: Staged[], pages = [PAGE]) =>
  reviewRows(
    s,
    pages.map((page) => ({ page })),
  ).map((r) => [r.known, ...r.ids]);

describe('reviewRows', () => {
  it('follows a chain, also to a page', () => {
    expect(ids(staged(null, 'staged:0', 'staged:1'))).toEqual([
      [false, '0', '1', '2'],
    ]);
    expect(ids(staged(PAGE, 'staged:0', PAGE))).toEqual([
      [true, '0', '1', '2'],
    ]);
  });

  it('gives a way that repeats nothing that is there a row of its own', () => {
    expect(
      ids(staged('staged:gone', 'wiki/way-gone.md', 'wiki/way-gone.md')),
    ).toEqual([
      [false, '0'],
      [false, '1'],
      [false, '2'],
    ]);
  });

  it('ends on ways that name each other', () => {
    expect(ids(staged('staged:1', 'staged:0')).flat()).toContain('0');
  });

  it('counts a task once, however often the way was found in it', () => {
    const [one] = staged(null);
    const twice = {
      ...one,
      ways: [...one.ways, { ...one.ways[0], id: 'x', known: 'staged:0' }],
    };
    expect(reviewRows([twice], [])[0].tasks).toEqual(['Task 0']);
  });
});
