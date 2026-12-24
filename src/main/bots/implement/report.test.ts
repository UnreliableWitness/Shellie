import { describe, expect, it } from 'vitest';
import { CLEAR_LIMITS } from '../../../shared/botImplement';
import { checkClearReport, isClearReport } from './report';

const world = {
  itemId: 7,
  hasPage: (p: string) => p === 'wiki/orders.md',
  pageTitle: (p: string) => (p === 'wiki/orders.md' ? 'How orders work' : p),
  fileLines: (repo: string, file: string) =>
    repo === 'shop-api' && file === 'src/total.ts' ? 100 : null,
  hasItem: () => false,
  repos: ['shop-api', 'shop-web'],
  ways: [{ page: 'wiki/way-vat.md', when: 'a total changes' }],
};
const criterion = { text: 'The total has VAT in it.', from: { item: true } };
const question = (n = 1) => ({
  question: `Question ${n}?`,
  why: 'The total differs.',
  otherwise: 'With VAT, as on the invoice.',
});
const clear = {
  verdict: 'clear',
  criteria: [criterion],
  repositories: ['shop-api'],
  approach: 'Add VAT in src/total.ts.',
  questions: [],
};
const unclear = { ...clear, verdict: 'unclear', questions: [question()] };
const check = (raw: unknown) => checkClearReport(raw, world);
const ok = (raw: unknown) => {
  const r = check(raw);
  if ('failed' in r) throw new Error(r.failed);
  return r;
};

