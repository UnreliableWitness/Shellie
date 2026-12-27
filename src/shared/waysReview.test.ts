import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Staged } from './ways';
import { clash, lookOrder, reviewRows } from './waysReview';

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

  it('may keep a way a person pinned or changed in a merge', () => {
    const [A, B] = ['a', 'b'].map((x) => `wiki/way-${x}.md`);
    const { rows } = reviewRows(
      [
        {
          id: 's',
          work: 'reflect-2026-w52',
          title: 'The weekly look at the ways',
          from: 'reflect',
          ways: [
            {
              id: 'm0',
              known: A,
              when: 'it was a',
              steps: [],
              ends: '',
              merge: { keep: A, drop: [B] },
            },
          ],
        },
      ],
      [way(A, { state: 'pinned', setByPerson: true }), way(B)],
    );
    expect(rows[0].lost).toBe(false);
  });
});

describe('clash', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((x) => `wiki/way-${x}.md`);
  const changes = (...pages: string[]) =>
    pages.map((p, i) => ({
      ...staged(p)[0],
      id: `s${i}`,
      ways: [
        {
          id: `${i}`,
          known: p,
          when: `it is ${i}`,
          steps: [{ do: `Do ${i}.`, needs: '', outside: false }],
          ends: '',
        },
      ],
    }));
  const merge = (id: string, keep: string, ...drop: string[]): Staged => ({
    id: `s-${id}`,
    work: 'reflect-2026-w52',
    title: 'The weekly look at the ways',
    from: 'reflect',
    ways: [
      { id, known: keep, when: '', steps: [], ends: '', merge: { keep, drop } },
    ],
  });
  const live = [way(A), way(B), way(C)];

  it('holds two changes of one page apart, not of two', () => {
    const [a, b, c] = reviewRows(changes(A, A, B), live).rows;
    expect(clash(a, b)).toBe(true);
    expect(clash(a, c)).toBe(false);
  });

  it('holds a merge apart from a change or merge of a page it takes away', () => {
    const rows = reviewRows(
      [...changes(B, A), merge('m', A, B), merge('n', C, B)],
      live,
    ).rows;
    const [changeB, changeA, m, n] = rows;
    expect(clash(m, changeB)).toBe(true);
    expect(clash(changeB, m)).toBe(true);
    expect(clash(m, changeA)).toBe(false);
    expect(clash(m, n)).toBe(true);
  });

  it('never holds back a sighting, or a row that can only be left out', () => {
    const [again, change] = reviewRows(
      [...staged(A), ...changes(A)],
      live,
    ).rows;
    expect(again.kind).toBe('again');
    expect(clash(again, change)).toBe(false);
    const [lost, other] = reviewRows(changes(A, A), [
      way(A, { state: 'removed', into: B }),
      way(B),
    ]).rows;
    expect(lost.lost).toBe(true);
    expect(clash(lost, other)).toBe(false);
  });
});

describe('lookOrder', () => {
  it('puts what is new first and what the brain has already last', () => {
    const s = [...staged(PAGE), ...staged(null)];
    s[0].ways[0].id = 'a';
    expect(lookOrder(rowsOf(s)).map((r) => r.kind)).toEqual(['new', 'again']);
  });
});

describe('main and shared', () => {
  const src = path.resolve(__dirname, '..');
  // Tests may borrow the renderer's fixtures; what main runs may not lean on a screen's file.
  it('import nothing from the renderer', () => {
    const files = ['main', 'shared'].flatMap((dir) =>
      readdirSync(path.join(src, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map((f) => path.join(dir, f)),
    );
    const found = files.filter((f) =>
      /from\s+['"][^'"]*\/renderer\//.test(
        readFileSync(path.join(src, f), 'utf8'),
      ),
    );
    expect(found).toEqual([]);
  });
});
