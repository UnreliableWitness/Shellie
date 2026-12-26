import { describe, expect, it } from 'vitest';
import type { Staged } from '../../../../shared/ways';
import {
  firstTicks,
  reviewRows,
  rowStates,
  tickRow,
  type ReviewRow,
} from './reviewRows';
import { fromLine, kindOf } from './lookWords';

type Way = Parameters<typeof reviewRows>[1][number];
const way = (page: string, over: Partial<Way> = {}): Way => ({
  page,
  state: 'trying',
  when: 'it is tidy',
  into: null,
  setByPerson: false,
  ...over,
});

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
        when: `it is ${i}`,
        steps: [],
        ends: '',
      },
    ],
  }));
const PAGE = 'wiki/way-tidy.md';
const rowsOf = (s: Staged[]) => reviewRows(s, [way(PAGE)]).rows;
const ids = (s: Staged[]) =>
  reviewRows(s, [way(PAGE)]).rows.map((r) => [r.kind, ...r.ids]);

describe('reviewRows', () => {
  it('follows a chain, also to a page', () => {
    expect(ids(staged(null, 'staged:0', 'staged:1'))).toEqual([
      ['new', '0', '1', '2'],
    ]);
    expect(ids(staged(PAGE, 'staged:0', PAGE))).toEqual([
      ['again', '0', '1', '2'],
    ]);
  });

  it("knows what Shellie's own reviewer asked in two work items as one row", () => {
    const all = staged(null, 'staged:0').map((s) => ({
      ...s,
      from: 'review' as const,
      ways: s.ways.map((w) => ({ ...w, byReviewer: true as const })),
    }));
    const { rows } = reviewRows(all, []);
    expect(rows).toHaveLength(1);
    expect(kindOf(rows[0])).toBe("From Shellie's own reviews");
    expect(fromLine(rows[0])).toBe(
      'Shellie\'s reviewer sent the Implementer back for the same thing in 2 work items, "Task 0" and "Task 1".',
    );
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
      way(PAGE, { state: 'removed' }),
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
      },
    ]);
  });

  it('gives each change of one page a row', () => {
    const s = staged(PAGE, PAGE, null);
    for (const i of [0, 1])
      s[i].ways[0].steps = [{ do: `Do ${i}.`, needs: '', outside: false }];
    expect(rowsOf(s).map((r) => [r.key, r.page])).toEqual([
      ['0', PAGE],
      ['1', PAGE],
      ['2', null],
    ]);
  });

  it('ends on ways that name each other', () => {
    expect(ids(staged('staged:1', 'staged:0')).flat()).toContain('0');
  });

  it("tells the agent's own route apart", () => {
    const s = staged(null, null);
    s[1].ways[0].own = true;
    expect(rowsOf(s).map((r) => r.own)).toEqual([null, 'person']);
    s[1].ways[0].ownBy = 'bot';
    expect(rowsOf(s).map((r) => r.own)).toEqual([null, 'bot']);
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

  it('says apart which work it was found in, which review asked for it, and the weekly look', () => {
    const s = staged(null, 'staged:0', 'staged:0', 'staged:0');
    s[1].from = 'review';
    s[2].from = 'reflect';
    s[3].from = 'training';
    expect(rowsOf(s)).toMatchObject([
      {
        tasks: [
          { work: 'item-0', title: 'Task 0' },
          { work: 'item-3', title: 'Task 3' },
        ],
        reviews: [{ work: 'item-1', title: 'Task 1' }],
        weekly: true,
      },
    ]);
  });

  it('counts a sighting of a way that was folded into another for that one', () => {
    const KEPT = 'wiki/way-kept.md';
    const r = reviewRows(staged(PAGE, KEPT), [
      way(PAGE, { state: 'removed', into: KEPT }),
      way(KEPT, { when: 'it is kept' }),
    ]);
    expect(r.removed).toEqual([]);
    expect(r.rows).toMatchObject([
      { key: KEPT, page: KEPT, ids: ['0', '1'], kind: 'again', lost: false },
    ]);
    expect(r.rows[0].when).toBe('it is kept');
  });

  it('keeps a change of a way that was folded into another on the list, with nothing to tick', () => {
    const KEPT = 'wiki/way-kept.md';
    const s = staged(PAGE, 'staged:0');
    s[0].ways[0].steps = [{ do: 'Do it so.', needs: '', outside: false }];
    const { rows, removed } = reviewRows(s, [
      way(PAGE, { state: 'removed', into: KEPT }),
      way(KEPT),
    ]);
    expect(removed).toEqual([]);
    expect(rows).toMatchObject([
      { kind: 'change', ids: ['0', '1'], lost: true },
    ]);
  });
});