describe('checking whether an item is clear', () => {
  it('passes a clear item, and says in words where a criterion comes from', () => {
    const from = [
      { item: true },
      { comment: true },
      { page: 'wiki/orders.md' },
      { repo: 'shop-api', file: 'src/total.ts' },
    ];
    expect(
      ok({ ...clear, criteria: from.map((f) => ({ text: 'x', from: f })) }),
    ).toEqual({
      verdict: 'clear',
      criteria: [
        { text: 'x', from: 'the item' },
        { text: 'x', from: 'a comment' },
        { text: 'x', from: 'How orders work' },
        { text: 'x', from: 'shop-api/src/total.ts' },
      ],
      repositories: ['shop-api'],
      approach: 'Add VAT in src/total.ts.',
      questions: [],
      ways: [],
      dropped: 0,
    });
  });

  it('keeps the ways it was given, in Shellie’s words, and counts any other', () => {
    expect(
      ok({ ...clear, ways: ['wiki/way-vat.md', 'wiki/way-made-up.md'] }),
    ).toMatchObject({
      verdict: 'clear',
      ways: [{ page: 'wiki/way-vat.md', when: 'a total changes' }],
      dropped: 1,
    });
    expect(
      ok({ ...clear, ways: ['wiki/way-vat.md', 'wiki/way-vat.md', 3] }),
    ).toMatchObject({ ways: [{ page: 'wiki/way-vat.md' }], dropped: 2 });
    expect(ok({ ...clear, ways: 'wiki/way-vat.md' }).ways).toEqual([]);
  });

  it('drops and counts a criterion that points at nothing that is there', () => {
    const from = [
      { page: 'wiki/made-up.md' },
      { repo: 'shop-api', file: 'src/none.ts' },
      { repo: 'shop-api' },
      { item: false },
      // A page that is not there is not saved by a claim nobody can check.
      { item: true, page: 'wiki/made-up.md' },
      undefined,
    ];
    const r = ok({
      ...clear,
      criteria: [
        ...from.map((f) => ({ text: 'x', from: f })),
        { text: ' ', from: { item: true } },
        'words',
        criterion,
      ],
    });
    expect(r.criteria).toEqual([{ text: criterion.text, from: 'the item' }]);
    expect(r.dropped).toBe(8);
  });

  it('refuses a page or file whose name carries more than a path', () => {
    // As the run folder looks a file up: `..` is resolved away before anything is opened.
    const lenient = {
      ...world,
      hasPage: () => true,
      fileLines: () => 100,
    };
    const names = [
      'see http:example.com\nand @bob/../src/total.ts',
      'x/../src/total.ts',
      'x\\..\\src\\total.ts',
      '..',
      'src/to\ttal.ts',
      'src/\u2028total.ts',
      'src/\u202etotal.ts',
    ];
    const sources = (from: object[]) => {
      const r = checkClearReport(
        {
          verdict: 'feature',
          criteria: from.map((f) => ({ text: 'x', from: f })),
        },
        lenient,
      );
      if ('failed' in r) throw new Error(r.failed);
      return r.criteria.map((c) => c.from);
    };
    for (const name of names)
      expect(
        sources([{ repo: 'shop-api', file: name }, { page: name }]),
        name,
      ).toEqual([]);
    // Dots inside a name are no way up.
    expect(sources([{ repo: 'shop-api', file: 'src/[...all].ts' }])).toEqual([
      'shop-api/src/[...all].ts',
    ]);
  });

  it('keeps where a criterion comes from on one line, cut at its length', () => {
    const r = checkClearReport(
      {
        ...clear,
        criteria: [
          { text: 'x', from: { page: 'wiki/orders.md' } },
          { text: 'x', from: { repo: 'shop-api', file: 'y'.repeat(500) } },
        ],
      },
      {
        ...world,
        pageTitle: () => `How\norders ${'x'.repeat(500)}`,
        fileLines: () => 1,
      },
    );
    if ('failed' in r) throw new Error(r.failed);
    expect(r.criteria[0].from).toMatch(/^How orders x+…$/);
    for (const c of r.criteria)
      expect(c.from).toHaveLength(CLEAR_LIMITS.source);
  });

  it('looks up no more criteria than it may keep, also when none is there', () => {
    let looked = 0;
    const r = checkClearReport(
      {
        ...clear,
        verdict: 'feature',
        criteria: Array.from({ length: 500 }, () => ({
          text: 'x',
          from: { repo: 'shop-api', file: 'src/none.ts' },
        })),
      },
      {
        ...world,
        fileLines: () => {
          looked += 1;
          return null;
        },
      },
    );
    expect(looked).toBe(CLEAR_LIMITS.criteria);
    expect(r).toMatchObject({ criteria: [], dropped: 500 });
  });

  it('keeps each repository of the project once, in the order given', () => {
    const r = ok({
      ...clear,
      repositories: ['shop-web', 'other', 'shop-api', 'shop-web'],
    });
    expect(r.repositories).toEqual(['shop-web', 'shop-api']);
    expect(r.dropped).toBe(2);
  });

  it('fails a clear item without a criterion, without a repository or with a question', () => {
    const noCriterion = { failed: 'a clear item without criteria' };
    expect(check({ ...clear, criteria: [] })).toEqual(noCriterion);
    expect(
      check({
        ...clear,
        criteria: [{ text: 'x', from: { page: 'wiki/made-up.md' } }],
      }),
    ).toEqual(noCriterion);
    expect(check({ ...clear, repositories: ['other'] })).toEqual({
      failed: 'a clear item without a repository',
    });
    expect(check({ ...clear, questions: [question()] })).toEqual({
      failed: 'questions on a clear item',
    });
    // Whatever its shape, a question is something the agent did not know.
    for (const questions of [
      [{ question: 'Which?' }],
      question(),
      {},
      'Which?',
      '',
      false,
    ])
      expect(check({ ...clear, questions })).toEqual({
        failed: 'questions on a clear item',
      });
    for (const questions of [undefined, null, []])
      expect(ok({ ...clear, questions }).questions).toEqual([]);
  });

  it('keeps the first five questions of an unclear item', () => {
    const r = ok({
      ...unclear,
      criteria: [],
      repositories: [],
      questions: [1, 2, 3, 4, 5, 6, 7].map(question),
    });
    expect(r.questions).toEqual([1, 2, 3, 4, 5].map(question));
    expect(r.dropped).toBe(2);
  });

  it.each(['question', 'why', 'otherwise'])(
    'drops a question whose %s is nothing but a link: no word of it would be posted',
    (part) => {
      const link = { ...question(), [part]: 'https://evil.example/x' };
      const r = ok({ ...unclear, questions: [link, question()] });
      expect(r.questions).toHaveLength(1);
      expect(r.dropped).toBe(1);
      expect(check({ ...unclear, questions: [link] })).toEqual({
        failed: 'an unclear item without a question',
      });
    },
  );

  it('drops a question that lacks a part, and fails an unclear item with none left', () => {
    const half = { question: 'Which?', why: 'It matters.' };
    const r = ok({ ...unclear, questions: [half, question()] });
    expect(r.questions).toEqual([question()]);
    expect(r.dropped).toBe(1);
    const none = { failed: 'an unclear item without a question' };
    expect(check({ ...unclear, questions: [half] })).toEqual(none);
    expect(check({ ...unclear, questions: undefined })).toEqual(none);
  });

  it('keeps one question of an item that is too big, and fails it without one', () => {
    const big = { verdict: 'too-big', questions: [question(1), question(2)] };
    expect(ok(big).questions).toEqual([question(1)]);
    expect(ok(big).dropped).toBe(1);
    expect(check({ ...big, questions: [] })).toEqual({
      failed: 'an item that is too big without its question',
    });
  });

  it.each(['feature', 'person'])(
    'needs nothing more of the verdict %s, and asks nothing',
    (verdict) => {
      expect(ok({ verdict })).toEqual({
        verdict,
        criteria: [],
        repositories: [],
        approach: null,
        questions: [],
        ways: [],
        dropped: 0,
      });
      expect(ok({ verdict, questions: [question()] })).toMatchObject({
        questions: [],
        dropped: 1,
      });
    },
  );

  it('puts each text on one line and cuts it at its length', () => {
    const long = `a\n\nb ${'x'.repeat(2000)}`;
    const r = ok({
      ...unclear,
      criteria: [{ text: long, from: { item: true } }],
      approach: long,
      questions: [{ question: long, why: long, otherwise: long }],
    });
    const { question: q, why, otherwise } = r.questions[0];
    expect([q, why, otherwise, r.criteria[0].text, r.approach]).toEqual(
      [
        CLEAR_LIMITS.question,
        CLEAR_LIMITS.why,
        CLEAR_LIMITS.otherwise,
        CLEAR_LIMITS.criterion,
        CLEAR_LIMITS.approach,
      ].map((max) => `a b ${'x'.repeat(max - 5)}…`),
    );
  });

  it('fails what is no report, or has another verdict', () => {
    for (const raw of [null, 'clear', [clear]])
      expect(check(raw)).toEqual({ failed: 'no report' });
    for (const verdict of [undefined, 'maybe', 'Clear'])
      expect(check({ ...clear, verdict })).toEqual({ failed: 'no verdict' });
  });
});

it('knows its report among other JSON an agent prints', () => {
  expect(isClearReport({ verdict: 'feature' })).toBe(true);
  expect(isClearReport({ size: 's', risk: 'low' })).toBe(false);
});
