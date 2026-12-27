import { describe, expect, it } from 'vitest';
import {
  wayRecord,
  type WayEnd,
  type WayRow,
  type WayStep,
  type WayUse,
} from '../../../shared/ways';
import { reflectAnswer, reflectPrompt, reflectWork } from './reflect';
import { noneDropped } from './waysAnswer';

const A = 'wiki/way-a.md';
const B = 'wiki/way-b.md';
const C = 'wiki/way-c.md';
const D = 'wiki/way-d.md';
const STEPS: WayStep[] = [
  {
    do: 'Ask the shop once.',
    needs: 'Its API: `shop get {id}`',
    outside: true,
  },
  { do: 'Write the client.', needs: '', outside: false },
];
const row = (page: string, over: Partial<WayRow> = {}): WayRow => ({
  page,
  title: page,
  when: `the ${page.slice('wiki/way-'.length, -3)} situation comes up`,
  steps: STEPS,
  ends: '',
  state: 'trying',
  record: wayRecord(page, 2, [], null),
  figures: {
    cost: null,
    time: null,
    dear: false,
    slow: false,
    rounds: null,
    given: 0,
    followed: 0,
    otherWay: { n: 0, good: 0 },
  },
  changed: null,
  setByPerson: false,
  seenIn: [],
  into: null,
  merged: [],
  loose: false,
  ...over,
});
const use = (
  n: number,
  end: WayEnd | null,
  page = A,
  over: Partial<WayUse> = {},
): WayUse => ({
  format: 1,
  work: `item-${n}`,
  title: `Work ${n}`,
  at: `2026-12-${String(n).padStart(2, '0')}T09:00:00.000Z`,
  install: 'aaaaaaaa',
  by: 'person',
  ways: [{ page, steps: [1], of: 2 }],
  end,
  endAt: end && `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`,
  ...over,
});
type Shown = {
  only: string;
  ways: {
    page: string;
    state: string;
    stays?: boolean;
    when: string;
    steps: unknown[];
    counts: Record<string, number>;
    ended?: Record<WayEnd, string[]>;
    figures?: Record<string, string | number | null>;
  }[];
};
const read = (prompt: string) =>
  JSON.parse(prompt.slice('/ways '.length)) as Shown;
const shown = (
  ways: WayRow[],
  uses: WayUse[] = [],
  withFigures = false,
  otherWay = false,
): Shown | null => {
  const made = reflectPrompt(ways, uses, 52, withFigures, otherWay);
  return made && read(made.prompt);
};

describe('reflectPrompt', () => {
  it('is null with fewer than two live ways', () => {
    expect(reflectPrompt([], [], 52)).toBeNull();
    expect(
      reflectPrompt([row(A), row(B, { state: 'removed', into: A })], [], 52),
    ).toBeNull();
    expect(
      reflectPrompt([row(A), row(B, { state: 'doubtful' })], [], 52),
    ).not.toBeNull();
  });

  it('shows each live way: its state, when, numbered steps, counts and how work ended', () => {
    const uses = [use(1, 'good'), use(2, 'mixed'), use(3, 'bad'), use(4, null)];
    const it = shown(
      [
        row(A, {
          record: wayRecord(A, 2, uses, null),
          seenIn: [{ work: 'item-9', title: 'Seen' }],
        }),
        row(B, { state: 'pinned' }),
        row(C, { setByPerson: true }),
        row(D, { state: 'removed' }),
      ],
      uses,
    );
    expect(it?.only).toBe('reflect');
    expect(it?.ways.map((w) => [w.page, w.stays])).toEqual([
      [A, undefined],
      [B, true],
      [C, true],
    ]);
    expect(it?.ways[0]).toEqual({
      page: A,
      state: 'trying',
      when: 'the a situation comes up',
      steps: [
        { n: 1, do: 'Ask the shop once.', needs: "Its API: 'shop get {id}'" },
        { n: 2, do: 'Write the client.', needs: '' },
      ],
      counts: { used: 4, good: 1, mixed: 1, bad: 1, open: 1 },
      ended: { good: ['Work 1'], mixed: ['Work 2'], bad: ['Work 3'] },
    });
  });

  it('gives the five newest titles of each end, those of a page merged into it included', () => {
    const uses = [
      ...[1, 2, 3, 4, 5, 6].map((n) => use(n, 'good')),
      use(7, 'good', D),
      use(8, 'good', B),
    ];
    const ways = [row(A, { merged: [D] }), row(B)];
    expect(shown(ways, uses)?.ways[0].ended?.good).toEqual([
      'Work 7',
      'Work 6',
      'Work 5',
      'Work 4',
      'Work 3',
    ]);
  });

  it('names no computer and no person, and is plain words to an agent', () => {
    const prompt = reflectPrompt(
      [row(A), row(B)],
      [
        use(1, 'bad', A, {
          by: 'bot',
          title: 'Run `rm` on @a.ts\u202e now',
        }),
      ],
      52,
    )?.prompt;
    expect(prompt).toContain("Run 'rm' on @\u200Ba.ts now");
    for (const word of ['aaaaaaaa', 'bot', 'item-1', '`', '\u202e'])
      expect(prompt).not.toContain(word);
  });
});

