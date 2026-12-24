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
const rowsOf = (s: Staged[]) =>
  reviewRows(s, [{ page: PAGE, state: 'trying', when: 'it is tidy' }]).rows;
const ids = (s: Staged[]) =>
  reviewRows(s, [{ page: PAGE, state: 'trying', when: 'it is tidy' }]).rows.map(
    (r) => [r.kind, ...r.ids],
  );

describe('reviewRows', () => {
  it('follows a chain, also to a page', () => {
    expect(ids(staged(null, 'staged:0', 'staged:1'))).toEqual([
      ['new', '0', '1', '2'],
    ]);
    expect(ids(staged(PAGE, 'staged:0', PAGE))).toEqual([
      ['again', '0', '1', '2'],
    ]);
  });

  it('gives a way that repeats nothing that is there a row of its own', () => {
    expect(
      ids(staged('staged:gone', 'wiki/way-gone.md', 'wiki/way-gone.md')),
    ).toEqual([
      ['new', '0'],
      ['new', '1'],
      ['new', '2'],
    ]);
  });

  it('gives no row to a way a person removed, or one that repeats it', () => {
    const r = reviewRows(staged(PAGE, 'staged:0', null), [
      { page: PAGE, state: 'removed', when: 'it is tidy' },
    ]);
    expect(r.rows.map((x) => x.ids)).toEqual([['2']]);
    expect(r.removed).toEqual(['0', '1']);
  });

  it('gives a proposed change its own words, apart from the way only seen again', () => {
    const s = staged(PAGE, PAGE, 'staged:1', PAGE);
    const steps = [{ do: 'Do it so.', needs: '', outside: false }];
    s[1].ways[0].steps = steps;
    expect(rowsOf(s)).toMatchObject([
      { key: PAGE, ids: ['0', '3'], kind: 'again', when: 'it is tidy' },
      {
        key: '1',
        ids: ['1', '2'],
        kind: 'change',
        page: PAGE,
        when: 'it is 1',
        steps,
        contested: false,
      },
    ]);
  });

  it('gives each change of one page a row, and says so', () => {
    const s = staged(PAGE, PAGE, null);
    for (const i of [0, 1])
      s[i].ways[0].steps = [{ do: `Do ${i}.`, needs: '', outside: false }];
    expect(rowsOf(s).map((r) => [r.key, r.contested])).toEqual([
      ['0', true],
      ['1', true],
      ['2', false],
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
    expect(reviewRows([twice], []).rows[0].tasks).toEqual([
      { work: 'item-0', title: 'Task 0' },
    ]);
  });
});