describe('a proposal to make one way of several', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((x) => `wiki/way-${x}.md`);
  /** One weekly look that proposes these: the page to keep, then those that go. */
  const merging = (...merges: [string, ...string[]][]): Staged[] => [
    {
      id: 's',
      work: 'reflect-2026-w52',
      title: 'The weekly look at the ways',
      from: 'reflect',
      ways: merges.map(([keep, ...drop], i) => ({
        id: `m${i}`,
        known: keep,
        when: 'it was a',
        steps: [],
        ends: '',
        merge: { keep, drop },
      })),
    },
  ];
  const live = [way(A, { when: 'it is a' }), way(B), way(C)];
  const states = (rows: ReviewRow[], ticks = new Map<string, boolean>()) => [
    ...rowStates(rows, firstTicks(rows), ticks).values(),
  ];

  it('is a row of its own, apart from the same way seen again, and starts unticked', () => {
    const { rows } = reviewRows([...merging([A, B]), ...staged(A)], live);
    expect(rows).toMatchObject([
      {
        key: 'm0',
        ids: ['m0'],
        kind: 'merge',
        page: A,
        when: 'it is a',
        drop: [B],
        lost: false,
      },
      { key: A, ids: ['0'], kind: 'again' },
    ]);
    expect(states(rows)).toEqual(['open', 'open']);
  });

  it.each([
    ['the way that stays was removed', [way(A, { state: 'removed' }), way(B)]],
    ['the way that stays is gone', [way(B)]],
    ['another is gone', [way(A)]],
    ['another was removed', [way(A), way(B, { state: 'removed' })]],
    [
      'another was folded into a third',
      [way(A), way(B, { state: 'removed', into: C }), way(C)],
    ],
    ['another was pinned', [way(A), way(B, { state: 'pinned' })]],
    ['a person changed another', [way(A), way(B, { setByPerson: true })]],
  ])('is no longer possible when %s, though it was ticked', (_, ways) => {
    const { rows, removed } = reviewRows(merging([A, B]), ways);
    expect(removed).toEqual([]);
    expect(rows).toMatchObject([{ kind: 'merge', lost: true }]);
    expect(states(rows, new Map([['m0', true]]))).toEqual(['open']);
    expect(states(rows, new Map([['m0', false]]))).toEqual(['unticked']);
  });

  it('is still possible when another computer made it already', () => {
    const { rows } = reviewRows(merging([A, B, C]), [
      way(A),
      way(B, { state: 'removed', into: A, setByPerson: true }),
      way(C),
    ]);
    expect(rows).toMatchObject([{ kind: 'merge', page: A, lost: false }]);
    expect(states(rows, new Map([['m0', true]]))).toEqual(['ticked']);
  });

  it('may keep a way a person pinned or changed', () => {
    const { rows } = reviewRows(merging([A, B]), [
      way(A, { state: 'pinned', setByPerson: true }),
      way(B),
    ]);
    expect(rows[0].lost).toBe(false);
  });

  it('is not ticked beside a change of a way it takes away, in either order', () => {
    const change = staged(B);
    change[0].ways[0].steps = [{ do: 'Do it.', needs: '', outside: false }];
    for (const list of [
      [...change, ...merging([A, B])],
      [...merging([A, B]), ...change],
    ]) {
      const { rows } = reviewRows(list, live);
      let ticks = tickRow(rows, new Map(), rows[0], true);
      const now = () => [...rowStates(rows, firstTicks(rows), ticks).values()];
      expect(now()).toEqual(['ticked', 'held']);
      ticks = tickRow(rows, ticks, rows[0], false);
      expect(now()).toEqual(['unticked', 'waited']);
    }
    // Beside a change of the way it keeps, or a sighting of one that goes, it can be.
    const keeps = staged(A);
    keeps[0].ways[0].steps = change[0].ways[0].steps;
    const { rows } = reviewRows(
      [...keeps, ...merging([A, B]), ...staged(B)],
      live,
    );
    const both = new Map(rows.map((r) => [r.key, true]));
    expect(states(rows, both)).toEqual(['ticked', 'ticked', 'ticked']);
  });

  it('is not ticked beside another that takes one of its ways away', () => {
    const { rows } = reviewRows(merging([A, B], [C, A], [A, C]), live);
    const ticks = tickRow(rows, new Map(), rows[0], true);
    expect([...rowStates(rows, firstTicks(rows), ticks).values()]).toEqual([
      'ticked',
      'held',
      'open',
    ]);
  });
});