describe('the figures of a way', () => {
  const figures = (over: Partial<WayRow['figures']>) => ({
    ...row(A).figures,
    ...over,
  });

  it('are words and small counts, never a ratio or an amount', () => {
    const ways = [
      row(A, {
        state: 'costly',
        figures: figures({
          cost: 2.13,
          time: 0.57,
          dear: true,
          rounds: 1,
          given: 7,
          followed: 6,
        }),
      }),
      row(B, { figures: figures({ given: 5 }) }),
    ];
    const uses = [use(1, 'good', A, { cost: { tokens: 91234, eur: 47.11 } })];
    const it = shown(ways, uses, true);
    expect(it?.ways.map((w) => [w.state, w.figures])).toEqual([
      [
        'costly',
        {
          cost: 'about twice',
          time: 'less',
          rounds: 1,
          given: 7,
          followed: 6,
        },
      ],
      [
        'trying',
        { cost: null, time: null, rounds: null, given: 5, followed: 0 },
      ],
    ]);
    for (const n of ['2.13', '0.57', '47.11', '91234'])
      expect(JSON.stringify(it)).not.toContain(n);
  });

  it('say from skills 27 on how work went that went another way, and nothing of too little of it', () => {
    const ways = [
      row(A, { figures: figures({ given: 9, otherWay: { n: 6, good: 5 } }) }),
      row(B, { figures: figures({ given: 9, otherWay: { n: 3, good: 0 } }) }),
      row(D, { figures: figures({ given: 9, otherWay: { n: 2, good: 2 } }) }),
    ];
    const told = (otherWay: boolean) =>
      shown(ways, [], true, otherWay)?.ways.map((w) => w.figures);
    expect(told(true)).toMatchObject([
      {
        otherWay:
          '6 pieces of work were given it and went another way; 5 of them ended well.',
      },
      {
        otherWay:
          '3 pieces of work were given it and went another way; none of them ended well.',
      },
      { otherWay: null },
    ]);
    for (const f of told(false) ?? []) expect(f).not.toHaveProperty('otherWay');
  });

  it('are not shown to skills from before 26, which know no costly way', () => {
    const it = shown([row(A, { state: 'costly' }), row(B)]);
    expect(it?.ways.map((w) => [w.state, w.figures])).toEqual([
      ['proven', undefined],
      ['trying', undefined],
    ]);
  });
});

describe('what the counts and the titles are of', () => {
  it('counts a piece of work done on two computers once, in the titles too', () => {
    const uses = [
      use(1, 'bad'),
      use(1, 'good', A, {
        install: 'bbbbbbbb',
        at: '2026-12-02T09:00:00.000Z',
        title: 'Work 1 again',
      }),
    ];
    expect(shown([row(A), row(B)], uses)?.ways[0]).toMatchObject({
      counts: { used: 1, good: 1, bad: 0 },
      ended: { good: ['Work 1 again'], bad: [] },
    });
  });

  it('is only the work done since the way last changed', () => {
    const uses = [
      use(1, 'bad'),
      use(2, 'bad', D),
      use(4, 'good'),
      use(5, null),
    ];
    const ways = [
      row(A, {
        changed: '2026-12-03T12:00:00.000Z',
        merged: [D],
        record: wayRecord(A, 2, uses, null, [D]),
      }),
      row(B),
    ];
    expect(shown(ways, uses)?.ways[0]).toMatchObject({
      counts: { used: 2, good: 1, mixed: 0, bad: 0, open: 1 },
      ended: { good: ['Work 4'], mixed: [], bad: [] },
    });
  });
});

