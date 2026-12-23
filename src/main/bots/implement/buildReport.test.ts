import { describe, expect, it } from 'vitest';
import { BUILD_LIMITS, mustFix } from '../../../shared/botBuild';
import { aBuild, aDone, aFinding } from '../../test-helpers/build';
import { readBuildReport, readReview } from './buildReport';

const { criteria } = aBuild();
const both = ['shop-api', 'shop-web'];
const build = (r: unknown) =>
  readBuildReport(JSON.stringify(r), criteria, both);
const met = [
  { criterion: 1, met: true, says: 'It does.', shows: [] },
  { criterion: 2, met: true, says: 'It does.', shows: [] },
];
const CHANGED = { 'shop-api': ['src/basket.ts'], 'shop-web': ['app.ts'] };
const review = (r: object, changedFiles: Record<string, string[]> = CHANGED) =>
  readReview(JSON.stringify({ criteria: met, findings: [], ...r }), {
    criteria,
    changedFiles,
    worktrees: {
      'shop-api': '/task/shop-api',
      'shop-web': 'C:\\task\\shop-web',
    },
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
    expect(readBuildReport(text, criteria, both)).toEqual({ failed });
  });

  it('is refused when it skips a criterion', () => {
    const [first, second] = [
      { criterion: 1, did: 'a', proof: 'b' },
      { criterion: 2, did: 'c', proof: 'd' },
    ];
    expect(build({ ...aDone(), criteria: [first] })).toEqual({
      failed: 'The report skips criterion 2.',
    });
    expect(build({ ...aDone(), criteria: [first, second, first] })).toEqual({
      failed: 'The report names criterion 1 twice.',
    });
    // In any order, and with the number as text.
    expect(
      build({ ...aDone(), criteria: [{ ...second, criterion: '2' }, first] }),
    ).toMatchObject({ criteria: [first, second] });
  });

  it.each(['criteria', 'commands', 'unchecked', 'answers'])(
    'is refused when its %s are no list',
    (name) => {
      for (const given of [undefined, 'none', {}])
        expect(build({ ...aDone(), [name]: given })).toEqual({
          failed: `The report has no list "${name}".`,
        });
    },
  );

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
      leftAlone: [],
    });
  });
});

describe('the files a builder left alone', () => {
  const stuck = { result: 'stuck', reason: 'Two totals.' };
  it.each([
    ['done', aDone()],
    ['stuck', stuck],
  ])(
    'are kept from a report that is %s, and are none when not named',
    (_, r) => {
      const left = [
        { repo: 'shop-api', file: './src\\x.ts' },
        { repo: 'shop-api', file: 'a b.txt' },
        { file: 'no-repository.ts' },
        'x.ts',
      ];
      expect(build({ ...r, leftAlone: left })).toMatchObject({
        leftAlone: [
          { repo: 'shop-api', file: 'src/x.ts' },
          { repo: 'shop-api', file: 'a b.txt' },
          { repo: null, file: 'no-repository.ts' },
          { repo: null, file: 'x.ts' },
        ],
      });
      // One repository: it can be no other.
      const one = readBuildReport(
        JSON.stringify({ ...r, leftAlone: left }),
        criteria,
        ['shop-api'],
      );
      expect(one).toMatchObject({
        leftAlone: ['src/x.ts', 'a b.txt', 'no-repository.ts', 'x.ts'].map(
          (file) => ({ repo: 'shop-api', file }),
        ),
      });
      expect(build({ ...r, leftAlone: ['x'.repeat(999)] })).toHaveProperty(
        'leftAlone.length',
        1,
      );
      expect(build({ ...r, leftAlone: undefined })).toMatchObject({
        leftAlone: [],
      });
      expect(build({ ...r, leftAlone: 'x.ts' })).toEqual({
        failed: 'The report has no list "leftAlone".',
      });
      expect(
        build({ ...r, leftAlone: Array.from({ length: 999 }, () => left[0]) }),
      ).toHaveProperty('leftAlone.length', BUILD_LIMITS.leftAlone);
    },
  );
});

