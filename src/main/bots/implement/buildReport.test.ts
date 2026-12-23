import { describe, expect, it } from 'vitest';
import { BUILD_LIMITS, mustFix } from '../../../shared/botBuild';
import { aBuild, aDone, aFinding } from '../../test-helpers/build';
import { readBuildReport, readReview } from './buildReport';

const { criteria } = aBuild();
const build = (r: unknown) => readBuildReport(JSON.stringify(r), criteria);
const met = [
  { criterion: 1, met: true, says: 'It does.', shows: [] },
  { criterion: 2, met: true, says: 'It does.', shows: [] },
];
const CHANGED = { 'shop-api': ['src/basket.ts'], 'shop-web': ['app.ts'] };
const review = (r: object, changedFiles: Record<string, string[]> = CHANGED) =>
  readReview(JSON.stringify({ criteria: met, findings: [], ...r }), {
    criteria,
    changedFiles,
    round: 2,
  });
const read = (...o: Parameters<typeof review>) => {
  const r = review(...o);
  if ('failed' in r) throw new Error(r.failed);
  return r;
};
const at = (over: object) => ({
  kind: 'must-fix',
  repo: 'shop-api',
  file: 'src/basket.ts',
  line: 12,
  says: 'An empty basket throws.',
  ...over,
});

describe('the report of a build round', () => {
  it('is taken as it is when it is whole', () => {
    const done = aDone({
      answers: [{ finding: 'r1-1', reason: 'As agreed.' }],
    });
    expect(build(done)).toEqual(done);
  });

  it.each([
    ['', 'There is no report.'],
    ['{ "result": ', 'The report is not JSON.'],
    ['[]', 'The report is not an object.'],
    ['{ "failed": "x" }', 'The report says neither done nor stuck.'],
  ])('is not taken when it is %j', (text, failed) => {
    expect(readBuildReport(text, criteria)).toEqual({ failed });
  });

  it('is refused when it skips a criterion', () => {
    const [first, second] = [
      { criterion: 1, did: 'a', proof: 'b' },
      { criterion: 2, did: 'c', proof: 'd' },
    ];
    expect(build({ ...aDone(), criteria: [first] })).toEqual({
      failed: 'The report skips criterion 2.',
    });
    expect(build({ ...aDone(), criteria: [first, first] })).toEqual({
      failed: 'The report skips criterion 2.',
    });
    expect(build({ ...aDone(), criteria: undefined })).toEqual({
      failed: 'The report skips criterion 1.',
    });
    // In any order, and with the number as text.
    expect(
      build({ ...aDone(), criteria: [{ ...second, criterion: '2' }, first] }),
    ).toMatchObject({ criteria: [first, second] });
  });

  it('is refused without what was done, what shows it, or the summary', () => {
    const [, second] = [0, { criterion: 2, did: 'c', proof: 'd' }];
    expect(
      build({
        ...aDone(),
        criteria: [{ criterion: 1, did: 'a', proof: ' ' }, second],
      }),
    ).toEqual({
      failed:
        'The report does not say what was done for criterion 1 and what shows it.',
    });
    expect(build({ ...aDone(), summary: '' })).toEqual({
      failed: 'The report does not say what changed and why.',
    });
  });

  it('is cut to its lengths, and keeps the lines of the summary', () => {
    const long = 'x'.repeat(9000);
    const r = build({
      ...aDone(),
      criteria: [1, 2].map((criterion) => ({
        criterion,
        did: long,
        proof: long,
      })),
      commands: Array.from({ length: 99 }, () => long),
      unchecked: [long, 3, ''],
      summary: `One.\n\nTwo. ${long}`,
      answers: [{ finding: 'r1-1', reason: long }, { finding: 'r1-2' }],
    });
    if ('failed' in r || r.result !== 'done') throw new Error('not taken');
    expect(r.criteria[0].did).toHaveLength(BUILD_LIMITS.did);
    expect(r.criteria[1].proof).toHaveLength(BUILD_LIMITS.proof);
    expect(r.commands).toHaveLength(BUILD_LIMITS.commands);
    expect(r.unchecked.map((u) => u.length)).toEqual([BUILD_LIMITS.unchecked]);
    expect(r.summary).toHaveLength(BUILD_LIMITS.summary);
    expect(r.summary).toMatch(/^One\.\n\nTwo\./);
    expect(r.answers.map((a) => a.reason.length)).toEqual([
      BUILD_LIMITS.answer,
    ]);
  });

  it('needs a reason to be stuck, and not a question', () => {
    expect(build({ result: 'stuck', question: 'Which one?' })).toEqual({
      failed: 'The report says stuck without a reason.',
    });
    expect(build({ result: 'stuck', reason: 'Two totals.' })).toEqual({
      result: 'stuck',
      reason: 'Two totals.',
      tried: null,
      question: null,
    });
  });
});

