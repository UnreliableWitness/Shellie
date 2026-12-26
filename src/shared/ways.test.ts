import { describe, expect, it } from 'vitest';
import {
  givenInFull,
  joinGiven,
  onePerWork,
  prepareUses,
  SightingSchema,
  StagedSchema,
  WAY_LIMITS,
  WayStepSchema,
  isWayPage,
  isWayPath,
  isWaysFile,
  isWaysRecord,
  isWayUseFile,
  sameSteps,
  sightingFile,
  stepsOf,
  stepsText,
  useFile,
  WayUseSchema,
  WAY_FIGURES,
  wayFigures,
  wayRecord,
  wayState,
  waySlug,
  wayTitle,
  waysWeek,
  whenOf,
  branchWork,
  workKey,
  type Sighting,
  type WayEnd,
  type WayRow,
  type WayStep,
  type WayUse,
  readsAsSteps,
} from './ways';

const PAGE = 'wiki/way-ask.md';
const day = (n: number) =>
  `2026-12-${String(n).padStart(2, '0')}T09:00:00.000Z`;
/** One use of PAGE per end, each in its own work, a day apart from 1 December. */
const ended = (...ends: (WayEnd | null)[]): WayUse[] =>
  ends.map((end, i) => ({
    format: 1,
    work: `item-${i}`,
    title: `Bug ${i}`,
    at: day(i + 1),
    install: 'aaaaaaaa',
    by: 'person',
    ways: [{ page: PAGE, steps: [], of: 0 }],
    end,
    endAt: end && day(i + 1),
  }));

/** The state of the way on `page`, with its figures as of `now`. */
const stateOf = (
  set: Parameters<typeof wayState>[0],
  uses: readonly WayUse[],
  page: string,
  changed: string | null,
  merged: readonly string[] = [],
  now = new Date(day(24)),
) => {
  const figures = wayFigures(page, merged, prepareUses(uses, now), changed);
  return wayState(set, onePerWork(uses), page, changed, merged, figures);
};

/** The record of the way on `page`, from uses as the computers kept them. */
const recordOf = (
  page: string,
  stepCount: number,
  uses: readonly WayUse[],
  ...more: [changed: string | null, merged?: readonly string[]]
) => wayRecord(page, stepCount, onePerWork(uses), ...more);

describe('wayState', () => {
  const state = (
    uses: WayUse[],
    set: Parameters<typeof wayState>[0] = null,
    changed: string | null = null,
  ) => stateOf(set, uses, PAGE, changed);

  it('is what a person set, else worth trying', () => {
    expect(state([])).toBe('trying');
    expect(state([], 'pinned')).toBe('pinned');
    expect(state([], 'removed')).toBe('removed');
    const bad = ended('bad', 'bad', 'bad');
    expect(state(bad, 'pinned')).toBe('pinned');
    expect(state(bad, 'removed')).toBe('removed');
  });

  it('is proven after three good ends, not before', () => {
    expect(state(ended('good', 'good', 'mixed', null))).toBe('trying');
    expect(state(ended('good', 'good', 'good'))).toBe('proven');
    expect(state(ended('good', 'good', 'good', 'bad', 'bad'))).toBe('proven');
  });

  it('is doubtful when the last three ends are bad, whatever came before', () => {
    expect(state(ended('bad', 'bad'))).toBe('trying');
    expect(state(ended('bad', 'bad', 'bad', null))).toBe('doubtful');
    expect(state(ended('good', 'good', 'good', 'bad', 'bad', 'bad'))).toBe(
      'doubtful',
    );
    expect(state(ended('bad', 'bad', 'bad', 'mixed'))).toBe('trying');
  });

  it('goes by when the work ended, not when it was done', () => {
    const uses = ended('bad', 'bad', 'bad', 'good');
    uses[0].endAt = day(20);
    // The good one ended first, so the last three are bad.
    uses[1].endAt = day(21);
    uses[2].endAt = day(22);
    expect(state(uses)).toBe('doubtful');
    // Without the time of the end, the time of the work.
    for (const u of uses) u.endAt = null;
    expect(state(uses)).toBe('trying');
  });

  it('doubts only by work done after the way last changed; good ends keep counting', () => {
    const bad = ended('bad', 'bad', 'bad');
    expect(state(bad, null, day(4))).toBe('trying');
    expect(state(bad, null, day(2))).toBe('trying');
    expect(state(bad, null, '2026-11-30')).toBe('doubtful');
    const both = ended('good', 'good', 'good', 'bad', 'bad', 'bad');
    expect(state(both, null, day(7))).toBe('proven');
  });

  it('is proven with the good ends of a way merged into it, never doubtful by its bad ones', () => {
    const other = 'wiki/way-other.md';
    const of = (page: string, first: number, ...ends: WayEnd[]) =>
      ended(...ends).map((u, i) => ({
        ...u,
        work: `item-${first + i}`,
        at: day(first + i),
        endAt: day(first + i),
        ways: [{ page, steps: [], of: 0 }],
      }));
    const merged = (uses: WayUse[]) => stateOf(null, uses, PAGE, null, [other]);
    const bad = of(other, 10, 'bad', 'bad', 'bad');
    expect(merged(bad)).toBe('trying');
    expect(merged([...of(PAGE, 1, 'good', 'good', 'good'), ...bad])).toBe(
      'proven',
    );
    expect(merged([...of(PAGE, 1, 'bad', 'bad'), ...bad])).toBe('trying');
    expect(
      merged([...of(PAGE, 1, 'good'), ...of(other, 10, 'good', 'good')]),
    ).toBe('proven');
    // Its own bad ends in a row count as before, whatever the other did since.
    const own = of(PAGE, 1, 'bad', 'bad', 'bad');
    expect(merged([...own, ...of(other, 10, 'good', 'good', 'good')])).toBe(
      'doubtful',
    );
  });

  it("counts no other way's uses, and one work once", () => {
    const uses = ended('bad', 'bad', 'bad');
    expect(stateOf(null, uses, 'wiki/way-other.md', null)).toBe('trying');
    expect(state(uses.map((u) => ({ ...u, work: 'item-1' })))).toBe('trying');
  });
});