describe('the size of the prompt', () => {
  const pad = (n: number) => String(n).padStart(3, '0');
  const pageOf = (n: number) => `wiki/way-${pad(n)}.md`;
  const many = (count: number, size: number) =>
    Array.from({ length: count }, (_, i) =>
      row(pageOf(i), {
        when: 'w'.repeat(size),
        steps: Array.from({ length: 8 }, () => ({
          do: 'd'.repeat(size),
          needs: 'n'.repeat(size),
          outside: false,
        })),
        ...(i === 0 ? { state: 'pinned' as const } : {}),
      }),
    );
  const usesOfAll = (count: number) =>
    Array.from({ length: 15 }, (_, i) =>
      use(i + 1, (['good', 'mixed', 'bad'] as const)[i % 3], A, {
        title: 't'.repeat(200),
        ways: Array.from({ length: count }, (_u, n) => ({
          page: pageOf(n),
          steps: [],
          of: 0,
        })),
      }),
    );

  it('drops all titles first, and only then leaves ways out', () => {
    const made = reflectPrompt(many(40, 10), usesOfAll(40), 52)!;
    expect(made.prompt.length).toBeLessThanOrEqual(60_000);
    expect(made.shown).toHaveLength(40);
    const { ways } = read(made.prompt);
    expect(ways).toHaveLength(40);
    expect(ways.every((w) => w.ended === undefined)).toBe(true);
    expect(ways[0].counts.used).toBe(15);
    // With room for them every way keeps its titles.
    expect(
      read(reflectPrompt(many(5, 10), usesOfAll(5), 52)!.prompt).ways.every(
        (w) => w.ended?.good.length === 5,
      ),
    ).toBe(true);
  });

  it('shows a part of 100 full ways each week, and all of them within a few', () => {
    const ways = many(100, 200);
    const uses = usesOfAll(100);
    // In whatever order they come.
    const mixedUp = ways.toReversed();
    const weeks = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((week) => {
      const made = reflectPrompt(mixedUp, uses, week)!;
      expect(made.prompt.length).toBeLessThanOrEqual(60_000);
      const pages = made.shown.map((w) => w.page);
      expect(read(made.prompt).ways.map((w) => w.page)).toEqual(pages);
      expect(pages.length).toBeGreaterThan(10);
      return pages;
    });
    expect(weeks[0]).not.toEqual(weeks[1]);
    expect(new Set(weeks.flat()).size).toBe(100);
    // Pinned ones take turns like the others.
    expect(weeks.some((w) => !w.includes(pageOf(0)))).toBe(true);
    expect(reflectPrompt(ways, uses, 10)!.shown.map((w) => w.page)).toEqual(
      weeks[0],
    );
  });

  it('counts the figures towards the limit', () => {
    const ways = many(100, 200).map((w) => ({
      ...w,
      figures: { ...w.figures, cost: 1.5, time: 1.5, rounds: 1, given: 9 },
    }));
    const seen = new Set<string>();
    for (const week of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]) {
      const made = reflectPrompt(ways, usesOfAll(100), week, true)!;
      expect(made.prompt.length).toBeLessThanOrEqual(60_000);
      const shown = read(made.prompt).ways;
      expect(shown.length).toBeGreaterThan(10);
      expect(
        shown.every((w) => w.figures?.cost === 'about one and a half times'),
      ).toBe(true);
      for (const w of made.shown) seen.add(w.page);
    }
    expect(seen.size).toBe(100);
  });

  it('is within the limit also when somebody wrote a very long when', () => {
    const ways = [row(A, { when: 'x '.repeat(50_000) }), row(B), row(C)];
    const made = reflectPrompt(ways, [], 1)!;
    expect(made.prompt.length).toBeLessThan(5_000);
    expect(made.shown).toHaveLength(3);
  });
});

