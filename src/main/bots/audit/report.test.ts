import { describe, expect, it } from 'vitest';
import type { Finding } from '../../../shared/botAudit';
import { checkLook, checkPlan, checkSecond, hideSecrets } from './report';

const world = {
  repos: ['shop-api', 'billing'],
  hasFolder: (repo: string, folder: string) =>
    ['shop-api', 'billing'].includes(repo) &&
    ['', 'src', 'src/orders', 'src/admin'].includes(folder),
  hasPage: (p: string) => p === 'wiki/orders.md',
  fileLines: (repo: string, file: string) =>
    repo === 'shop-api' && /^src\/[a-z]+\.ts$/.test(file) ? 100 : null,
};

/** `value`, 100 000 levels down. */
const deep = (value: string) => {
  let v: unknown = value;
  for (let i = 0; i < 100_000; i += 1) v = i % 2 ? [v] : { v };
  return v;
};

const part = (more: Record<string, unknown> = {}) => ({
  name: 'Orders and export',
  repo: 'shop-api',
  folders: ['src/orders'],
  weight: 'high',
  why: 'Holds customer data.',
  ...more,
});
const plan = (parts: unknown[]) => {
  const r = checkPlan({ parts }, world);
  if ('failed' in r) throw new Error(r.failed);
  return r;
};

const found = (more: Record<string, unknown> = {}) => ({
  title: 'Anyone can read every order',
  severity: 'high',
  repo: 'shop-api',
  file: 'src/export.ts',
  line: 41,
  wrong: 'The export does not ask who you are.',
  fix: 'Ask who you are first.',
  ...more,
});
const known = (more: Partial<Finding> = {}): Finding => ({
  id: 'a1',
  title: 'Old one',
  severity: 'medium',
  repo: 'shop-api',
  file: 'src/export.ts',
  line: 41,
  wrong: 'It was wrong.',
  fix: 'Fix it.',
  state: 'open',
  foundAt: '2026-12-01T00:00:00.000Z',
  seenAt: '2026-12-01T00:00:00.000Z',
  ...more,
});
const look = (
  raw: Record<string, unknown>,
  before: Finding[] = [],
  others: Finding[] = [],
) => {
  const r = checkLook({ findings: [], ...raw }, world, before, others);
  if ('failed' in r) throw new Error(r.failed);
  return r;
};

describe('hiding secrets', () => {
  it('takes every secret out of a text', () => {
    expect(hideSecrets('a password=Zx81!kjh7 and again Zx81!kjh7')).toBe(
      'a password=[secret taken out] and again [secret taken out]',
    );
    expect(hideSecrets('nothing here')).toBe('nothing here');
  });
});