describe('wayRecord', () => {
  it('counts uses by how they ended', () => {
    expect(
      recordOf(PAGE, 0, ended('good', 'good', 'mixed', 'bad', null), null),
    ).toEqual({ used: 5, good: 2, mixed: 1, bad: 1, open: 1, steps: [] });
    expect(recordOf('wiki/way-other.md', 1, ended('good'), null)).toEqual({
      used: 0,
      good: 0,
      mixed: 0,
      bad: 0,
      open: 0,
      steps: [{ followed: 0, of: 0 }],
    });
  });

  it('counts work two computers did once: the one that ended, else the newest', () => {
    const [done, open] = ended('good', null);
    const twice = [open, { ...done, work: open.work }];
    for (const uses of [twice, [...twice].reverse()])
      expect(recordOf(PAGE, 0, uses, null)).toMatchObject({
        used: 1,
        good: 1,
        open: 0,
      });
    const older = { ...open, at: day(1), ways: [] };
    for (const uses of [
      [older, open],
      [open, older],
    ])
      expect(recordOf(PAGE, 0, uses, null).used).toBe(1);
  });

  it('counts the uses of a way merged into it, each work once, but not by step', () => {
    const other = 'wiki/way-other.md';
    const uses = ended('good', 'bad', 'good', 'good').map((u, i) => ({
      ...u,
      ways: [
        [{ page: PAGE, steps: [1], of: 1 }],
        [{ page: other, steps: [1], of: 1 }],
        [
          { page: other, steps: [1], of: 1 },
          { page: PAGE, steps: [], of: 1 },
        ],
        [{ page: other, steps: [1], of: 1 }],
      ][i],
    }));
    expect(recordOf(PAGE, 1, uses, null, [other])).toMatchObject({
      used: 4,
      good: 3,
      bad: 1,
      steps: [{ followed: 1, of: 2 }],
    });
    expect(stateOf(null, uses, PAGE, null)).toBe('trying');
    expect(stateOf(null, uses, PAGE, null, [other])).toBe('proven');
  });

  it('counts steps only of uses of a way with as many steps', () => {
    const uses = ended('good', 'bad', null, null).map((u, i) => ({
      ...u,
      ways: [
        [{ page: PAGE, steps: [1, 2], of: 2 }],
        [{ page: PAGE, steps: [2, 2], of: 2 }],
        [{ page: PAGE, steps: [1, 2, 3], of: 3 }],
        [{ page: PAGE, steps: [], of: 0 }],
      ][i],
    }));
    expect(recordOf(PAGE, 2, uses, null)).toMatchObject({
      used: 4,
      steps: [
        { followed: 1, of: 2 },
        { followed: 2, of: 2 },
      ],
    });
  });

  it('counts steps only of work done after the way last changed', () => {
    const uses = ended('good', 'bad', null).map((u) => ({
      ...u,
      ways: [{ page: PAGE, steps: [1], of: 1 }],
    }));
    const of = (changed: string | null) => recordOf(PAGE, 1, uses, changed);
    const all = { used: 3, good: 1, bad: 1, open: 1 };
    expect(of(null)).toMatchObject({ ...all, steps: [{ followed: 3, of: 3 }] });
    expect(of(day(2))).toMatchObject({
      ...all,
      steps: [{ followed: 1, of: 1 }],
    });
    expect(of(day(3))).toMatchObject({
      ...all,
      steps: [{ followed: 0, of: 0 }],
    });
  });
});

describe('onePerWork', () => {
  const OTHER = 'wiki/way-other.md';
  const [open, done] = ended(null, 'good').map((u) => ({
    ...u,
    work: 'item-1',
  }));
  const there = { ...open, install: 'bbbbbbbb', at: day(9) };
  /** The one use of these, which must not depend on their order. */
  const one = (...uses: WayUse[]): WayUse => {
    const joined = onePerWork(uses);
    expect(joined).toHaveLength(1);
    expect(onePerWork([...uses].reverse())).toEqual(joined);
    expect(onePerWork(joined)).toEqual(joined);
    return joined[0];
  };

  it('leaves work of one computer as it is', () => {
    const uses = ended('good', null);
    expect(onePerWork(uses)).toEqual(uses);
  });

  it('keeps the ways another computer followed, whichever side ended', () => {
    const given = { ways: [], given: [OTHER], looked: false };
    const joined = one({ ...done, ...given }, there);
    expect(joined).toMatchObject({
      install: 'aaaaaaaa',
      end: 'good',
      endAt: done.endAt,
      ways: there.ways,
      // The other followed steps, so somebody looked back.
      looked: true,
    });
    expect(recordOf(PAGE, 0, [{ ...done, ...given }, there], null)).toEqual(
      recordOf(PAGE, 0, [done], null),
    );
  });

  it('joins the steps and the ways given', () => {
    const joined = one(
      {
        ...done,
        ways: [{ page: PAGE, steps: [3, 1], of: 3 }],
        given: [PAGE],
        looked: true,
      },
      {
        ...there,
        ways: [
          { page: PAGE, steps: [2], of: 3 },
          { page: OTHER, steps: [], of: 0 },
        ],
        given: [OTHER, PAGE],
      },
    );
    expect(joined.ways).toHaveLength(2);
    expect(joined.ways).toContainEqual({ page: PAGE, steps: [1, 2, 3], of: 3 });
    expect(joined.ways).toContainEqual({ page: OTHER, steps: [], of: 0 });
    expect([...(joined.given ?? [])].sort()).toEqual([PAGE, OTHER].sort());
  });

  it('takes the number of steps of the side that wins', () => {
    const of = (n: number) => [{ page: PAGE, steps: [1], of: n }];
    expect(
      one({ ...done, ways: of(2) }, { ...there, ways: of(3) }).ways,
    ).toEqual(of(2));
  });

  it('was given only what a computer that was looked back at was given', () => {
    const unseen = { ...done, ways: [], given: [OTHER], looked: false };
    const seen = { ...there, ways: [], given: [PAGE], looked: true };
    const joined = one(unseen, seen);
    expect(joined).toMatchObject({ given: [PAGE], looked: true });
    const given = (page: string) =>
      wayFigures(page, [], prepareUses([unseen, seen], new Date(day(24))), null)
        .given;
    expect([given(PAGE), given(OTHER)]).toEqual([1, 0]);
    // One without the field followed a step, so it was looked at too.
    expect(one(unseen, there)).not.toHaveProperty('given');
  });

  it('was not looked back at only when no side was', () => {
    const not = { ways: [], given: [PAGE], looked: false };
    const joined = one(
      { ...done, ...not },
      { ...there, ...not, given: [OTHER] },
    );
    expect(joined.looked).toBe(false);
    expect([...(joined.given ?? [])].sort()).toEqual([PAGE, OTHER].sort());
    expect(one(done, there)).not.toHaveProperty('looked');
  });

  it('adds what each computer spent and takes the longest time and most rounds', () => {
    expect(
      one(
        {
          ...done,
          by: 'bot',
          size: null,
          cost: { tokens: 100, eur: 2 },
          days: 1.5,
          rounds: 0,
        },
        {
          ...there,
          end: 'mixed',
          endAt: day(1),
          at: day(1),
          size: 'm',
          cost: { tokens: 50, eur: 1 },
          days: 3,
          rounds: 2,
        },
        { ...there, install: 'cccccccc', at: day(8), cost: null, days: null },
      ),
    ).toMatchObject({
      by: 'bot',
      end: 'good',
      size: 'm',
      cost: { tokens: 150, eur: 3 },
      days: 3,
      rounds: 2,
    });
  });

  it('keeps unknown as unknown', () => {
    const unknown = { size: null, cost: null, days: null, rounds: null };
    expect(one({ ...done, ...unknown }, there)).toMatchObject(unknown);
    const bare = one(done, there);
    for (const key of ['given', 'size', 'cost', 'days', 'rounds'])
      expect(bare).not.toHaveProperty(key);
  });
});