describe('reflectAnswer', () => {
  const ways = [row(A), row(B), row(C), row(D)];
  const read = (o: { merge?: unknown; sharper?: unknown }, rows = ways) =>
    reflectAnswer(JSON.stringify({ merge: [], sharper: [], ...o }), rows);
  const merges = (merge: unknown[], rows = ways) =>
    read({ merge }, rows)?.merges;
  const sharper = (when: unknown, rows = ways, page = A) =>
    read({ sharper: [{ page, when }] }, rows)?.sharper;

  it('reads both kinds, also from a json block', () => {
    const answer = {
      merge: [{ keep: A, drop: [B] }],
      sharper: [{ page: C, when: 'a parcel is late' }],
    };
    expect(
      reflectAnswer(
        `Here:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``,
        ways,
      ),
    ).toEqual({
      merges: [{ keep: A, drop: [B] }],
      sharper: [{ page: C, when: 'a parcel is late', steps: null }],
      moments: [],
      clashes: [],
      moreClashes: expect.any(Function),
      dropped: noneDropped(),
    });
  });

  it('is null when it is not the form, and empty when it proposes nothing', () => {
    for (const raw of ['', 'no json', '[]', 'null', '{}', '{"merge":"x"}'])
      expect(reflectAnswer(raw, ways), raw).toBeNull();
    expect(reflectAnswer('{"merge":[]}', ways)).toEqual({
      merges: [],
      sharper: [],
      moments: [],
      clashes: [],
      moreClashes: expect.any(Function),
      dropped: noneDropped(),
    });
  });

  it('takes a moment for a way that has none, once, beside any number of proposals', () => {
    const rows = [row(A), row(B), { ...row(C), moment: 'code' as const }];
    const found = reflectAnswer(
      JSON.stringify({
        merge: [],
        sharper: [],
        moments: [
          { page: A, moment: 'tests' },
          { page: A, moment: 'code' },
          { page: B, moment: 'lunch' },
          { page: C, moment: 'tests' },
          { page: 'wiki/way-gone.md', moment: 'tests' },
        ],
      }),
      rows,
    );
    expect(found?.moments).toEqual([{ page: A, moment: 'tests' }]);
    expect(found?.dropped.noBacking).toBe(3);
  });

  it('refuses a merge of a page that is not there, removed, merged, or itself', () => {
    const gone = [
      row(A),
      row(B),
      row(C, { state: 'removed' }),
      row(D, { state: 'removed', into: A }),
    ];
    for (const [keep, drop] of [
      [A, [C]],
      [A, [D]],
      [C, [A]],
      [A, ['wiki/way-x.md']],
      ['wiki/way-x.md', [A]],
      [A, [A]],
      [A, [B, A]],
      [A, [B, 7]],
      [A, []],
      [A, B],
      [null, [B]],
    ])
      expect(merges([{ keep, drop }], gone), JSON.stringify(drop)).toEqual([]);
    expect(merges([null, 3, { keep: A, drop: [B, B] }], gone)).toEqual([
      { keep: A, drop: [B] },
    ]);
  });

  it('never drops a pinned way or one a person changed, but may keep it', () => {
    for (const over of [{ state: 'pinned' }, { setByPerson: true }] as const) {
      const rows = [row(A, over), row(B), row(C)];
      expect(merges([{ keep: B, drop: [A] }], rows)).toEqual([]);
      expect(merges([{ keep: B, drop: [C, A] }], rows)).toEqual([]);
      expect(merges([{ keep: A, drop: [B] }], rows)).toHaveLength(1);
    }
  });

  it('takes the first of two proposals about one page; a refused one takes none', () => {
    expect(
      merges([
        { keep: A, drop: [A] },
        { keep: A, drop: [B] },
        { keep: B, drop: [C] },
        { keep: C, drop: [B] },
        { keep: C, drop: [D] },
      ]),
    ).toEqual([
      { keep: A, drop: [B] },
      { keep: C, drop: [D] },
    ]);
    expect(
      read({
        sharper: [
          { page: A, when: '...' },
          { page: A, when: 'one' },
          { page: A, when: 'two' },
        ],
      })?.sharper.map((s) => s.when),
    ).toEqual(['one']);
  });

  it('sharpens no way that is merged away, but may sharpen the one that is kept', () => {
    expect(
      read({
        merge: [{ keep: A, drop: [B] }],
        sharper: [
          { page: B, when: 'one' },
          { page: A, when: 'two' },
        ],
      })?.sharper,
    ).toEqual([{ page: A, when: 'two', steps: null }]);
  });

  it('keeps only a when that says something else, within the limit, in one plain line', () => {
    for (const when of [
      undefined,
      7,
      '',
      ' … ',
      'the a situation comes up',
      'When the A  situation comes up.',
      'x'.repeat(201),
    ])
      expect(sharper(when), String(when)).toEqual([]);
    expect(sharper('a parcel\n is\u200B late')?.[0].when).toBe(
      'a parcel is late',
    );
    expect(sharper('x'.repeat(200))).toHaveLength(1);
    expect(sharper('it is late', ways, 'wiki/way-x.md')).toEqual([]);
    expect(
      sharper('it is late', [row(A, { state: 'removed' }), row(B)]),
    ).toEqual([]);
  });

  it('keeps between backticks only what the page has', () => {
    const rows = [row(A, { when: 'the `npm test` run fails' }), row(B)];
    expect(sharper('`npm test` fails on one file', rows)).toHaveLength(1);
    expect(sharper('`shop get {id}` gives nothing', rows)).toHaveLength(1);
    expect(sharper('`rm -rf .` fails', rows)).toEqual([]);
    expect(sharper('`npm test fails', rows)).toEqual([]);
    // Shown to the agent without its backticks: the same words are no change.
    expect(sharper("the 'npm test' run fails", rows)).toEqual([]);
  });

  it('leaves the words of a page that does not read as steps alone', () => {
    expect(sharper('it is late', [row(A, { loose: true }), row(B)])).toEqual(
      [],
    );
    expect(sharper('it is late', [row(A, { steps: [] }), row(B)])).toEqual([]);
  });

  it('counts why the others were dropped', () => {
    expect(
      read({
        merge: [{ keep: A, drop: [B] }, { keep: A, drop: [C] }, null],
        sharper: [
          { page: C, when: '...' },
          { page: C, when: 'x'.repeat(201) },
          { page: C, when: '`rm -rf .` fails' },
          { page: B, when: 'one' },
          ...[A, C, D].map((page) => ({ page, when: 'two' })),
        ],
      })?.dropped,
    ).toEqual({
      noBacking: 4,
      copied: 0,
      limits: 1,
      notWhen: 1,
      notWanted: 0,
      isRule: 0,
    });
    const six = Array.from({ length: 6 }, (_, i) => row(`wiki/way-${i}.md`));
    const sharper = six.map((w) => ({ page: w.page, when: 'it is late' }));
    expect(read({ sharper }, six)?.dropped.limits).toBe(1);
  });

  it('keeps five in all, merges first', () => {
    const many = Array.from({ length: 12 }, (_, i) => row(`wiki/way-${i}.md`));
    const got = read(
      {
        sharper: many.map((w, i) => ({ page: w.page, when: `case ${i}` })),
        merge: [0, 2].map((i) => ({
          keep: many[i].page,
          drop: [many[i + 1].page],
        })),
      },
      many,
    );
    expect(got?.merges).toHaveLength(2);
    expect(got?.sharper).toHaveLength(3);
    const pairs = Array.from({ length: 6 }, (_, i) => ({
      keep: many[2 * i].page,
      drop: [many[2 * i + 1].page],
    }));
    expect(merges(pairs, many)).toHaveLength(5);
  });
});

describe('reflectWork', () => {
  it('is the ISO week of the day', () => {
    expect(reflectWork(new Date(2026, 11, 24, 12))).toBe('reflect-2026-w52');
    expect(reflectWork(new Date(2026, 11, 28))).toBe('reflect-2026-w53');
    expect(reflectWork(new Date(2027, 0, 3, 23))).toBe('reflect-2026-w53');
    expect(reflectWork(new Date(2027, 0, 4))).toBe('reflect-2027-w01');
    expect(reflectWork(new Date(2025, 11, 29))).toBe('reflect-2026-w01');
  });
});
