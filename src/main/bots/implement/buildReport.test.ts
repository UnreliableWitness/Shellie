import { describe, expect, it } from 'vitest';
import {
  BUILD_LIMITS,
  mustFix,
  type BuildIdea,
} from '../../../shared/botBuild';
import { aBuild, aDone, aFinding, FOUND } from '../../test-helpers/build';
import {
  readBuildReport,
  readDirection,
  readReview,
  readTidyReport,
  readUnderstanding,
} from './buildReport';

const { criteria } = aBuild();
const both = ['shop-api', 'shop-web'];
const build = (r: unknown) =>
  readBuildReport(JSON.stringify(r), criteria, both);
const met = [
  { criterion: 1, met: true, says: 'It does.', shows: [] },
  { criterion: 2, met: true, says: 'It does.', shows: [] },
];
const CHANGED = { 'shop-api': ['src/basket.ts'], 'shop-web': ['app.ts'] };
/** What git has beside the change; `src/x.ts` is in both. */
const TRACKED = {
  'shop-api': new Set(['src/basket.ts', 'src/other.ts', 'src/x.ts']),
  'shop-web': new Set(['app.ts', 'src/x.ts']),
  'shop-docs': new Set(['README.md']),
};
const review = (r: object, changedFiles: Record<string, string[]> = CHANGED) =>
  readReview(JSON.stringify({ criteria: met, findings: [], ...r }), {
    criteria,
    changedFiles,
    trackedFiles: TRACKED,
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

  it.each(['criteria', 'evidence', 'unchecked', 'answers'])(
    'is refused when its %s are no list',
    (name) => {
      for (const given of [undefined, 'none', {}])
        expect(
          build({ ...aDone(), commands: undefined, [name]: given }),
        ).toEqual({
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
  const LOGIN = { repo: 'shop', file: 'src/app/Login.tsx' };
  const AUTH = { repo: 'shop', file: 'src/auth.ts' };
  const SERVER = { repo: 'api', file: 'lib/server.ts' };
  const GONE = { repo: 'shop', file: 'src/gone.ts' };
  const OLD = { repo: 'shop', file: 'src/old-name.ts' };
  const HERE = { shop: '/t/shop', api: 'C:\\t\\api', docs: '/t/docs' };
  const ODD = [
    'app/[id]/page (old).tsx',
    'notes, to do.md',
    'a:12',
    'b#3',
    '`quoted`.md',
    'src/räksmörgås & co.ts',
    '100%2F.txt',
  ];
  const trackedFiles = {
    shop: new Set([
      'src/app/Login.tsx',
      'src/auth.ts',
      'src/new-name.ts',
      'src/other.ts',
      'package.json',
      ...ODD,
    ]),
    api: new Set(['lib/server.ts', 'lib/only.ts', 'package.json']),
    docs: new Set(['README.md']),
  };
  const find = (over: object) =>
    readReview(
      JSON.stringify({
        criteria: met,
        findings: [{ kind: 'must-fix', repo: 'shop', says: 'x', ...over }],
      }),
      {
        criteria,
        changedFiles: {
          // One file is deleted, and one has another name now: git tells both names.
          shop: [
            'src/app/Login.tsx',
            'src/auth.ts',
            'src/gone.ts',
            'src/old-name.ts',
            'src/new-name.ts',
          ],
          api: ['lib/server.ts'],
        },
        trackedFiles,
        worktrees: HERE,
        round: 1,
      },
    );
  type Row = [string, object, object | 'refused'];

  it.each<Row>([
    ['src/app/Login.tsx', {}, LOGIN],
    ['/t/shop/src/app/Login.tsx (line 12)', {}, { ...LOGIN, line: 12 }],
    ['/t/shop/src/app/Login.tsx:12,15', {}, { ...LOGIN, line: 12 }],
    ['`src/app/Login.tsx:12`', {}, { ...LOGIN, line: 12 }],
    ['"src/app/Login.tsx".', {}, LOGIN],
    ['src/app/Login.tsx#L12C3', {}, { ...LOGIN, line: 12 }],
    ['src/app/Login.tsx(12,3)', {}, { ...LOGIN, line: 12 }],
    ['src/app/Login.tsx, lines 12-15', {}, { ...LOGIN, line: 12 }],
    ['src/app/Login.tsx@12', {}, LOGIN],
    ['[x](src/app/Login.tsx)', {}, LOGIN],
    ['“src/app/Login.tsx”', {}, LOGIN],
    ['src/app/Login.tsx and others', {}, LOGIN],
    ['file:///t/shop/src/app/Login.tsx', {}, LOGIN],
    ['Login.tsx', { line: 7 }, { ...LOGIN, line: 7 }],
    ['src/app/Login', {}, LOGIN],
    ['worktree/src/app/Login.tsx', {}, LOGIN],
    ['/private/t/shop/src/app/Login.tsx', {}, LOGIN],
    ['src\\app\\Login.tsx', {}, LOGIN],
    ['c:/t/api/lib/server.ts:5', {}, { ...SERVER, line: 5 }],
    ['C:\\t\\api\\lib\\server.ts', { repo: undefined }, SERVER],
    // A folder: the line is not one of the file in it.
    ['src/app/', { line: 3 }, { ...LOGIN, line: null }],
    ['/t/shop/src/app', {}, LOGIN],
    // The wrong repository, one that is not there, and none.
    ['lib/server.ts', {}, SERVER],
    ['src/auth.ts', { repo: 'api' }, AUTH],
    ['src/auth.ts', { repo: 'nowhere' }, AUTH],
    ['src/auth.ts', { repo: undefined }, AUTH],
    ['src/gone.ts', {}, GONE],
    ['src/old-name.ts', {}, OLD],
    ['src/new-name.ts', {}, { repo: 'shop', file: 'src/new-name.ts' }],
  ])('%s %j is placed', (file, over, want) => {
    const r = find({ file, ...over });
    if ('failed' in r) throw new Error(r.failed);
    expect(r.findings).toEqual([expect.objectContaining(want)]);
  });

  it.each([
    'Login.tsx@12',
    '[x](Login.tsx)',
    '[x](/app/Login.tsx)',
    'Login.tsx-12',
    'Login.tsx//12',
    'Login.tsx&auth.ts',
    'Login.tsx+auth.ts',
    'Login.tsx|auth.ts',
    'Login.tsx→12',
    'Login.tsx~12',
    'Login.tsx=12',
    'Login.tsx!12',
    'Login.tsx L12',
    'Login.tsx line twelve',
    '“app/Login.tsx”',
    '«app/Login.tsx»',
    'src%2Fapp%2FLogin.tsx',
    'src%2Fapp%2FLogin.tsx%3A12',
    'src.app.Login',
    'src/app/Login.tsx12',
    'src/app/Login.ts',
    'src/app/Login.test.tsx',
    'src/app/Login.tsx/handler',
    'src/apps/Login.tsx',
    'src/{app,web}/Login.tsx',
    'src/**/Login.tsx',
    '.../Login.tsx',
    '…/Login.tsx',
    '$ROOT/Login.tsx',
    '~/Login.tsx',
    'the login screen',
    'Makefile',
    'src/app/Login.tsx,src/auth.ts',
    '/t/shop/src/app/Login.tsx, /t/shop/src/auth.ts',
    'src/other.ts, src/auth.ts, src/gone.ts',
    'src/other.ts, lib/only.ts',
    'src',
    '/t/shop',
    '.',
    '/',
    // Not one git has, whatever they look like.
    'src/missing.ts',
    '/elsewhere/README.md',
    'src/Other.ts',
  ])('%s is not told, so the review is refused', (file) => {
    expect(find({ file })).toEqual({
      failed: `The review does not say in which changed file must-fix finding 1 is: "${file}".`,
    });
  });

  it.each<[string, string | undefined]>([
    ['src/other.ts', 'shop'],
    ['./src/other.ts', 'shop'],
    ['`src/other.ts` (line 12)', 'shop'],
    ['/t/shop/src/other.ts:3', 'api'],
    // Only one repository has it, whichever was named.
    ['src/other.ts', 'api'],
    ['src/other.ts', undefined],
    ['README.md', 'nowhere'],
    ['c:\\t\\api\\lib\\only.ts', undefined],
    ['package.json', 'shop'],
    ['package.json', 'api'],
    ...ODD.map((file): [string, string] => [file, 'shop']),
  ])('%s of %s is a file that did not change', (file, repo) => {
    expect(find({ file, repo })).toMatchObject({
      findings: [],
      dropped: { mustFix: 1, notes: 0 },
    });
  });

  it('is not told by a file two repositories have', () => {
    for (const repo of [undefined, 'nowhere', 'docs'])
      expect(find({ file: 'package.json', repo })).toHaveProperty('failed');
  });

  it('takes a whole path for what it is before a part of another', () => {
    const one = (file: string, repo?: string) =>
      readReview(
        JSON.stringify({
          criteria: met,
          findings: [{ kind: 'must-fix', repo, file, says: 'x' }],
        }),
        {
          criteria,
          changedFiles: { shop: ['src/index.ts'], api: ['lib/a.ts'] },
          trackedFiles: {
            shop: new Set(['src/index.ts', 'index.ts', 'a.ts']),
            api: new Set(['lib/a.ts']),
          },
          worktrees: HERE,
          round: 1,
        },
      );
    // The root's own file did not change, though its name is the end of one that did.
    for (const file of ['index.ts', '/t/shop/index.ts:3', 'a.ts'])
      expect(one(file, 'shop')).toMatchObject({
        findings: [],
        dropped: { mustFix: 1 },
      });
    // A whole path in another repository than the named one still goes first.
    expect(one('lib/a.ts', 'shop')).toMatchObject({
      findings: [{ repo: 'api', file: 'lib/a.ts' }],
    });
    expect(one('src/index')).toMatchObject({
      findings: [{ repo: 'shop', file: 'src/index.ts' }],
    });
  });

  it('cuts the text it could not place', () => {
    const r = find({ file: `x\n${'y'.repeat(5000)}` });
    if (!('failed' in r)) throw new Error('taken');
    expect(r.failed).toContain('finding 1 is: "x yyy');
    expect(r.failed.length).toBeLessThan(250);
  });

  it('only drops a note it cannot place', () => {
    for (const file of ['Login.tsx@12', 'src/other.ts', undefined])
      expect(find({ file, kind: 'note' })).toMatchObject({
        findings: [],
        dropped: { mustFix: 0, notes: 1 },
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
        at({ file: '/task/shop-api/src/other.ts' }),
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

  it('holds the question a person must answer, when there is one', () => {
    expect(read({})).not.toHaveProperty('question');
    for (const question of [null, '', 3])
      expect(read({ question })).not.toHaveProperty('question');
    expect(read({ question: ' Which\ntotal? ' })).toHaveProperty(
      'question',
      'Which total?',
    );
    expect(read({ question: ['Which total?', 'Why?'] })).toHaveProperty(
      'question',
      'Which total?',
    );
    expect(read({ question: 'x'.repeat(999) })).toHaveProperty(
      'question.length',
      BUILD_LIMITS.question,
    );
  });

  it.each([
    ['names no file', at({ file: undefined })],
    ['is only words', 'An empty basket throws.'],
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

describe('the report of a tidying up', () => {
  it('names a person’s files, and is nothing when it cannot be read', () => {
    const read = (r: unknown) =>
      readTidyReport(JSON.stringify(r), ['shop-api']);
    expect(read({ result: 'done', leftAlone: ['./notes.txt'] })).toEqual([
      { repo: 'shop-api', file: 'notes.txt' },
    ]);
    expect(read({ result: 'done' })).toEqual([]);
    expect(readTidyReport('', ['shop-api'])).toBeNull();
    expect(readTidyReport('Done!', ['shop-api'])).toBeNull();
  });
});

const IDEAS: BuildIdea[] = [
  { page: 'wiki/way-a.md', when: 'a', as: 'rule', ended: 0, good: 0 },
  { page: 'wiki/way-b.md', when: 'b', as: 'worked', ended: 6, good: 5 },
];
const took = (over: object) => {
  const r = readBuildReport(
    JSON.stringify({ ...aDone(), ...over }),
    aBuild().criteria,
    ['shop-api'],
    IDEAS,
  );
  if ('failed' in r || r.result !== 'done') throw new Error('Not taken.');
  return r;
};

describe('the evidence and the route', () => {
  it('keeps what was run only with what was seen', () => {
    const r = took({
      commands: undefined,
      evidence: [
        { ran: 'npm test', saw: 'All pass.' },
        { ran: 'npm run build' },
        'It works',
      ],
    });
    expect(r.evidence).toEqual([{ ran: 'npm test', saw: 'All pass.' }]);
    // What an older Shellie shows.
    expect(r.commands).toEqual(['npm test']);
  });
  it('is taken from a session that was asked for commands only', () => {
    expect(took({ evidence: undefined })).toMatchObject({
      commands: ['npm test'],
      evidence: [],
    });
  });
  it('knows a way by its name or its page, and no other way', () => {
    const { route } = took({
      route: [
        { did: 'A', idea: 'w2', instead: 'Shorter.' },
        { did: 'B', idea: '`way-a.md`' },
        { did: 'C', idea: 'W3' },
        'D',
        { idea: 'W1' },
      ],
    });
    expect(route).toEqual([
      { did: 'A', idea: 'wiki/way-b.md', instead: 'Shorter.' },
      { did: 'B', idea: 'wiki/way-a.md', instead: null },
      { did: 'C', idea: null, instead: null },
      { did: 'D', idea: null, instead: null },
    ]);
  });
  it('keeps the steps left out of a rule, not of an idea', () => {
    const { leftOut } = took({
      leftOut: [
        { idea: 'W1', step: 2, why: 'No screen here.' },
        { idea: 'W2', step: 1, why: 'Not needed.' },
        { idea: 'W1', step: 3 },
      ],
    });
    expect(leftOut).toEqual([
      { idea: 'wiki/way-a.md', step: 2, why: 'No screen here.' },
    ]);
  });
});

describe('the report of what is going on', () => {
  const read = (over: object) =>
    readUnderstanding(
      JSON.stringify({ ...FOUND, ...over }),
      ['shop-api'],
      IDEAS,
    );

  it('has the cause, what shows it, and a plan with its ideas', () => {
    expect(read({ plan: [{ do: 'Fix it.', idea: 'W2' }, 'Test it.'] })).toEqual(
      {
        result: 'understood',
        cause: FOUND.cause,
        saw: FOUND.saw,
        plan: [
          { do: 'Fix it.', idea: 'wiki/way-b.md' },
          { do: 'Test it.', idea: null },
        ],
      },
    );
  });
  it.each([
    [{ result: 'done' }, 'neither understood nor stuck'],
    [{ cause: ' ' }, 'does not say what you found'],
    [{ saw: [{ ran: 'npm test' }] }, 'does not say what you looked at'],
    [{ plan: [] }, 'has no plan'],
    [{ result: 'stuck' }, 'stuck without a reason'],
  ])('is refused when it says too little: %j', (over, why) => {
    expect(read(over)).toEqual({ failed: expect.stringContaining(why) });
  });
  it('may say that it cannot tell', () => {
    expect(
      read({ result: 'stuck', reason: 'No.', tried: 'All.' }),
    ).toMatchObject({
      result: 'stuck',
      reason: 'No.',
      tried: 'All.',
      question: null,
    });
  });
});

describe('what a person decided, as the builder writes it down', () => {
  const STEERED = {
    result: 'steered',
    direction: 'Use the old exporter.\nNo new columns.',
    plan: [{ do: 'Take it back.', idea: null }],
  };
  const read = (over: object = {}) =>
    readDirection(JSON.stringify({ ...STEERED, ...over }), []);

  it('has their direction, line by line, and the new plan', () => {
    expect(read()).toEqual(STEERED);
    expect(read({ direction: null })).toEqual({ ...STEERED, direction: null });
    expect(read({ direction: ' ' })).toMatchObject({ direction: null });
    const long = read({ direction: 'x'.repeat(700) });
    expect(long).toMatchObject({ direction: expect.stringMatching(/^x+…$/) });
    expect('direction' in long && long.direction).toHaveLength(600);
  });
  it('is cut at the end of a word when it is too long', () => {
    expect(read({ direction: 'exporter '.repeat(80) })).toMatchObject({
      direction: `${'exporter '.repeat(66).trim()}…`,
    });
    expect(read({ direction: `${'x'.repeat(598)}\nNo more.` })).toMatchObject({
      direction: `${'x'.repeat(598)}…`,
    });
  });
  it.each([
    [{ plan: undefined }, 'The report has no plan.'],
    [{ plan: [] }, 'The report has no plan.'],
    [
      { direction: undefined },
      'The report does not say what the person decided.',
    ],
    [{ result: 'done' }, 'The report says neither steered nor stuck.'],
    [{ result: 'stuck' }, 'The report says stuck without a reason.'],
  ])('is refused when it says too little: %j', (over, failed) => {
    expect(read(over)).toEqual({ failed });
  });
  it('may be a question', () => {
    expect(
      read({ result: 'stuck', reason: 'Two ways.', question: 'Which?' }),
    ).toMatchObject({ result: 'stuck', question: 'Which?' });
  });
});