describe('what cost and speed say of a way', () => {
  const NOW = new Date(day(24));
  const OTHER = 'wiki/way-other.md';
  let works = 0;
  /** One ended use per cost in euro, each its own work, that followed `page`; null: nothing known. */
  const cost = (
    page: string | null,
    euros: (number | null)[],
    over: Partial<WayUse> = {},
  ): WayUse[] =>
    euros.map((eur) => ({
      ...ended('good')[0],
      work: `item-${++works}`,
      ways: page ? [{ page, steps: [], of: 0 }] : [],
      cost: eur === null ? null : { tokens: 1000, eur },
      ...over,
    }));
  const days = (page: string | null, values: number[]): WayUse[] =>
    cost(page, values).map((u, i) => ({ ...u, cost: null, days: values[i] }));
  const five = (n: number) => Array<number>(5).fill(n);
  const figures = (
    uses: WayUse[],
    changed: string | null = null,
    merged: string[] = [],
  ) => wayFigures(PAGE, merged, prepareUses(uses, NOW), changed);
  const state = (
    uses: WayUse[],
    set: Parameters<typeof wayState>[0] = null,
    changed: string | null = null,
  ) => stateOf(set, uses, PAGE, changed, [], NOW);

  it('knows nothing without uses', () => {
    expect(figures([])).toEqual({
      cost: null,
      time: null,
      dear: false,
      slow: false,
      rounds: null,
      given: 0,
      followed: 0,
      otherWay: { n: 0, good: 0 },
    });
  });

  it('is costly when its accepted work is clearly dearer or slower than the rest', () => {
    const dear = [...cost(PAGE, five(4)), ...cost(OTHER, five(2))];
    expect(figures(dear)).toMatchObject({
      cost: 2,
      time: null,
      dear: true,
      slow: false,
    });
    expect(state(dear)).toBe('costly');
    const slow = [...days(PAGE, five(5)), ...days(null, five(3))];
    expect(figures(slow)).toMatchObject({
      cost: null,
      time: 1.67,
      dear: false,
      slow: true,
    });
    expect(state(slow)).toBe('costly');
    // For the other way it is the other way round.
    expect(stateOf(null, dear, OTHER, null, [], NOW)).toBe('proven');
  });

  it('is not set beside work nobody looked back at, which is mostly short', () => {
    const uses = [
      ...cost(PAGE, Array(6).fill(10)).map((u) => ({ ...u, days: 3 })),
      ...cost(null, Array(4).fill(10)).map((u) => ({ ...u, days: 3 })),
      ...cost(null, Array(6).fill(2), { looked: false, days: 0.5 }),
    ];
    expect(figures(uses)).toMatchObject({ cost: null, time: null });
    expect(state(uses)).toBe('proven');
    // One more that was looked at makes enough of them.
    const more = [...uses, ...cost(null, [10], { looked: true, days: 3 })];
    expect(figures(more)).toMatchObject({ cost: 1, time: 1 });
    expect(state(more)).toBe('proven');
  });

  it('is not costly at exactly one and a half times', () => {
    const uses = [...cost(PAGE, five(0.3)), ...cost(null, five(0.2))];
    expect(figures(uses).cost).toBe(1.5);
    expect(state(uses)).toBe('proven');
  });

  it('is not made costly by one expensive task', () => {
    const uses = [...cost(PAGE, [2, 2, 20, 2, 2]), ...cost(null, five(2))];
    expect(figures(uses).cost).toBe(1);
    expect(state(uses)).toBe('proven');
  });

  it('is dear only when three quarters of its uses cost more than like work', () => {
    const beside = (own: number[]) => [
      ...cost(PAGE, own),
      ...cost(null, five(1)),
    ];
    for (const [own, dear] of [
      [[0.5, 0.6, 2, 2, 2], false],
      [[1, 1, 2, 2, 2], false],
      [[1.1, 1.2, 2, 2, 2], true],
      // Exactly three quarters.
      [[0.5, 0.5, 2, 2, 2, 2, 2, 2], true],
    ] as const) {
      const uses = beside([...own]);
      expect(figures(uses)).toMatchObject({ cost: 2, dear, slow: false });
      expect(state(uses)).toBe(dear ? 'costly' : 'proven');
    }
    expect(figures(beside([1.1, 1.2, 1.3, 1.3, 1.3])).dear).toBe(false);
  });

  it('judges cost by its own uses and time by its own', () => {
    // Mostly dear, and slow in the middle only.
    const own = cost(PAGE, five(2)).map((u, i) => ({
      ...u,
      days: [1, 1, 4, 4, 4][i],
    }));
    const rest = cost(null, five(1)).map((u) => ({ ...u, days: 2 }));
    expect(figures([...own, ...rest])).toMatchObject({
      cost: 2,
      time: 2,
      dear: true,
      slow: false,
    });
  });

  it('goes by the figures it is given', () => {
    const dear = [...cost(PAGE, five(4)), ...cost(null, five(2))];
    const known = { ...figures(dear), dear: false };
    expect(wayState(null, dear, PAGE, null, [], known)).toBe('proven');
  });

  it('does not know the cost of work one computer has no price for', () => {
    const own = cost(PAGE, five(1));
    const unpriced = own.map((u) => ({
      ...u,
      install: 'bbbbbbbb',
      cost: { tokens: 50, eur: null },
    }));
    expect(onePerWork([own[0], unpriced[0]])[0].cost).toEqual({
      tokens: 1050,
      eur: null,
    });
    // What used nothing has no price to know.
    const none = { ...unpriced[0], cost: { tokens: 0, eur: null } };
    expect(onePerWork([own[0], none])[0].cost).toEqual({
      tokens: 1000,
      eur: 1,
    });
    const rest = cost(null, five(1));
    expect(figures([...own, ...rest]).cost).toBe(1);
    expect(figures([...own, ...unpriced, ...rest]).cost).toBeNull();
  });

  it('says nothing from fewer than five uses, or against fewer than five', () => {
    const four = five(9).slice(1);
    for (const uses of [
      [...cost(PAGE, four), ...cost(null, five(1))],
      [...cost(PAGE, five(9)), ...cost(null, four)],
      // One whose cost is not known is not one of the five.
      [...cost(PAGE, [...four, null]), ...cost(null, five(1))],
      [...cost(PAGE, five(9)), ...cost(null, [1, 1, 1, 1, null])],
      // Tokens without a price are not free.
      [
        ...cost(PAGE, five(9)),
        ...cost(null, four),
        ...cost(null, [1], { cost: { tokens: 1000, eur: null } }),
      ],
      // Nor is work that has not ended.
      [
        ...cost(PAGE, five(9)),
        ...cost(null, four),
        ...cost(null, [1], { end: null, endAt: null }),
      ],
    ]) {
      expect(figures(uses).cost).toBeNull();
      expect(state(uses)).toBe('proven');
    }
  });

  it('knows work that cost nothing, and skips a group whose other work did', () => {
    const free = cost(null, five(0));
    expect(figures([...cost(PAGE, five(9)), ...free]).cost).toBeNull();
    const own = [...cost(PAGE, five(0)), ...cost(null, five(1))];
    expect(figures(own)).toMatchObject({ cost: 0, dear: false });
  });

  it('compares work of one size only, and that of bots with that of bots', () => {
    const own = cost(PAGE, five(6), { size: 'l', by: 'bot' });
    const rest = [
      ...cost(null, five(1), { size: 's', by: 'bot' }),
      ...cost(null, five(1), { size: 'l', by: 'person' }),
      ...cost(null, five(1), { by: 'bot' }),
    ];
    expect(figures([...own, ...rest]).cost).toBeNull();
    const like = cost(null, five(5), { size: 'l', by: 'bot' });
    expect(figures([...own, ...rest, ...like]).cost).toBe(1.2);
  });

  it('is not made costly by one expensive task of another size', () => {
    const uses = [
      ...cost(PAGE, [1, 1, 1, 1], { size: 's' }),
      ...cost(PAGE, [10], { size: 'm' }),
      ...cost(null, five(1), { size: 's' }),
      ...cost(null, five(1), { size: 'm' }),
    ];
    expect(figures(uses).cost).toBe(1);
    expect(state(uses)).toBe('proven');
  });

  it('is costly when most of its uses are, whatever their size', () => {
    const uses = [
      ...cost(PAGE, [1.1, 1.2, 2], { size: 's' }),
      ...cost(PAGE, [8, 8], { size: 'm' }),
      ...cost(null, five(1), { size: 's' }),
      ...cost(null, five(4), { size: 'm' }),
    ];
    expect(figures(uses).cost).toBe(2);
    expect(state(uses)).toBe('costly');
  });

  it('counts no use without enough like work toward the five', () => {
    const uses = [
      ...cost(PAGE, [9, 9, 9, 9], { size: 's' }),
      ...cost(PAGE, [9, 9, 9], { size: 'm' }),
      ...cost(null, five(1), { size: 's' }),
      ...cost(null, [1, 1, 1, 1], { size: 'm' }),
    ];
    expect(figures(uses).cost).toBeNull();
    expect(state(uses)).toBe('proven');
  });

  it('takes the middle of its uses over all sizes', () => {
    const uses = (['s', 'm', 'l'] as const).flatMap((size, i) => [
      ...cost(PAGE, five([1, 2, 9][i]), { size }),
      ...cost(null, five(1), { size }),
    ]);
    expect(figures(uses).cost).toBe(2);
  });

  it('compares work without a size with other work without one', () => {
    const uses = [
      ...cost(PAGE, five(4), { size: null }),
      // A use from before sizes were kept has none either.
      ...cost(null, five(2)),
    ];
    expect(figures(uses).cost).toBe(2);
    expect(state(uses)).toBe('costly');
  });

  it('compares with work that was given the way and did not follow it, not with a merged one', () => {
    const own = cost(PAGE, five(4));
    const ignored = cost(null, five(2), { given: [PAGE] });
    expect(figures([...own, ...ignored]).cost).toBe(2);
    const merged = cost(OTHER, five(2));
    expect(figures([...own, ...merged]).cost).toBe(2);
    expect(figures([...own, ...merged], null, [OTHER]).cost).toBeNull();
    // Those are its own uses then.
    expect(
      figures([...own, ...merged, ...cost(null, five(1))], null, [OTHER]).cost,
    ).toBe(3);
  });

  it('looks 180 days back', () => {
    const ago = (n: number) => ({
      at: '2026-01-01T09:00:00.000Z',
      endAt: new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString(),
    });
    const own = cost(PAGE, five(4), ago(180));
    const rest = cost(null, five(2), ago(180));
    expect(figures([...own, ...rest]).cost).toBe(2);
    expect(
      figures([...cost(PAGE, five(4), ago(181)), ...rest]).cost,
    ).toBeNull();
    expect(figures([...own, ...cost(null, five(2), ago(181))]).cost).toBeNull();
  });

  it('starts its figures again when the way changes', () => {
    const uses = [
      ...cost(PAGE, five(4), { rounds: 3 }),
      ...cost(null, five(2)),
    ];
    expect(state(uses)).toBe('costly');
    expect(figures(uses, day(2))).toMatchObject({
      cost: null,
      rounds: null,
      given: 0,
      followed: 0,
    });
    expect(state(uses, null, day(2))).toBe('proven');
    // What the others cost before is still what such work costs.
    const after = cost(PAGE, five(2), { at: day(5), endAt: day(6) });
    expect(figures([...uses, ...after], day(2)).cost).toBe(1);
  });

  it('comes after what a person set and after doubt, and needs good ends', () => {
    const rest = cost(null, five(1));
    const dear = [...cost(PAGE, five(9)), ...rest];
    expect(state(dear, 'pinned')).toBe('pinned');
    expect(state(dear, 'removed')).toBe('removed');
    const bad = { end: 'bad', endAt: day(5) } as const;
    expect(state([...dear, ...cost(PAGE, [9, 9, 9], bad)])).toBe('doubtful');
    const mixed = cost(PAGE, five(9), { end: 'mixed' });
    expect(figures([...mixed, ...rest]).cost).toBe(9);
    expect(state([...mixed, ...rest])).toBe('trying');
  });

  it('adds what two computers spent on one work, which counts once', () => {
    const own = cost(PAGE, five(1));
    const again = own.map((u) => ({
      ...u,
      install: 'bbbbbbbb',
      ways: [],
      given: [PAGE],
      cost: { tokens: 1, eur: 3 },
    }));
    const rest = cost(null, five(2));
    expect(figures([...own, ...again, ...rest])).toMatchObject({
      cost: 2,
      given: 5,
      followed: 5,
    });
    // Two computers on four works are not five uses.
    expect(
      figures([...own.slice(1), ...again.slice(1), ...rest]).cost,
    ).toBeNull();
  });

  it('gives the middle of the rounds that are known', () => {
    const rounds = [0, null, 4, 1, undefined].map((n) => ({
      ...cost(PAGE, [1])[0],
      rounds: n,
    }));
    expect(figures(rounds).rounds).toBe(1);
    expect(figures(rounds.slice(0, 3)).rounds).toBe(2);
  });

  it('counts the looked-at work that was given it in full and went another way, and how much of that ended good', () => {
    const given = { given: [PAGE], looked: true };
    const uses = [
      ...cost(null, [1, 1], given),
      ...cost(null, [1], { ...given, end: 'mixed' }),
      ...cost(null, [1], { ...given, end: 'bad' }),
    ];
    expect(figures(uses)).toMatchObject({
      given: 4,
      followed: 0,
      otherWay: { n: 4, good: 2 },
    });
    // It is a hint: no state comes of it.
    expect(state(uses)).toBe('trying');
    // Also when the way was followed elsewhere, given or only named.
    expect(
      figures([
        ...uses,
        ...cost(PAGE, [1], given),
        ...cost(PAGE, [1], { looked: true }),
      ]),
    ).toMatchObject({ given: 6, followed: 2, otherWay: { n: 4, good: 2 } });
    // Work since the way last changed.
    expect(figures(uses, day(2)).otherWay).toEqual({ n: 0, good: 0 });
    const after = cost(null, [1], { ...given, at: day(5), endAt: day(6) });
    expect(figures([...uses, ...after], day(2)).otherWay).toEqual({
      n: 1,
      good: 1,
    });
    // One the released version wrote followed a step, so it was looked at.
    expect(figures(cost(PAGE, [1]))).toMatchObject({ given: 1, followed: 1 });
  });

  it('counts work that was given or followed a way folded into it', () => {
    const given = { given: [OTHER], looked: true };
    const not = cost(null, five(1), given);
    expect(figures(not)).toMatchObject({
      given: 0,
      otherWay: { n: 0, good: 0 },
    });
    expect(figures(not, null, [OTHER])).toMatchObject({
      given: 5,
      followed: 0,
      otherWay: { n: 5, good: 5 },
    });
    const did = cost(OTHER, [1], given);
    expect(figures([...not, ...did], null, [OTHER])).toMatchObject({
      given: 6,
      followed: 1,
      otherWay: { n: 5, good: 5 },
    });
  });

  it('says nothing of another way by work nobody looked back at, or that goes on', () => {
    const looked = cost(null, five(1).slice(1), {
      given: [PAGE],
      looked: true,
    });
    const unseen = cost(null, five(1), { given: [PAGE], looked: false });
    const open = cost(null, five(1), {
      given: [PAGE],
      looked: true,
      end: null,
      endAt: null,
    });
    expect(figures([...looked, ...unseen, ...open])).toMatchObject({
      given: 4,
      followed: 0,
      otherWay: { n: 4, good: 4 },
    });
  });
});

