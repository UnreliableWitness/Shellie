import { describe, expect, it } from 'vitest';
import type { Staged } from '../../../../shared/ways';
import { reviewRows, type ReviewRow } from '../../../../shared/waysReview';
import { firstTicks, rowStates, tickRow } from './reviewRows';
import { fromLine, kindOf } from './lookWords';

type Way = Parameters<typeof reviewRows>[1][number];
const way = (page: string, over: Partial<Way> = {}): Way => ({
  page,
  state: 'trying',
  when: 'it is tidy',
  steps: [],
  ends: '',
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

describe('reviewRows', () => {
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