describe('checking a plan', () => {
  it('passes a plan of parts that are there', () => {
    expect(plan([part()])).toEqual({ parts: [part()], dropped: 0 });
  });
  it('fails a report without a list of parts, or with no usable part', () => {
    for (const raw of [
      null,
      {},
      { parts: 'x' },
      { parts: [] },
      { parts: [part({ folders: [] })] },
    ])
      expect(checkPlan(raw, world)).toHaveProperty('failed');
  });
  it('spells folders as git does', () => {
    const [p] = plan([
      part({
        folders: [
          'repos/shop-api/src/orders/',
          './src\\admin',
          'src//',
          'repos\\shop-api',
        ],
      }),
    ]).parts;
    expect(p.folders).toEqual(['src/orders', 'src/admin', 'src', '']);
    expect(plan([part({ folders: ['.'] })]).parts[0].folders).toEqual(['']);
  });
  it('drops a folder that is not there, one that climbs out, and a part without folders', () => {
    const r = plan([
      part({ folders: ['src/orders', 'src/made-up', 'src/../src'] }),
      part({ name: 'Empty', folders: [] }),
      part({ name: 'Gone', folders: ['nowhere'] }),
      part({ name: 'Elsewhere', repo: 'other', folders: ['src'] }),
      part({ name: ' ' }),
      'not a part',
    ]);
    expect(r.parts.map((p) => p.folders)).toEqual([['src/orders']]);
    expect(r.dropped).toBe(7);
  });
  it('gives a folder named by two parts to the first, in each repo', () => {
    const r = plan([
      part({ weight: 'low' }),
      part({ name: 'Admin', folders: ['src/orders', 'src/admin'] }),
      part({ name: 'Billing', repo: 'billing' }),
    ]);
    expect(Object.fromEntries(r.parts.map((p) => [p.name, p.folders]))).toEqual(
      {
        'Orders and export': ['src/orders'],
        Admin: ['src/admin'],
        Billing: ['src/orders'],
      },
    );
  });
  it('keeps 30 parts, the serious ones first and else in the agent’s order', () => {
    const folders = Array.from({ length: 31 }, (_, i) => `f${i}`);
    const r = checkPlan(
      {
        parts: folders.map((f, i) =>
          part({
            name: f,
            folders: [f],
            weight: i === 0 ? 'low' : i === 30 ? 'high' : 'whatever',
          }),
        ),
      },
      { repos: ['shop-api'], hasFolder: () => true },
    );
    if ('failed' in r) throw new Error(r.failed);
    expect(r.parts.map((p) => p.name)).toEqual([
      'f30',
      ...folders.slice(1, 30),
    ]);
    expect(r.parts[1].weight).toBe('normal');
    expect(r.dropped).toBe(0);
  });
  it('reads a repository written as a path', () => {
    for (const repo of ['repos/shop-api', 'shop-api/', './repos\\shop-api/'])
      expect(plan([part({ repo })]).parts[0].repo).toBe('shop-api');
  });
  it('refuses a folder of only slashes: that is not the whole repository', () => {
    const r = plan([part({ folders: ['/', '///', './/', 'src'] })]);
    expect(r.parts[0].folders).toEqual(['src']);
    expect(r.dropped).toBe(3);
  });
  it('reads a report nested very deep', () => {
    expect(plan([part({ extra: deep('password=Zx81!kjh7') })]).dropped).toBe(0);
    expect(
      plan([part({ name: 'Zx81!kjh7', x: deep('password=Zx81!kjh7') })])
        .parts[0].name,
    ).toBe('[secret taken out]');
  });
  it('masks a value in every part, once any text of the plan shows it', () => {
    const [p] = plan([
      part({ name: 'Uses Zx81!kjh7' }),
      part({ repo: 'other', why: 'password=Zx81!kjh7' }),
    ]).parts;
    expect(p.name).toBe('Uses [secret taken out]');
  });
  it('masks secrets and cuts long names and reasons', () => {
    const [p] = plan([
      part({
        name: 'n'.repeat(80),
        why: `password=Zx81!kjh7 ${'w'.repeat(300)}`,
      }),
    ]).parts;
    expect(p.name).toHaveLength(60);
    expect(p.why).toHaveLength(200);
    expect(p.why).not.toContain('Zx81!kjh7');
  });
});