describe('the steps of a way', () => {
  const step = (what: string, over: Partial<WayStep> = {}): WayStep => ({
    do: what,
    needs: '',
    outside: false,
    ...over,
  });
  const read = (...steps: WayStep[]) => stepsOf(stepsText(steps));

  it('are written one per line, with what each needs below it', () => {
    expect(
      stepsText([
        step('Get the real answer', { needs: '`npm run ask`', outside: true }),
        step('Write the code'),
      ]),
    ).toBe(
      '1. Get the real answer *(reaches another system)*\n   Needs: `npm run ask`\n2. Write the code',
    );
    expect(stepsText([])).toBe('');
  });

  it('are read back as they were written', () => {
    const steps = [
      step('Get the real answer', { needs: '`npm run ask`', outside: true }),
      step('Write the code'),
      step('Try it', { needs: 'The test shop, see Needs: above' }),
      step('Put it live', { outside: true }),
      step('Needs: a name'),
    ];
    expect(WayStepSchema.array().parse(read(...steps))).toEqual(steps);
    expect(stepsOf(stepsText(steps).replaceAll('\n', '\r\n\r\n'))).toEqual(
      steps,
    );
  });

  it('stay one step each, whatever their text holds', () => {
    expect(
      read(
        step('3. Ask\n4. Then\n\n   Needs: x', { needs: 'a\n2. b' }),
        step('Next'),
      ),
    ).toEqual([
      step('3. Ask 4. Then Needs: x', { needs: 'a 2. b' }),
      step('Next'),
    ]);
  });

  it('say that they reach another system once, also when the words said it', () => {
    expect(read(step('Send it *(reaches another system)*'))).toEqual([
      step('Send it', { outside: true }),
    ]);
  });

  it('are at most 8, short, without empty ones and what a reader does not see', () => {
    const many = Array.from({ length: 10 }, (_, i) => step(`Step ${i}`));
    expect(read(...many)).toEqual(many.slice(0, 8));
    const [long] = read(step('d'.repeat(900), { needs: 'n'.repeat(900) }));
    expect(long.do).toHaveLength(WAY_LIMITS.step);
    expect(long.needs).toHaveLength(WAY_LIMITS.needs);
    expect(read(step(' \u200B\n'), step('Do\u202E it.\u0007'))).toEqual([
      step('Do it.'),
    ]);
  });

  it('are still read when a person wrapped or indented them otherwise', () => {
    expect(
      stepsOf(
        '1. Ask the API\n   once, with a\n\tkey\n   Needs: `npm run ask`\n   and a key\n2) Write it\nNeeds: the answer\n3. Send it\n   on *(reaches another\n   system)*\n  Needs:\n  a name',
      ),
    ).toEqual([
      step('Ask the API once, with a key', {
        needs: '`npm run ask` and a key',
      }),
      step('Write it', { needs: 'the answer' }),
      step('Send it on', { needs: 'a name', outside: true }),
    ]);
  });

  it('know the outside mark as a person may write it, and write one form', () => {
    for (const mark of [
      '*(reaches another system)*',
      '_(reaches another system)_',
      '*(Reaches another SYSTEM)*',
      '_(reaches another system)_.',
    ]) {
      const read = stepsOf(`1. Send it ${mark}`);
      expect(read, mark).toEqual([step('Send it', { outside: true })]);
      expect(stepsText(read)).toBe('1. Send it *(reaches another system)*');
    }
    // Without its emphasis it is no mark to take off, but the step is not taken to stay inside.
    expect(stepsOf('1. It (reaches another system)')).toEqual([
      step('It (reaches another system)', { outside: true }),
    ]);
  });

  it('leave the mark out of their words wherever a person put it', () => {
    const read = stepsOf(
      '1. Send *(reaches another system)* the *(reaches another system)* form. *(reaches another system)*.\n   Needs: a key _(reaches another system)_ of ours',
    );
    expect(read).toEqual([
      step('Send the form.', { needs: 'a key of ours', outside: true }),
    ]);
    expect(stepsOf(stepsText(read))).toEqual(read);
  });

  it('are one step when the text is no list of steps', () => {
    for (const text of [
      '- Ask\n- Write',
      '1. Ask\n- Write',
      '# Ask\n1. Write',
      '1. Ask\n   Needs: a\n   Needs: b',
    ])
      expect(stepsOf(text), text).toEqual([step(text.replace(/\s+/g, ' '))]);
    expect(stepsOf('free words\nmore')).toEqual([step('free words more')]);
    expect(stepsOf('1. Ask\nand wait')).toEqual([step('1. Ask and wait')]);
    expect(stepsOf('   Needs: x\n1. Ask')).toEqual([step('Needs: x 1. Ask')]);
    expect(stepsOf('w'.repeat(900))[0].do).toHaveLength(WAY_LIMITS.step);
    expect(stepsOf(' \n')).toEqual([]);
  });

  it('are the same whatever their case, spacing and end marks', () => {
    const a = [step('Ask the  API.', { needs: 'A key' }), step('Write')];
    expect(
      sameSteps(a, [step('ask the API', { needs: 'a key.' }), step('Write!')]),
    ).toBe(true);
    expect(sameSteps(a, a.slice(0, 1))).toBe(false);
    expect(sameSteps(a, [...a].reverse())).toBe(false);
    expect(sameSteps(a, [step('Ask the API'), a[1]])).toBe(false);
    expect(sameSteps(a, [a[0], step('Write', { outside: true })])).toBe(false);
  });
});

