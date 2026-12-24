import { describe, expect, it } from 'vitest';
import type { Staged } from '../../../../shared/ways';
import { reviewRows } from './reviewRows';

const staged = (...known: (string | null)[]): Staged[] =>
  known.map((k, i) => ({
    id: `s${i}`,
    work: `item-${i}`,
    title: `Task ${i}`,
    from: 'finish',
    ways: [
      {
        id: `${i}`,
        known: k,
        title: '',
        when: `it is ${i}`,
        steps: [],
        ends: '',
      },
    ],
  }));
const PAGE = 'wiki/way-tidy.md';
const ids = (s: Staged[]) =>
  reviewRows(s, [{ page: PAGE, state: 'trying' }]).rows.map((r) => [
    r.known,
    ...r.ids,
  ]);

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

  it('gives no row to a way a person removed, or one that repeats it', () => {
    const r = reviewRows(staged(PAGE, 'staged:0', null), [
      { page: PAGE, state: 'removed' },
    ]);
    expect(r.rows.map((x) => x.ids)).toEqual([['2']]);
    expect(r.removed).toEqual(['0', '1']);
  });

  it('tells a proposed change from a way only seen again, in the words proposed', () => {
    const s = staged(PAGE, PAGE, 'staged:1');
    s[1].ways[0].steps = [{ do: 'Do it so.', needs: '', outside: false }];
    expect(reviewRows(s, [{ page: PAGE, state: 'trying' }]).rows).toMatchObject(
      [
        {
          ids: ['0', '1', '2'],
          change: true,
          when: 'it is 1',
          do: 'Do it so.',
        },
      ],
    );
    expect(
      reviewRows(staged(PAGE), [{ page: PAGE, state: 'trying' }]).rows[0]
        .change,
    ).toBe(false);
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
    expect(reviewRows([twice], []).rows[0].tasks).toEqual(['Task 0']);
  });
});
