import { describe, expect, it } from 'vitest';
import {
  wayRecord,
  type WayEnd,
  type WayRow,
  type WayStep,
  type WayUse,
} from '../../../shared/ways';
import { reflectAnswer, reflectPrompt, reflectWork } from './reflect';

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
    ended: Record<WayEnd, string[]>;
  }[];
};
const shown = (ways: WayRow[], uses: WayUse[] = []): Shown | null => {
  const prompt = reflectPrompt(ways, uses);
  return prompt === null
    ? null
    : (JSON.parse(prompt.slice('/ways '.length)) as Shown);
};

describe('reflectPrompt', () => {
  it('is null with fewer than two live ways', () => {
    expect(reflectPrompt([], [])).toBeNull();
    expect(
      reflectPrompt([row(A), row(B, { state: 'removed', into: A })], []),
    ).toBeNull();
    expect(
      reflectPrompt([row(A), row(B, { state: 'doubtful' })], []),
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
      counts: { seen: 1, used: 4, good: 1, mixed: 1, bad: 1, open: 1 },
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
    expect(shown(ways, uses)?.ways[0].ended.good).toEqual([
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
    );
    expect(prompt).toContain("Run 'rm' on @\u200Ba.ts now");
    for (const word of ['aaaaaaaa', 'bot', 'item-1', '`', '\u202e'])
      expect(prompt).not.toContain(word);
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
    });
  });

  it('is null when it is not the form, and empty when it proposes nothing', () => {
    for (const raw of ['', 'no json', '[]', 'null', '{}', '{"merge":"x"}'])
      expect(reflectAnswer(raw, ways), raw).toBeNull();
    expect(reflectAnswer('{"merge":[]}', ways)).toEqual({
      merges: [],
      sharper: [],
    });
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