describe('where a must-fix is', () => {
  const BASKET = { repo: 'shop', file: 'src/basket.ts' };
  const VAT = { repo: 'shop', file: 'src/pricing/vat.ts' };
  const SERVER = { repo: 'api', file: 'lib/server.ts' };
  const HERE = { shop: '/t/shop', api: '/t/api' };
  const find = (over: object, worktrees: Record<string, string> = HERE) =>
    readReview(
      JSON.stringify({
        criteria: met,
        findings: [{ kind: 'must-fix', repo: 'shop', says: 'x', ...over }],
      }),
      {
        criteria,
        changedFiles: {
          shop: ['src/basket.ts', 'src/pricing/vat.ts'],
          api: ['lib/server.ts'],
        },
        worktrees,
        round: 1,
      },
    );
  type Row = [string, object, object | 'refused'];
  const rows: Row[] = [
    ['/t/shop/src/basket.ts (line 12)', {}, { ...BASKET, line: 12 }],
    ['/t/shop/src/basket.ts:12,15', {}, { ...BASKET, line: 12 }],
    ['/t/shop/src/basket.ts,/t/shop/src/pricing/vat.ts', {}, 'refused'],
    ['/t/shop/src/basket.ts, /t/shop/src/pricing/vat.ts', {}, 'refused'],
    ['/t/shop/basket.ts', {}, BASKET],
    ['`src/basket.ts`', {}, BASKET],
    ['`src/basket.ts:12`', {}, { ...BASKET, line: 12 }],
    ['"src/basket.ts".', {}, BASKET],
    ['src/basket.ts#12', {}, { ...BASKET, line: 12 }],
    ['src/basket.ts#L12C3', {}, { ...BASKET, line: 12 }],
    ['src/basket.ts#L12-L15', {}, { ...BASKET, line: 12 }],
    ['src/basket.ts(12,3)', {}, { ...BASKET, line: 12 }],
    ['src/basket.ts, lines 12-15', {}, { ...BASKET, line: 12 }],
    ['src/basket.ts,src/pricing/vat.ts', {}, 'refused'],
    ['src/basket.ts and others', {}, BASKET],
    // The line is not one of the folder's file.
    ['src/pricing', { line: 3 }, { ...VAT, line: null }],
    ['src/pricing/', {}, VAT],
    ['/t/shop/src/pricing', {}, VAT],
    ['src', {}, 'refused'],
    ['/t/shop', {}, 'refused'],
    ['src/basket', {}, BASKET],
    ['src/basket.tsx', {}, 'refused'],
    ['basket.ts', { line: 7 }, { ...BASKET, line: 7 }],
    ['worktree/src/basket.ts', {}, BASKET],
    ['worktree/src/pricing', {}, 'refused'],
    ['../src/basket.ts', {}, BASKET],
    ['.../basket.ts', {}, 'refused'],
    ['src/*.ts', {}, 'refused'],
    ['.', {}, 'refused'],
    ['file:///t/shop/src/basket.ts', {}, BASKET],
    ['lib/server.ts', {}, SERVER],
    ['/t/shop/lib/server.ts', {}, SERVER],
    ['src/basket.ts', { repo: 'api' }, BASKET],
    ['src/basket.ts', { repo: 'nowhere' }, BASKET],
    ['src/basket.ts', { repo: undefined }, BASKET],
  ];
  it.each(rows)('%s %j is not lost', (file, over, want) => {
    const r = find({ file, ...over });
    if (want === 'refused')
      expect(r).toEqual({
        failed:
          'The review does not say in which changed file must-fix finding 1 is.',
      });
    else {
      if ('failed' in r) throw new Error(r.failed);
      expect(r.findings).toEqual([expect.objectContaining(want)]);
    }
    // Nor when the worktree is known by another path, as through a link.
    const linked = find({ file, ...over }, { shop: '/z/1', api: '/z/2' });
    if (!('failed' in linked)) expect(linked.findings).toHaveLength(1);
  });

  it.each([
    'src/other.ts',
    'src/other.ts:12',
    '`src/other.ts` (line 12)',
    'src/my-basket.ts',
    'src/pricing/rates.ts',
    'src/pricing-old/',
    'other/src/',
    'app/[id]/page.tsx',
    '(shop)/page.tsx',
    'C:\\t\\shop\\src\\other.ts',
    '/t/shop/src/other.ts:3',
    '/elsewhere/README.md',
    '.github/workflows/ci.yml',
  ])('%s is outside', (file) => {
    for (const repo of ['shop', 'api', undefined])
      expect(find({ file, repo })).toMatchObject({
        findings: [],
        dropped: { mustFix: 1, notes: 0 },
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
    expect(r.dropped).toEqual({ mustFix: 0, notes: 0 });
  });

  it('drops a finding outside the changed files, and counts faults apart from notes', () => {
    const r = read({
      findings: [
        at({ file: 'src/other.ts' }),
        at({ repo: 'shop-docs', file: 'README.md' }),
        at({ repo: undefined, file: 'src/other.ts:4' }),
        at({ file: '/elsewhere/src/other.ts' }),
        at({ kind: 'note', file: 'src/other.ts' }),
        // A note asks for nothing: it is dropped where a fault would refuse the review.
        at({ kind: 'note', file: undefined }),
        at({ kind: 'note', says: '' }),
        at({}),
      ],
    });
    expect(r.findings.map((f) => f.file)).toEqual(['src/basket.ts']);
    expect(r.dropped).toEqual({ mustFix: 4, notes: 3 });
  });

  it.each([
    ['./src/basket.ts', 12],
    ['b/src/basket.ts', 12],
    ['shop-api/src/basket.ts', 12],
    ['repos/shop-api/src/basket.ts', 12],
    ['src\\basket.ts', 12],
    ['src/x/../basket.ts', 12],
    ['src/Basket.ts', 12],
    ['src/basket.ts:7', 7],
    ['src/basket.ts:7:3', 7],
    ['src/basket.ts:7-9', 7],
    ['src/basket.ts#L7', 7],
    ['/task/shop-api/src/basket.ts', 12],
    ['/task/shop-api/src/basket.ts:7', 7],
  ])('places a must-fix at %s', (file, line) => {
    const found = {
      repo: 'shop-api',
      file: 'src/basket.ts',
      line,
      kind: 'must-fix',
    };
    const bare = line === 12 ? 12 : undefined;
    expect(read({ findings: [at({ file, line: bare })] }).findings).toEqual([
      expect.objectContaining(found),
    ]);
    // The same without its repository: only one has that file.
    expect(
      read({ findings: [at({ file, line: bare, repo: undefined })] }).findings,
    ).toEqual([expect.objectContaining(found)]);
  });

  it('places a path of Windows in its worktree', () => {
    for (const file of [
      'C:\\task\\shop-web\\app.ts:5',
      'c:/task/shop-web/app.ts:5',
    ])
      expect(
        read({ findings: [at({ repo: undefined, file, line: undefined })] })
          .findings[0],
      ).toMatchObject({ repo: 'shop-web', file: 'app.ts', line: 5 });
  });

  it('keeps a file whose own name ends like a line', () => {
    const r = read(
      { findings: [at({ file: 'a:12', line: undefined })] },
      { 'shop-api': ['a:12'] },
    );
    expect(r.findings[0]).toMatchObject({ file: 'a:12', line: null });
  });

  it('keeps a must-fix without words', () => {
    expect(mustFix(read({ findings: [at({ says: ' ' })] }))).toEqual([
      aFinding({
        id: 'r2-1',
        says: 'The review does not say what goes wrong here.',
      }),
    ]);
  });

  it.each([
    ['names no file', at({ file: undefined })],
    ['is only words', 'An empty basket throws.'],
    ['names words for a file', at({ file: 'the basket' })],
  ])('refuses a review with a must-fix that %s', (_, finding) => {
    expect(review({ findings: [finding, at({})] })).toEqual({
      failed:
        'The review does not say in which changed file must-fix finding 1 is.',
    });
  });

  it('refuses a must-fix that could be in two repositories', () => {
    expect(
      review(
        { findings: [at({ repo: undefined })] },
        { 'shop-api': ['src/basket.ts'], 'shop-web': ['src/basket.ts'] },
      ),
    ).toHaveProperty('failed');
  });

  it.each([undefined, 'none', {}, null])(
    'is refused when its findings are %j',
    (findings) => {
      expect(review({ findings })).toEqual({
        failed: 'The review has no list "findings".',
      });
    },
  );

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
    expect(r.dropped).toEqual({ mustFix: 0, notes: 1 });
  });

  it('keeps the lines that show a criterion, and says when there are none', () => {
    const shows = [
      { repo: 'shop-api', file: '/task/shop-api/src/x.ts:3' },
      { repo: 'shop-api', file: 'src/y.ts' },
      { file: 'no-repository.ts' },
    ];
    const r = read({
      criteria: [
        { ...met[0], says: undefined, shows },
        { ...met[1], shows: [shows[1]] },
      ],
    });
    expect(r.criteria[0]).toMatchObject({
      says: null,
      noLines: false,
      shows: [
        { repo: 'shop-api', file: 'src/x.ts', line: 3 },
        { repo: 'shop-api', file: 'src/y.ts', line: null },
      ],
    });
    expect(r.criteria[1]).toMatchObject({ says: 'It does.', noLines: true });
  });

  it('is refused when a criterion is met without words and without lines', () => {
    for (const shows of [undefined, [], [{ file: 'x.ts' }], 'src/x.ts:3'])
      expect(
        review({ criteria: [met[0], { criterion: 2, met: true, shows }] }),
      ).toEqual({
        failed: 'The review does not say what shows criterion 2.',
      });
  });

  it('takes a criterion judged twice as not met when one says so', () => {
    const not = { criterion: 2, met: false, says: 'It is lost.' };
    for (const criteria of [
      [...met, not],
      [met[0], not, met[1]],
    ]) {
      const r = read({ criteria });
      expect(r.criteria.map((c) => c.met)).toEqual([true, false]);
      expect(mustFix(r).map((f) => f.says)).toEqual(['It is lost.']);
    }
    expect(
      review({ criteria: [...met, { criterion: 2, met: 'no' }] }),
    ).toHaveProperty('failed');
  });

  it.each([
    { criterion: 3, met: false },
    { criterion: 0, met: false },
    { criterion: 'the total', met: false },
    { met: false },
    { criterion: 3, met: 'no' },
    'Criterion 2 is not met.',
  ])('is refused when it says %j of a criterion that is not there', (odd) => {
    expect(review({ criteria: [...met, odd] })).toEqual({
      failed: 'The review judges a criterion that is not there.',
    });
  });

  it('takes a word on a criterion that is not there when it asks for nothing', () => {
    expect(read({ criteria: [...met, { criterion: 3, met: true }] })).toEqual(
      read({}),
    );
  });

  it('names a place that shows a criterion as the reviewer did', () => {
    const shows = [
      { repo: 'shop-api', file: 'packages/b/src/basket.ts', line: 3 },
    ];
    expect(
      read({ criteria: [{ ...met[0], shows }, met[1]] }).criteria[0].shows,
    ).toEqual(shows);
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