describe('checking a look', () => {
  it('passes a finding that points at something real', () => {
    const f = found({ page: 'wiki/orders.md' });
    expect(look({ findings: [f], pages: ['wiki/orders.md'] })).toEqual({
      findings: [f],
      known: [],
      pages: ['wiki/orders.md'],
      more: false,
      dropped: 0,
      taken: 0,
    });
  });
  it('fails without a list of findings; an empty one is fine', () => {
    for (const raw of [null, {}, { findings: {} }])
      expect(checkLook(raw, world, [], [])).toHaveProperty('failed');
    expect(look({})).toEqual({
      findings: [],
      known: [],
      pages: [],
      more: false,
      dropped: 0,
      taken: 0,
    });
  });
  it('spells files and pages as git does', () => {
    const r = look({
      findings: [found({ file: 'repos\\shop-api\\src\\export.ts' })],
      pages: ['./brain\\wiki\\orders.md', 'wiki/orders.md'],
    });
    expect(r.findings[0].file).toBe('src/export.ts');
    expect(r.pages).toEqual(['wiki/orders.md']);
    expect(r.dropped).toBe(0);
  });
  it('drops a finding whose repo, file or line is not there', () => {
    const r = look({
      findings: [
        found({ repo: 'other' }),
        found({ file: 'src/none.js' }),
        found({ file: '../shop-api/src/export.ts' }),
        found({ line: 101 }),
        found({ line: 0 }),
        found({ line: 4.5 }),
        found({ line: '41' }),
        'not a finding',
      ],
    });
    expect(r.findings).toEqual([]);
    expect(r.dropped).toBe(8);
  });
  it('drops a finding without a title, what is wrong or a fix', () => {
    const r = look({
      findings: [
        found({ title: '' }),
        found({ wrong: 7 }),
        found({ fix: undefined }),
      ],
    });
    expect(r.findings).toEqual([]);
    expect(r.dropped).toBe(3);
  });
  it('drops a new finding in a part that is left out, and not one that is known there', () => {
    const isLeftOut = (at: { file: string }) => at.file === 'src/left.ts';
    const findings = [found({ file: 'src/left.ts' }), found()];
    const check = (others: Finding[]) =>
      checkLook({ findings }, world, [], others, isLeftOut);
    expect(check([])).toMatchObject({
      findings: [{ file: 'src/export.ts' }],
      dropped: 1,
      taken: 0,
    });
    expect(check([known({ file: 'src/left.ts' })])).toMatchObject({
      dropped: 0,
      taken: 1,
    });
  });
  it('reads a repository’s name of any length in no time', () => {
    const start = performance.now();
    const repo = `${'/'.repeat(200_000)}x`;
    expect(look({ findings: [found({ repo })] }).dropped).toBe(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it('drops only the page when the page is not there', () => {
    const r = look({
      findings: [found({ page: 'wiki/made-up.md' })],
      pages: ['wiki/made-up.md'],
    });
    expect(r.findings[0]).not.toHaveProperty('page');
    expect(r.pages).toEqual([]);
    expect(r.dropped).toBe(1);
  });
  it('takes an unknown severity as medium', () => {
    expect(
      look({ findings: [found({ severity: 'critical' })] }).findings[0]
        .severity,
    ).toBe('medium');
  });
  it('keeps no trace of a secret, also when it would be cut in two', () => {
    const secret = 'password=Zx81!kjh7';
    const r = look(
      {
        findings: [
          found({
            title: `${'t'.repeat(84)} ${secret}`,
            wrong: `${'w'.repeat(884)} ${secret}`,
            fix: `${secret} ${'f'.repeat(600)}`,
          }),
        ],
        known: [{ id: 'a1', still: false, why: `${secret} went.` }],
      },
      [known({ line: 90 })],
    );
    expect(JSON.stringify(r)).not.toContain('Zx81');
    expect(r.findings[0].title.length).toBeLessThanOrEqual(100);
    expect(r.findings[0].wrong.length).toBeLessThanOrEqual(900);
    expect(r.findings[0].fix).toHaveLength(500);
    expect(r.known[0].why).toBe('password=[secret taken out] went.');
  });
  it('masks a value wherever it stands, once any text of the report shows it', () => {
    const r = look(
      {
        findings: [
          found({ title: 'The word Zx81!kjh7 is in the file' }),
          found({ line: 60, fix: 'Change prefixZx81!kjh7suffix.' }),
          // Dropped for its file, and still the one that shows what the value is.
          found({ file: 'src/none.js', wrong: 'password=Zx81!kjh7' }),
        ],
        known: [{ id: 'a1', still: false, why: 'Zx81!kjh7 went.' }],
      },
      [known({ line: 90 })],
    );
    expect(r.findings).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain('Zx81');
    expect(r.findings[0].title).toBe(
      'The word [secret taken out] is in the file',
    );
    expect(r.findings[1].fix).toBe('Change prefix[secret taken out]suffix.');
    expect(r.known[0].why).toBe('[secret taken out] went.');
  });
  it('leaves nothing behind of a value that holds another', () => {
    const r = look({
      findings: [
        found({
          title: 'Zx81!kjh7 and Zx81!kjh7-Qm42',
          wrong: 'password=Zx81!kjh7',
          fix: 'Remove password=Zx81!kjh7-Qm42',
        }),
      ],
    });
    expect(r.findings[0].title).toBe(
      '[secret taken out] and [secret taken out]',
    );
    expect(JSON.stringify(r)).not.toMatch(/Zx81|Qm42/);
  });
  it('shares a value without the punctuation around it', () => {
    for (const [shows, title] of [
      ['It sets password=Zx81!kjh7.', 'Zx81!kjh7'],
      ['It sets (password=Zx81!kjh7):', 'Zx81!kjh7'],
      ['password=(Zx81!kjh7', 'Zx81!kjh7'],
      // Six left is still shared.
      ['http://a:ab-12x.@host', 'ab-12x'],
    ]) {
      const r = look({
        findings: [found({ title: `${title} is in the code`, wrong: shows })],
      });
      expect(r.findings[0].title).toBe('[secret taken out] is in the code');
    }
  });
  it('does not share what is under six characters without its punctuation', () => {
    const r = look({
      findings: [
        found({ title: 'ab-12 stays', wrong: 'http://a:ab-12.@host' }),
      ],
    });
    expect(r.findings[0].title).toBe('ab-12 stays');
  });
  describe('a text that is too long', () => {
    const wrong = (text: string) =>
      look({ findings: [found({ wrong: text })] }).findings[0].wrong;

    it('ends with its last whole sentence, and shows that more was there', () => {
      const first = `${'a'.repeat(500)} (it is so!)`;
      expect(wrong(`${first} ${'b'.repeat(500)}.`)).toBe(`${first} …`);
      const fix = `${'f'.repeat(300)}. ${'g'.repeat(300)}`;
      expect(look({ findings: [found({ fix })] }).findings[0].fix).toBe(
        `${'f'.repeat(300)}. …`,
      );
    });

    it('stays as it is when it fits, and is never longer than the room there is', () => {
      const whole = `${'e'.repeat(899)}.`;
      expect(wrong(whole)).toBe(whole);
      const edge = `${'e'.repeat(897)}.`;
      expect(wrong(`${edge} More.`)).toBe(`${edge} …`);
      expect(wrong(`${'e'.repeat(898)}. More.`)).toHaveLength(900);
    });

    it('is cut anywhere when only a short start is a sentence', () => {
      // A dot inside a name ends none.
      const kept = wrong(`Short. ${'c'.repeat(700)}.ts ${'d'.repeat(400)}`);
      expect(kept).toHaveLength(900);
      expect(kept.endsWith('d…')).toBe(true);
    });

    it.each(['e.g.', '(i.e.', 'z.B.', 'etc.', 'approx.', 'Dr.'])(
      'does not end at "%s"',
      (short) => {
        const first = `${'a'.repeat(500)}.`;
        expect(wrong(`${first} Then ${short} ${'b'.repeat(500)}.`)).toBe(
          `${first} …`,
        );
      },
    );
  });

  it('masks a bare repeat of a value in the same single text', () => {
    expect(
      hideSecrets('password=Zx81!kjh7. Then Zx81!kjh7 again'),
    ).not.toContain('Zx81');
  });
  it('reads a report nested very deep', () => {
    const r = look({
      findings: [found({ title: 'Zx81!kjh7' })],
      extra: deep('password=Zx81!kjh7'),
    });
    expect(r.findings[0].title).toBe('[secret taken out]');
  });
  it('reads a repository written as a path', () => {
    const r = look({ findings: [found({ repo: 'repos/shop-api/' })] });
    expect(r.findings[0].repo).toBe('shop-api');
  });
  it('gives a finding to the nearest known one', () => {
    const r = look({ findings: [found({ line: 44 })] }, [
      known({ id: 'far', line: 41 }),
      known({ id: 'near', line: 45 }),
    ]);
    expect(r.known.map((k) => k.id)).toEqual(['near']);
  });
  it('keeps the most serious five and says there is more', () => {
    const severities = ['low', 'medium', 'low', 'medium', 'low', 'high'];
    const r = look({
      findings: severities.map((severity, i) =>
        found({ severity, line: 10 * (i + 1) }),
      ),
    });
    expect(r.findings.map((f) => f.line)).toEqual([60, 20, 40, 10, 30]);
    expect(r.more).toBe(true);
    expect(r.dropped).toBe(0);
  });
  it('takes the agent’s word that there is more', () => {
    expect(look({ more: true }).more).toBe(true);
  });
  it('makes one of two new findings at the same place', () => {
    const r = look({
      findings: [
        found({ severity: 'low', line: 41 }),
        found({ severity: 'high', line: 44 }),
        found({ line: 48 }),
        found({ file: 'src/other.ts', line: 44 }),
      ],
    });
    expect(r.findings.map((f) => [f.file, f.line])).toEqual([
      ['src/export.ts', 44],
      ['src/export.ts', 48],
      ['src/other.ts', 44],
    ]);
    expect(r.dropped).toBe(0);
  });
  it('knows a finding again at most 3 lines away, open or fine', () => {
    for (const state of ['open', 'fine'] as const) {
      const r = look({ findings: [found({ line: 44 })] }, [known({ state })]);
      expect(r.findings).toEqual([]);
      expect(r.known).toEqual([{ id: 'a1', still: true, why: '' }]);
      expect(r.dropped).toBe(0);
      expect(r.taken).toBe(1);
    }
    expect(
      look({ findings: [found({ line: 45 })] }, [known()]).findings,
    ).toHaveLength(1);
  });
  it('keeps a new finding beside one the agent answered for, whatever it said of that one', () => {
    for (const answer of [
      { id: 'a1', still: true },
      { id: 'a1', still: false, why: 'Closed.' },
      { id: 'a1', still: true, fits: false, why: 'Now public.' },
    ]) {
      const r = look({ findings: [found()], known: [answer] }, [
        known({ state: 'fine' }),
      ]);
      expect(r.findings).toHaveLength(1);
      expect(r.known).toEqual([{ why: '', ...answer }]);
      expect(r.taken).toBe(0);
    }
  });
  it('takes two new ones for the one nothing was said of', () => {
    const r = look({ findings: [found({ line: 40 }), found({ line: 44 })] }, [
      known(),
    ]);
    expect(r.findings).toEqual([]);
    expect(r.known).toEqual([{ id: 'a1', still: true, why: '' }]);
    expect(r.taken).toBe(2);
  });
  it('takes a new one for an open finding of another part, and says nothing of that one', () => {
    const r = look({ findings: [found({ line: 44 })] }, [], [known()]);
    expect(r).toMatchObject({ findings: [], known: [], taken: 1 });
  });
  it('rests on the page of each finding, also one that was taken', () => {
    const page = 'wiki/orders.md';
    expect(look({ findings: [found({ page })] }).pages).toEqual([page]);
    expect(look({ findings: [found({ page })] }, [known()]).pages).toEqual([
      page,
    ]);
  });
  it('gives the line where a known finding is now, when it is one', () => {
    const lineOf = (line: unknown, more: Partial<Finding> = {}) =>
      look({ known: [{ id: 'a1', still: true, line }] }, [known(more)])
        .known[0];
    expect(lineOf(77)).toEqual({ id: 'a1', still: true, line: 77, why: '' });
    for (const line of [0, 101, 4.5, '77', null])
      expect(lineOf(line)).not.toHaveProperty('line');
    expect(lineOf(7, { file: 'src/gone.js' })).not.toHaveProperty('line');
  });
  it('takes what is said of known findings only for the ids it gave', () => {
    const r = look(
      {
        known: [
          { id: 'a1', still: false, why: 'The check is there now.' },
          { id: 'zz', still: false, why: 'x' },
          { id: 'a1', still: true, why: 'twice' },
        ],
      },
      [known()],
    );
    expect(r.known).toEqual([
      { id: 'a1', still: false, why: 'The check is there now.' },
    ]);
  });
  it('does not take “gone” or “no longer fits” without a why', () => {
    const r = look({ known: [{ id: 'a1', still: false, fits: false }] }, [
      known({ state: 'fine' }),
    ]);
    expect(r.known).toEqual([{ id: 'a1', still: true, fits: true, why: '' }]);
  });
});

describe('checking the second read', () => {
  it('says for each finding whether it stands; one not mentioned does not', () => {
    expect(
      checkSecond(
        {
          checks: [
            { n: 3, stands: true, why: 'x' },
            { n: 1, stands: false },
            { n: 2, stands: 'true' },
            { n: 9, stands: true },
          ],
        },
        4,
      ),
    ).toEqual({ stands: [false, false, true, false] });
  });
  it('fails without a list', () => {
    for (const raw of [null, {}, { checks: 'all fine' }])
      expect(checkSecond(raw, 2)).toHaveProperty('failed');
  });
  it('fails when no entry says anything of any finding', () => {
    for (const checks of [
      [],
      ['fine'],
      [{ n: '1', stands: false }],
      [{ n: 1.5, stands: false }],
      [{ n: 0, stands: false }],
      [{ n: 3, stands: false }],
      [{ n: 1, stands: 'no' }, { n: 2 }],
    ])
      expect(checkSecond({ checks }, 2)).toHaveProperty('failed');
    expect(checkSecond({ checks: [{ n: 2, stands: false }] }, 2)).toEqual({
      stands: [false, false],
    });
    expect(checkSecond({ checks: [] }, 0)).toEqual({ stands: [] });
  });
});
