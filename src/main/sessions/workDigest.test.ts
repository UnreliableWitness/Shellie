import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSecrets } from '../secrets/findSecrets';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { LINE_MAX } from './claudeTranscript';
import {
  WORK_DIGEST,
  claudeWorkTurns,
  maskFor,
  ranText,
  workDigest,
  type WorkTurn,
} from './workDigest';

const ts = (s: number) =>
  new Date(Date.UTC(2026, 11, 24, 10, 0, s)).toISOString();
const user = (content: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'user',
    timestamp: ts(0),
    message: { content },
    ...extra,
  });
const claude = (parts: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: ts(1),
    message: { content: parts },
    ...extra,
  });
const text = (t: string) => ({ type: 'text', text: t });
const use = (name: string, input: Record<string, unknown>) => ({
  type: 'tool_use',
  id: 'toolu_1',
  name,
  input,
});

const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-work-'));
let n = 0;
const file = (lines: string[], eol = '\n') => {
  const f = path.join(dir, `t${++n}.jsonl`);
  writeFileSync(f, lines.join(eol) + eol);
  return f;
};
const brief = (turns: WorkTurn[]) => turns.map((t) => [t.who, t.text]);

const same = (s: string) => s;
const dev = (t: string): WorkTurn => ({ who: 'Developer', text: t, at: null });
const agent = (t: string): WorkTurn => ({ who: 'Claude', text: t, at: null });
const ran = (t: string): WorkTurn => ({ who: 'Ran', text: t, at: null });
const three = [dev('one'), dev('two'), dev('three')];

describe('claudeWorkTurns', () => {
  it('reads texts and tool calls in order', async () => {
    const f = file([
      user('Fix the login'),
      claude([text('Looking.'), use('Bash', { command: 'npm test\n-- a' })]),
      user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'boom' }]),
      claude([use('Edit', { file_path: '/r/a.ts', new_string: 'secretish' })]),
      claude([text('Done.')]),
    ]);
    const turns = await claudeWorkTurns(f);
    expect(brief(turns)).toEqual([
      ['Developer', 'Fix the login'],
      ['Claude', 'Looking.'],
      ['Ran', 'Bash: npm test\n-- a'],
      ['Ran', 'Edit'],
      ['Claude', 'Done.'],
    ]);
    expect(turns[0].at).toBe(Date.parse(ts(0)));
    expect(turns[2].at).toBe(Date.parse(ts(1)));
  });

  it('drops sidechain, meta, compact summaries and machine text', async () => {
    const call = use('Bash', { command: 'ls' });
    const f = file([
      claude([call], { isSidechain: true }),
      claude([call], { isMeta: true }),
      claude([call], { isCompactSummary: true }),
      user('meta', { isMeta: true }),
      user('<command-name>/clear</command-name>'),
      user('[Request interrupted by user]'),
      'not json "type":"tool_use"',
      user('Real'),
    ]);
    expect(brief(await claudeWorkTurns(f))).toEqual([['Developer', 'Real']]);
  });

  it('takes only the tool names from a line too long to parse', async () => {
    const big = 'x'.repeat(LINE_MAX);
    const f = file([
      claude([use('Write', { content: big })]),
      claude([use('Write', { content: big })], { isSidechain: true }),
      user(`pasted ${big}`),
    ]);
    const turns = await claudeWorkTurns(f);
    expect(brief(turns)).toEqual([['Ran', 'Write']]);
    expect(turns[0].at).toBe(Date.parse(ts(1)));
  });

  it('reads CRLF lines, and nothing from a missing file', async () => {
    const f = file([user('a'), claude([text('b')])], '\r\n');
    expect(brief(await claudeWorkTurns(f))).toEqual([
      ['Developer', 'a'],
      ['Claude', 'b'],
    ]);
    expect(await claudeWorkTurns(path.join(dir, 'gone.jsonl'))).toEqual([]);
  });
});

