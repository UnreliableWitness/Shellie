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
      dropped: 0,
    });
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
    // Half a question is still something the agent did not know.
    expect(check({ ...clear, questions: [{ question: 'Which?' }] })).toEqual({
      failed: 'questions on a clear item',
    });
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