describe('the ways a task was given', () => {
  const a = { page: 'wiki/way-a.md', steps: 1 };
  const b = { page: 'wiki/way-b.md', steps: 2 };
  const full = { ...a, full: true as const };
  it('are in full only when they say so: the released version did not tell', () => {
    expect(givenInFull([full, b, full])).toEqual([a.page]);
    expect(givenInFull([a, b])).toEqual([]);
    expect(givenInFull(undefined)).toEqual([]);
  });
  it('stay given in full when a later setup only names them', () => {
    const named = { ...a, steps: 3 };
    expect(joinGiven([full, b], [named])).toEqual([{ ...full, steps: 3 }, b]);
    expect(joinGiven([named], [full])).toEqual([full]);
    expect(joinGiven([a], [named])).toEqual([named]);
  });
});

describe('whenOf', () => {
  it('is the clause that stands after "When"', () => {
    expect(whenOf(' When a  screen changes. ')).toBe('a screen changes');
    expect(whenOf('a screen changes')).toBe('a screen changes');
    expect(whenOf('whenever it rains')).toBe('whenever it rains');
  });
});

describe('wayTitle', () => {
  it('is the clause as a title, short and without what a reader does not see', () => {
    expect(wayTitle('When a \u200Bscreen\n changes.')).toBe('A screen changes');
    expect(wayTitle('écrans change')).toBe('Écrans change');
    expect(wayTitle('w'.repeat(200))).toHaveLength(80);
    expect(wayTitle(' ')).toBe('');
  });
});