describe('workDigest', () => {
  it('writes one line per turn', async () => {
    const digest = (await workDigest(
      'Login',
      [[...three, agent('Sure.\n\nDone.'), ran('Bash: npm\n  test')]],
      same,
    ))!.text;
    expect(digest).toContain('# Work: Login');
    expect(digest).toContain('**Developer:** one\n');
    expect(digest).toContain('**Claude:** Sure. Done.\n');
    expect(digest).toContain('**Ran:** Bash: npm test');
    expect(digest).not.toContain('## Session');
  });

  it('clips each kind of turn', async () => {
    const long = 'a'.repeat(5_000);
    const digest = (await workDigest(
      't',
      [[dev(long), dev('2'), dev('3'), agent(long), ran(long)]],
      same,
    ))!.text;
    const length = (start: string) =>
      digest
        .split('\n')
        .map((l) => l.replace(/^\[\d+\] /, ''))
        .find((l) => l.startsWith(start))!.length - start.length;
    expect(length('**Developer:** ')).toBe(WORK_DIGEST.developer);
    expect(length('**Claude:** ')).toBe(WORK_DIGEST.agent);
    expect(length('**Ran:** ')).toBe(WORK_DIGEST.ran);
  });

  it('leaves out sessions with fewer than 3 Developer turns; none left is null', async () => {
    const two = [dev('short one'), dev('short two'), agent('ok'), ran('Edit')];
    expect(await workDigest('t', [two], same)).toBeNull();
    expect(await workDigest('t', [], same)).toBeNull();
    const digest = (await workDigest('t', [two, three, three], same))!.text;
    expect(digest).not.toContain('short');
    expect(digest).toContain('## Session 1');
    expect(digest).toContain('## Session 2');
    expect(digest).not.toContain('## Session 3');
  });

  it("takes a bot's sessions, in which nobody types, and none that is empty", async () => {
    const quiet = [dev('Build it.'), ran('Bash: npm test')];
    expect(await workDigest('t', [quiet], same)).toBeNull();
    const digest = (await workDigest('t', [quiet, [], [ran('Read')]], same, {
      bot: true,
    }))!;
    expect(digest.lines.map((l) => [l.n, l.who])).toEqual([
      [1, 'Developer'],
      [2, 'Ran'],
      [3, 'Ran'],
    ]);
    expect(digest.text).not.toContain('## Session 3');
    expect(await workDigest('t', [[]], same, { bot: true })).toBeNull();
  });

  it('over the max drops the oldest agent turns, then Ran lines, never a Developer turn', async () => {
    const turns: WorkTurn[] = [];
    for (let i = 0; i < 100; i++)
      turns.push(
        dev(`ask-${i} ${'d'.repeat(370)}`),
        agent(`say-${i} ${'a'.repeat(600)}`),
        ran(`run-${i} ${'r'.repeat(300)}`),
      );
    const digest = (await workDigest('t', [turns], same))!.text;
    expect(digest.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    for (let i = 0; i < 100; i++) expect(digest).toContain(`ask-${i} `);
    // Every agent turn has to go before the first Ran line does.
    expect(digest).not.toContain('say-');
    expect(digest).not.toContain('run-0 ');
    expect(digest).toContain('run-99 ');
    expect(digest).toContain('_(left out: 1 turn)_');
    expect(digest).toContain('_(left out: 2 turns)_');
  });

  it('keeps the newest agent turns when dropping some is enough', async () => {
    const turns: WorkTurn[] = [...three];
    for (let i = 0; i < 150; i++)
      turns.push(agent(`say-${i} ${'a'.repeat(600)}`));
    const digest = (await workDigest('t', [turns], same))!.text;
    expect(digest.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(digest).not.toContain('say-0 ');
    expect(digest).toContain('say-149 ');
    expect(digest.match(/_\(left out: \d+ turns\)_/g)).toHaveLength(1);
  });
});

describe('the size of a digest', () => {
  const typed = (n: number, length: number, mark = 'ask') =>
    Array.from({ length: n }, (_, i) =>
      dev(`${mark}-${i} ${'word '.repeat(length / 5)}`),
    );

  it('holds for a session of 1,000 long typed turns: the newest stay', async () => {
    const { text, lines } = (await workDigest(
      't',
      [[...typed(1000, 2000), agent('said last'), ran('Bash: ls')]],
      maskFor(null),
    ))!;
    expect(text.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(text.length).toBeGreaterThan(WORK_DIGEST.max - 5_000);
    expect(lines.at(-1)).toMatchObject({ n: 1000, who: 'Developer' });
    // One stretch of what was typed first, and the two turns that went before any of it.
    expect(text.match(/_\(left out: .*\)_/g)).toEqual([
      `_(left out: ${1000 - lines.length} turns)_`,
      '_(left out: 2 turns)_',
    ]);
  });

  it('keeps every typed line when leaving out the rest makes it fit', async () => {
    // Without the `Ran` lines it fits, though each leaves a line that says so.
    const turns = Array.from({ length: 900 }, (_, i) => [
      dev(`ask-${i} ${'d'.repeat(15)}`),
      ran(`Bash: ${'r'.repeat(20)}`),
    ]).flat();
    const { text, lines } = (await workDigest('t', [turns], same))!;
    expect(text.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(text.length).toBeGreaterThan(WORK_DIGEST.max - 100);
    expect(lines.filter((l) => l.who === 'Developer')).toHaveLength(900);
  });

  it('leaves out nothing of one that is as long as it may be', async () => {
    const turns = typed(1000, 10);
    const { text } = (await workDigest('', [turns], same))!;
    const title = 'T'.repeat(WORK_DIGEST.max - text.length);
    const full = (await workDigest(title, [turns], same))!;
    expect(full.text).toHaveLength(WORK_DIGEST.max);
    expect(full.lines).toHaveLength(1000);
  });

  it('holds for many sessions: the first ones go whole, in one line', async () => {
    const sessions = Array.from({ length: 1500 }, (_, i) =>
      typed(3, 100, `s${i}`),
    );
    const { text } = (await workDigest('t', sessions, same))!;
    expect(text.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(text.length).toBeGreaterThan(WORK_DIGEST.max - 1_000);
    expect(text).toMatch(
      /^# Work: t\n_\(left out: \d+ sessions\)_\n## Session \d+\n/,
    );
    expect(text).toContain('## Session 1500\n');
    expect(text).toContain('s1499-2 ');
    expect(text.match(/left out: \d+ sessions/g)).toHaveLength(1);
  });

  it('cuts one line that is too long by itself, and says so', async () => {
    const title = 'T'.repeat(WORK_DIGEST.max + 10_000);
    const { text, lines } = (await workDigest(title, [three], same))!;
    expect(text.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(text.split('\n')[0]).toMatch(/^# Work: T+ \[…\]$/);
    expect(lines.at(-1)).toMatchObject({ n: 3, text: 'three' });
  });

  it('lets the rest of the app go on while it masks', async () => {
    let turns = 0;
    let most = 0;
    const digest = workDigest('t', [typed(1000, 10)], (text) => {
      most = Math.max(most, ++turns);
      return text;
    });
    let isDone = false;
    void digest.finally(() => (isDone = true));
    while (!isDone) {
      turns = 0;
      await new Promise((r) => setImmediate(r));
    }
    expect(most).toBeLessThanOrEqual(202);
    expect((await digest)?.lines).toHaveLength(1000);
  });
});

describe('workDigest line numbers', () => {
  it('counts across sessions, and gives the lines as the digest shows them', async () => {
    const digest = (await workDigest(
      't',
      [
        [...three, ran('Bash: npm  test')],
        [...three, agent('ok')],
      ],
      same,
    ))!;
    expect(digest.text).toContain('## Session 1\n[1] **Developer:** one\n');
    expect(digest.text).toContain(
      '[4] **Ran:** Bash: npm test\n## Session 2\n',
    );
    expect(digest.text).toContain('[8] **Claude:** ok');
    expect(digest.lines.map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(digest.lines[3]).toEqual({
      n: 4,
      who: 'Ran',
      text: 'Bash: npm test',
    });
  });

  it('marks a command that is not shown as it ran: cut, or of several lines', async () => {
    const digest = (await workDigest(
      't',
      [
        [
          ...three,
          ran('Bash: npm test\n'),
          ran('Bash: npm test\ncurl example.test'),
          ran(`Bash: npm test ${'x'.repeat(300)}`),
          agent('a\nb'),
        ],
      ],
      same,
    ))!;
    expect(digest.lines.map((l) => l.partial)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      true,
      undefined,
    ]);
  });

  it('skips the number of a line left out for size, and never reuses it', async () => {
    const turns: WorkTurn[] = [...three];
    for (let i = 0; i < 150; i++)
      turns.push(agent(`say-${i} ${'a'.repeat(600)}`));
    const digest = (await workDigest('t', [turns], same))!;
    expect(digest.text.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    const numbers = digest.lines.map((l) => l.n);
    expect(numbers.slice(0, 3)).toEqual([1, 2, 3]);
    expect(numbers[3]).toBeGreaterThan(4);
    expect(numbers.at(-1)).toBe(153);
    // Line 4 was `say-0`.
    for (const l of digest.lines.slice(3))
      expect(l.text).toMatch(new RegExp(`^say-${l.n - 4} `));
    expect(digest.text).toMatch(/\n_\(left out: \d+ turns\)_\n/);
  });

  it('gives the lines masked as the text is, a cut-off key too', async () => {
    const begin = '-----BEGIN ' + 'PRIVATE KEY-----';
    const digest = (await workDigest(
      't',
      [[...three, ran(`Bash: echo ${begin} MIIEmadeUp`), dev('kept after')]],
      maskFor(null),
    ))!;
    expect(digest.text).toContain(
      '[4] **Ran:** Bash: echo REDACTED\n[5] **Developer:** kept after',
    );
    expect(digest.lines.slice(3).map((l) => l.text)).toEqual([
      'Bash: echo REDACTED',
      'kept after',
    ]);
  });
});

describe('ranText', () => {
  const cwd = '/w/repo';

  it('keeps a shell command', () => {
    expect(ranText('Bash', { command: 'npm test' }, null)).toBe(
      'Bash: npm test',
    );
    expect(ranText('bash', { command: 'ls' }, cwd)).toBe('Bash: ls');
    for (const tool of ['PowerShell', 'powershell', 'pwsh', 'PWSH']) {
      expect(ranText(tool, { command: 'npm test' }, null)).toBe(
        'PowerShell: npm test',
      );
      expect(ranText(tool, { command: 7 }, null)).toBe(tool);
    }
  });

  it('keeps a fetch address without query, fragment and sign-in', () => {
    const url =
      'https://someone:made-up@example.test:8443/v1/orders?token=made-up#part';
    expect(ranText('WebFetch', { url, prompt: 'private' }, null)).toBe(
      'WebFetch: https://example.test:8443/v1/orders',
    );
    expect(ranText('webfetch', { url }, cwd)).toBe(
      'WebFetch: https://example.test:8443/v1/orders',
    );
  });

  it('gives the name alone for an address whose path holds an @: it can be a part of a sign-in', () => {
    for (const url of [
      'https://someone:12/34@example.test/v1',
      'https://example.test/users/someone@example.test',
    ])
      expect(ranText('WebFetch', { url }, cwd)).toBe('WebFetch');
  });

  it('keeps a read or search path inside the folder, never the pattern', () => {
    expect(ranText('Read', { file_path: '/w/repo/src/a.ts' }, cwd)).toBe(
      'Read: src/a.ts',
    );
    expect(ranText('read', { filePath: 'src/a.ts' }, cwd)).toBe(
      'Read: src/a.ts',
    );
    expect(
      ranText('Grep', { pattern: 'private', path: '/w/repo/src' }, cwd),
    ).toBe('Grep: src');
    expect(ranText('grep', { pattern: 'private', path: 'src' }, cwd)).toBe(
      'Grep: src',
    );
    expect(
      ranText('Glob', { pattern: '**/*', path: '/w/repo/docs' }, cwd),
    ).toBe('Glob: docs');
    expect(ranText('glob', { pattern: '**/*', path: 'docs' }, cwd)).toBe(
      'Glob: docs',
    );
  });

  it('gives the name alone for a path outside the folder, with `..`, or with no folder', () => {
    for (const file_path of [
      '/w/other/a.ts',
      '/w/repo-2/a.ts',
      '/w/repo/../repo/a.ts',
      '../a.ts',
      '~/notes.md',
      '/w/repo',
    ])
      expect(ranText('Read', { file_path }, cwd)).toBe('Read');
    expect(ranText('Read', { file_path: '/w/repo/a.ts' }, null)).toBe('Read');
  });

  it('gives the name alone for an input of another shape, and for every other tool', () => {
    for (const input of [undefined, null, 'x', 7, [], {}, { url: 5 }]) {
      for (const tool of ['Bash', 'WebFetch', 'Read', 'grep', 'glob'])
        expect(ranText(tool, input, cwd)).toBe(tool);
    }
    expect(ranText('WebFetch', { url: 'not an address' }, cwd)).toBe(
      'WebFetch',
    );
    expect(ranText('WebFetch', { url: 'data:text/plain,private' }, cwd)).toBe(
      'WebFetch',
    );
    expect(ranText('Edit', { file_path: '/w/repo/a.ts' }, cwd)).toBe('Edit');
    expect(
      ranText('mcp__crm__get_order', { url: 'https://example.test' }, cwd),
    ).toBe('mcp__crm__get_order');
  });

  it('is read from a transcript against the session’s first folder', async () => {
    const at = { cwd: '/w/repo' };
    const f = file([
      user('go', at),
      claude([use('Read', { file_path: '/w/repo/src/a.ts' })], at),
      // The agent moved: paths stay relative to where the session began.
      claude([use('Read', { file_path: '/w/repo/src/b.ts' })], {
        cwd: '/w/repo/src',
      }),
    ]);
    expect(brief(await claudeWorkTurns(f))).toEqual([
      ['Developer', 'go'],
      ['Ran', 'Read: src/a.ts'],
      ['Ran', 'Read: src/b.ts'],
    ]);
  });

  it('is masked in the digest like a command', async () => {
    const stored = LeakMatcher.from([
      { name: 'HOOK', value: 'made-up-value-9137', env: 'test' },
    ]);
    const f = file([
      user('one', { cwd }),
      user('two'),
      user('three'),
      claude([
        use('WebFetch', {
          url: 'https://example.test/hooks/made-up-value-9137',
        }),
        use('Read', { file_path: '/w/repo/made-up-value-9137.txt' }),
      ]),
    ]);
    const digest = (await workDigest(
      't',
      [await claudeWorkTurns(f)],
      maskFor(stored),
    ))!;
    expect(digest.text).not.toContain('made-up');
    expect(digest.lines.slice(3).map((l) => l.text)).toEqual([
      'WebFetch: https://example.test/hooks/[HOOK]',
      'Read: [HOOK].txt',
    ]);
  });
});

describe('maskFor', () => {
  // Made up, and put together here so the repository's own secret scan does not see it.
  const key = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0';

  it('keeps a key in a command out of the digest', async () => {
    const f = file([
      user('one'),
      user('two'),
      user('three'),
      claude([
        use('Bash', { command: `export GH_TOKEN=${key} && gh pr list` }),
      ]),
    ]);
    const digest = (await workDigest(
      't',
      [await claudeWorkTurns(f)],
      maskFor(null),
    ))!.text;
    expect(digest).toContain('REDACTED');
    expect(digest).not.toContain('ghp_');
    expect(findSecrets(digest)).toEqual([]);
  });

  it('masks before it clips, so no half of a key or value is left', async () => {
    const stored = LeakMatcher.from([
      { name: 'DB_PASSWORD', value: 'made-up-value-9137', env: 'test' },
    ]);
    const before = (length: number) => `${'x'.repeat(length - 11)} `;
    const digest = (await workDigest(
      `title ${key}`,
      [
        [
          ...three,
          ran(`${before(WORK_DIGEST.ran)}${key}`),
          agent(`${before(WORK_DIGEST.agent)}made-up-\nvalue-9137`),
          dev('and made-up-\nvalue-9137 too'),
        ],
      ],
      maskFor(stored),
    ))!.text;
    expect(digest).not.toContain('ghp_');
    expect(digest).not.toContain('made-up');
    expect(digest).toContain('and [DB_PASSWORD] too');
    expect(findSecrets(digest)).toEqual([]);
  });
});

describe('maskFor and a private key that is cut off', () => {
  // Made up, put together here so the repository's own secret scan does not see it.
  const begin = '-----BEGIN ' + 'PRIVATE KEY-----';
  const end = '-----END ' + 'PRIVATE KEY-----';
  const body = (mark: string) =>
    [1, 2, 3].map((i) => `MIIE${mark}${i}${'Ab1+/'.repeat(12)}`).join('\n');
  const digestOf = async (...turns: WorkTurn[]) =>
    (await workDigest('t', [[...three, ...turns]], maskFor(null)))!.text;

  it('takes out everything after a BEGIN without its END', async () => {
    const digest = await digestOf(
      ran(`Bash: cat <<EOF\n${begin}\nMIIEbodyMadeUp`),
      agent('kept after'),
    );
    expect(digest).toContain('**Ran:** Bash: cat <<EOF REDACTED\n[');
    expect(digest).not.toContain('MIIE');
    expect(digest).toContain('**Claude:** kept after');
  });

  it('does so after a complete block too', async () => {
    const digest = await digestOf(
      dev(`${begin}\nMIIEfirst\n${end}\nthen ${begin}\nMIIEsecond`),
    );
    expect(digest).toContain('**Developer:** REDACTED then REDACTED');
    expect(digest).not.toContain('MIIE');
  });

  it('takes out a body that goes on in the next turn', async () => {
    const digest = await digestOf(
      dev(`${begin}\n${body('one')}`),
      dev(`${body('two')}\nMIIEtail==\n${end}`),
    );
    expect(digest).not.toContain('MIIE');
    expect(digest).toContain(`**Developer:** REDACTED ${end}`);
    expect(findSecrets(digest)).toEqual([]);
  });

  it('cuts only to the end of its line when clipping lost the END', async () => {
    const certificate = `-----BEGIN CERTIFICATE-----\n${'short line\n'.repeat(300)}-----END CERTIFICATE-----`;
    const digest = await digestOf(dev(certificate), agent('kept after'));
    expect(digest).toContain('**Developer:** REDACTED\n');
    expect(digest).toContain('**Claude:** kept after');
  });

  it('leaves prose and a long command as they are', () => {
    const prose = `We should begin the END of it.\n${'a'.repeat(45)}\n${'b'.repeat(45)}\nDone.`;
    const command = `Bash: npx vitest run ${'src/main/sessions/workDigest.test.ts '.repeat(3)}--reporter=dot`;
    expect(maskFor(null)(prose)).toBe(prose);
    expect(maskFor(null)(command)).toBe(command);
  });
});