describe('the report of a review', () => {
  it('gives findings ids of their round, what must be fixed first', () => {
    const r = read({
      findings: [at({ kind: 'note', says: 'Twice.' }), at({})],
    });
    expect(r.findings).toEqual([
      aFinding({ id: 'r2-1' }),
      aFinding({ id: 'r2-2', kind: 'note', says: 'Twice.' }),
    ]);
    expect(r.dropped).toBe(0);
  });

  it('drops a finding outside the changed files, and counts it', () => {
    const r = read({
      findings: [
        at({ file: 'src/other.ts' }),
        // Changed, but in the other repository.
        at({ repo: 'shop-web' }),
        at({ repo: 'toString' }),
        at({ repo: undefined }),
        at({ says: '' }),
        'no finding',
        at({}),
      ],
    });
    expect(r.findings.map((f) => f.file)).toEqual(['src/basket.ts']);
    expect(r.dropped).toBe(6);
  });

  it.each([
    './src/basket.ts',
    'b/src/basket.ts',
    'shop-api/src/basket.ts',
    'src\\basket.ts',
  ])('knows a changed file as %s', (file) => {
    expect(read({ findings: [at({ file })] }).findings[0].file).toBe(
      'src/basket.ts',
    );
  });

  it('needs no repository where only one changed', () => {
    const r = read(
      { findings: [at({ repo: undefined, line: 'x' })] },
      { 'shop-api': ['src/basket.ts'] },
    );
    expect(r.findings[0]).toMatchObject({ repo: 'shop-api', line: null });
  });

  it('counts a criterion that is not met as must-fix', () => {
    const r = read({
      criteria: [met[0], { criterion: 2, met: false, says: 'It is lost.' }],
      findings: [at({ kind: 'note' })],
    });
    expect(mustFix(r)).toEqual([
      {
        id: 'r2-1',
        kind: 'must-fix',
        criterion: 2,
        repo: null,
        file: null,
        line: null,
        says: 'It is lost.',
      },
    ]);
    expect(
      mustFix(read({ criteria: [met[0], { criterion: 2, met: false }] })),
    ).toHaveLength(1);
  });

  it('looks again at a finding of a kind it does not know', () => {
    expect(
      mustFix(read({ findings: [at({ kind: 'Must fix' })] })),
    ).toHaveLength(1);
  });

  it('loses notes, not faults, when there are too many', () => {
    const r = read({
      findings: [
        ...Array.from({ length: BUILD_LIMITS.findings }, () =>
          at({ kind: 'note' }),
        ),
        at({}),
      ],
    });
    expect(r.findings).toHaveLength(BUILD_LIMITS.findings);
    expect(mustFix(r)).toHaveLength(1);
    expect(r.dropped).toBe(1);
  });

  it('keeps the lines that show a criterion', () => {
    const shows = [
      { repo: 'shop-api', file: 'src/x.ts', line: 3 },
      { file: 'no-repository.ts' },
    ];
    expect(
      read({ criteria: [{ ...met[0], shows }, met[1]] }).criteria[0].shows,
    ).toEqual([shows[0]]);
  });

  it('is refused when a criterion is skipped or not judged', () => {
    expect(review({ criteria: [met[0]] })).toEqual({
      failed: 'The report skips criterion 2.',
    });
    expect(
      review({ criteria: [met[0], { criterion: 2, met: 'yes' }] }),
    ).toEqual({
      failed: 'The review does not say whether criterion 2 is met.',
    });
  });
});