describe('the files of ways of working', () => {
  it('knows the record of where a way was seen', () => {
    expect(isWaysFile('sources/ways/a.json')).toBe(true);
    expect(isWaysFile('sources/wayside.md')).toBe(false);
  });

  it('knows the record of how a way was used, apart from where it was seen', () => {
    const [seen, used] = [
      'sources/ways/a.json',
      useFile('item-412', 'abcdef0123456789'),
    ];
    expect(used).toBe('sources/way-uses/item-412-abcdef01.json');
    expect([seen, used].map(isWayUseFile)).toEqual([false, true]);
    expect([seen, used].map(isWaysFile)).toEqual([true, false]);
    expect([seen, used, 'sources/way.md'].map(isWaysRecord)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('reads a use, and nothing of another format', () => {
    const [use] = ended('good');
    expect(WayUseSchema.parse(use)).toEqual(use);
    expect(WayUseSchema.safeParse({ ...use, format: 2 }).success).toBe(false);
    expect(WayUseSchema.safeParse({ ...use, end: 'fine' }).success).toBe(false);
  });

  it('reads a use without what was given and what the work cost, and with them', () => {
    const [use] = ended('good');
    // A released file has none of these.
    expect(Object.keys(WayUseSchema.parse(use))).toEqual(Object.keys(use));
    const full: WayUse = {
      ...use,
      ways: [],
      given: ['wiki/way-a.md'],
      looked: false,
      size: 'm',
      cost: { tokens: 1200, eur: 0.42 },
      days: 1.5,
      rounds: 2,
    };
    expect(WayUseSchema.parse(full)).toEqual(full);
    const unknown: WayUse = {
      ...use,
      size: null,
      cost: null,
      days: null,
      rounds: null,
    };
    expect(WayUseSchema.parse(unknown)).toEqual(unknown);
    expect(WayUseSchema.safeParse({ ...use, size: 'xl' }).success).toBe(false);
  });

  it('has its thresholds', () => {
    expect(WAY_FIGURES).toEqual({
      uses: 5,
      comparables: 5,
      ratio: 1.5,
      steady: 0.75,
      days: 180,
      otherWay: 3,
      leftOut: 10,
    });
  });

  it('knows a way page by its name', () => {
    expect(isWayPath('wiki/way-ask-the-api.md')).toBe(true);
    expect(isWayPath('wiki/wayfinding.md')).toBe(false);
    expect(isWayPath('wiki/digests/way-x.md')).toBe(false);
    expect(isWayPath('sources/way-x.md')).toBe(false);
  });

  it("is a way by its name and its type: a brain's own page may have either", () => {
    const is = (path: string, type: string | null) => isWayPage({ path, type });
    expect(is('wiki/way-ask.md', 'shellieWay')).toBe(true);
    expect(is('wiki/way-of-working.md', null)).toBe(false);
    expect(is('wiki/way-of-working.md', 'subject')).toBe(false);
    expect(is('wiki/notes.md', 'shellieWay')).toBe(false);
  });

  it('names a sighting after the work and the install', () => {
    expect(sightingFile('item-412', 'abcdef0123456789')).toBe(
      'sources/ways/item-412-abcdef01.json',
    );
    // What its review showed stands beside it.
    expect(sightingFile('item-412', 'abcdef0123456789', 'review')).toBe(
      'sources/ways/item-412-abcdef01.review.json',
    );
  });
});

describe('waySlug', () => {
  it('is the title as a file name, numbered when taken', () => {
    expect(waySlug('Ask the API', new Set())).toBe('way-ask-the-api');
    expect(waySlug('Ask the API', new Set(['way-ask-the-api']))).toBe(
      'way-ask-the-api-2',
    );
    expect(
      waySlug('Ask the API', new Set(['way-ask-the-api', 'way-ask-the-api-2'])),
    ).toBe('way-ask-the-api-3');
  });

  it('keeps only a-z, 0-9 and dashes, at most 60 characters', () => {
    const long = `Éérst vragen: ${'check the v1.2 API '.repeat(10)}`;
    const first = waySlug(long, new Set());
    const second = waySlug(long, new Set([first]));
    for (const slug of [first, second, waySlug('???', new Set())]) {
      expect(slug).toMatch(/^way-[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(slug.length).toBeLessThanOrEqual(60);
    }
    expect(first.startsWith('way-eerst-vragen-check-the-v1-2-api')).toBe(true);
    expect(second.endsWith('-2')).toBe(true);
  });
});

describe('a sighting', () => {
  const sighting = {
    format: 1,
    work: 'item-412',
    title: 'Export the invoices',
    at: '2026-12-24T10:00:00.000Z',
    install: 'abcdef0123456789',
    from: 'finish',
    ways: ['wiki/way-ask-the-api.md'],
  };

  it('has this form', () => {
    expect(SightingSchema.parse(sighting)).toEqual(sighting);
    expect(
      SightingSchema.safeParse({ ...sighting, from: 'elsewhere' }).success,
    ).toBe(false);
    expect(SightingSchema.safeParse({ ...sighting, format: 2 }).success).toBe(
      false,
    );
  });

  it('keeps the limits of a way', () => {
    expect(WAY_LIMITS).toEqual({
      learned: 3,
      reviewed: 2,
      reflected: 5,
      asked: 2,
      full: 3,
      named: 5,
      steps: 8,
      when: 200,
      step: 200,
      needs: 300,
      ends: 200,
      title: 80,
      quoteMin: 12,
    });
  });
});

describe('workKey', () => {
  const task = { workItem: null, branch: 'feature/Pay now', slug: 'pay' };

  it("is the work item's, else the branch's", () => {
    const workItem = {
      id: '412',
      type: 'Issue',
      title: 'Pay',
      url: null,
      project: null,
    };
    expect(workKey({ ...task, workItem })).toBe('item-412');
    expect(workKey(task)).toBe('branch-feature-pay-now');
    expect(branchWork('feature/Pay now')).toBe(workKey(task));
  });

  it('names the project of a work item, for numbers count per repository on GitHub', () => {
    const key = (project: string | null, id: string) =>
      workKey({
        ...task,
        workItem: { id, type: 'Issue', title: 'Pay', url: null, project },
      });
    expect(key('Web Shop', '12')).toBe('item-web-shop-12');
    expect(key('api', '12')).toBe('item-api-12');
    // It becomes a file name: nothing but letters, digits and dashes.
    expect(key('acme/web.shop', '../#12')).toBe('item-acme-web-shop-12');
    expect(key(null, 'A/12')).toBe('item-a-12');
  });

  it("is the task's own name without a branch", () => {
    expect(workKey({ ...task, branch: '' })).toBe('branch-pay');
  });
});

describe('readsAsSteps', () => {
  it('tells real steps from text held as one step', () => {
    expect(readsAsSteps('1. Ask.\n   Needs: `x`\n2. Run.')).toBe(true);
    expect(readsAsSteps('- Ask.\n- Run.')).toBe(false);
    expect(readsAsSteps('1. Ask.\n\nA stray note.')).toBe(false);
  });

  it('takes a step with the mark anywhere as outside, also past the limit', () => {
    expect(
      stepsOf('1. Ask *(reaches another system)* the API.')[0].outside,
    ).toBe(true);
    const far = `1. ${'x '.repeat(150)}(reaches another system) then.`;
    expect(stepsOf(far)[0].outside).toBe(true);
    expect(
      stepsOf('1. Ask.\n   Needs: `x` *(reaches another system)*')[0].outside,
    ).toBe(true);
  });
});

describe('what a weekly look proposes', () => {
  it('waits for a look, and is never a sighting', () => {
    const work = { work: 'reflect-2026-w52', title: 'T', from: 'reflect' };
    expect(StagedSchema.safeParse({ ...work, id: 'a', ways: [] }).success).toBe(
      true,
    );
    const seen = { ...work, format: 1, at: 'x', install: 'y', ways: [] };
    expect(SightingSchema.safeParse(seen).success).toBe(false);
    expect(SightingSchema.safeParse({ ...seen, from: 'review' }).success).toBe(
      true,
    );
  });
});

describe('waysWeek', () => {
  const NOW = new Date(day(24));
  const OTHER = 'wiki/way-other.md';
  const row = (page: string, over: Partial<WayRow> = {}): WayRow => ({
    page,
    title: 'A screen changes',
    when: 'a screen changes',
    steps: [],
    ends: '',
    state: 'trying',
    record: { used: 0, good: 0, mixed: 0, bad: 0, open: 0, steps: [] },
    figures: wayFigures(page, [], prepareUses([], NOW), null),
    changed: null,
    setByPerson: false,
    seenIn: [],
    into: null,
    merged: [],
    loose: false,
    ...over,
  });
  /** Uses of `page`, one per day of December given, each its own work. */
  const uses = (end: WayEnd, days: number[], page = PAGE): WayUse[] =>
    days.map((d) => ({
      ...ended(end)[0],
      work: `item-${page}-${d}`,
      at: day(d),
      endAt: day(d),
      ways: [{ page, steps: [], of: 0 }],
    }));
  const seen = (
    work: string,
    on: number,
    from: Sighting['from'] = 'review',
    ways: string[] = [PAGE],
  ): Sighting => ({
    format: 1,
    work,
    title: `Bug ${work}`,
    at: day(on),
    install: 'aaaaaaaa',
    from,
    ways,
  });
  const none = { proven: [], doubtful: [], cameBack: [] };

  it('is empty for no ways and a quiet week', () => {
    expect(waysWeek([], [], [], NOW)).toEqual(none);
    expect(
      waysWeek(
        [row(PAGE, { state: 'proven' })],
        uses('good', [1, 2, 3]),
        [seen('a', 1, 'finish'), seen('b', 2)],
        NOW,
      ),
    ).toEqual(none);
  });

  it('names what became proven or doubtful through the ends of the last 7 days', () => {
    expect(
      waysWeek(
        [row(PAGE, { state: 'proven' }), row(OTHER, { state: 'doubtful' })],
        [...uses('good', [1, 2, 20]), ...uses('bad', [1, 2, 18], OTHER)],
        [],
        NOW,
      ),
    ).toEqual({ proven: [PAGE], doubtful: [OTHER], cameBack: [] });
  });

  it('does not list a costly way, whose ends of this week proved it', () => {
    const eur = (us: WayUse[], n: number) =>
      us.map((u) => ({ ...u, cost: { tokens: 1, eur: n } }));
    const used = [
      ...eur(uses('good', [1, 2, 20, 21, 22]), 9),
      ...eur(uses('good', [1, 2, 3, 4, 5], OTHER), 1),
    ];
    const state = stateOf(null, used, PAGE, null, [], NOW);
    expect(state).toBe('costly');
    expect(waysWeek([row(PAGE, { state })], used, [], NOW)).toEqual(none);
  });

  describe('of a way that is proven now, and was accepted a week ago', () => {
    const eur = (us: WayUse[], n: number) =>
      us.map((u) => ({ ...u, cost: { tokens: 1, eur: n } }));
    const dear = eur(uses('good', [1, 2, 3, 4, 5]), 2);
    const cheap = eur(uses('good', [18, 19, 20, 21, 22, 23]), 0.5);
    const rest = eur(uses('good', [1, 2, 3, 4, 5], OTHER), 1);
    const became = (used: WayUse[]) => {
      const state = stateOf(null, used, PAGE, null, [], NOW);
      expect(state).toBe('proven');
      return waysWeek([row(PAGE, { state })], used, [], NOW).proven;
    };

    it('says nothing when cheap work left the 180 days this week', () => {
      const old = eur(uses('good', [1, 2, 3, 4, 5, 6]), 0.5).map((u) => ({
        ...u,
        work: `${u.work}-old`,
        at: '2026-06-24T09:00:00.000Z',
        endAt: '2026-06-24T09:00:00.000Z',
      }));
      expect(became([...dear, ...old, ...cheap, ...rest])).toEqual([]);
    });

    it('says nothing when it was costly then', () => {
      const then = [...dear, ...rest];
      expect(stateOf(null, then, PAGE, null, [], NOW)).toBe('costly');
      expect(became([...then, ...cheap])).toEqual([]);
    });
  });

  it('takes an end older than 7 days as known before', () => {
    expect(
      waysWeek(
        [row(PAGE, { state: 'proven' })],
        uses('good', [1, 2, 16]),
        [],
        NOW,
      ),
    ).toEqual(none);
  });

  it('counts the good ends of a way merged into it as readWays does', () => {
    expect(
      waysWeek(
        [row(PAGE, { state: 'proven', merged: [OTHER] })],
        [...uses('good', [1, 2]), ...uses('good', [20], OTHER)],
        [],
        NOW,
      ).proven,
    ).toEqual([PAGE]);
  });

  it('lists no pinned or removed way as proven or doubtful', () => {
    expect(
      waysWeek(
        [row(PAGE, { state: 'pinned' }), row(OTHER, { state: 'removed' })],
        [...uses('good', [20, 21, 22]), ...uses('bad', [20, 21, 22], OTHER)],
        [],
        NOW,
      ),
    ).toEqual(none);
  });

  it('counts feedback that came back, a piece of work once', () => {
    expect(
      waysWeek(
        [row(PAGE)],
        [],
        [
          seen('old', 1, 'finish'),
          seen('a', 20),
          { ...seen('a', 21), install: 'bbbbbbbb' },
          seen('b', 22),
          seen('c', 10),
          seen('d', 22, 'finish'),
        ],
        NOW,
      ).cameBack,
    ).toEqual([{ page: PAGE, times: 2 }]);
  });

  it('does not count the review that brought the way into the brain', () => {
    const back = (sightings: Sighting[], used: WayUse[] = []) =>
      waysWeek([row(PAGE)], used, sightings, NOW).cameBack;
    expect(back([seen('a', 20)])).toEqual([]);
    // The same work's session does not show it was there before.
    expect(back([seen('a', 19, 'finish'), seen('a', 20)])).toEqual([]);
    // Nor does other work seen or done later.
    expect(back([seen('a', 20), seen('b', 21, 'finish')])).toEqual([]);
    // The one after it does count.
    expect(back([seen('a', 20), seen('b', 21)])).toEqual([
      { page: PAGE, times: 1 },
    ]);
    // Used by other work before: it was in the brain.
    expect(back([seen('a', 20)], uses('good', [2]))).toEqual([
      { page: PAGE, times: 1 },
    ]);
  });

  it('counts a way merged away for the page it went into', () => {
    expect(
      waysWeek(
        [
          row(PAGE, { merged: [OTHER] }),
          row(OTHER, { state: 'removed', into: PAGE }),
        ],
        [],
        [seen('old', 1, 'finish'), seen('a', 20, 'review', [OTHER])],
        NOW,
      ).cameBack,
    ).toEqual([{ page: PAGE, times: 1 }]);
  });
});
