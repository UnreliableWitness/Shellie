import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSecrets } from '../brain/secrets';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { LINE_MAX } from './claudeTranscript';
import {
  WORK_DIGEST,
  claudeWorkTurns,
  maskFor,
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
  it('writes one line per turn', () => {
    const digest = workDigest(
      'Login',
      [[...three, agent('Sure.\n\nDone.'), ran('Bash: npm\n  test')]],
      same,
    );
    expect(digest).toContain('# Work: Login');
    expect(digest).toContain('**Developer:** one\n');
    expect(digest).toContain('**Claude:** Sure. Done.\n');
    expect(digest).toContain('**Ran:** Bash: npm test');
    expect(digest).not.toContain('## Session');
  });

  it('clips each kind of turn', () => {
    const long = 'a'.repeat(5_000);
    const digest = workDigest(
      't',
      [[dev(long), dev('2'), dev('3'), agent(long), ran(long)]],
      same,
    )!;
    const length = (start: string) =>
      digest.split('\n').find((l) => l.startsWith(start))!.length -
      start.length;
    expect(length('**Developer:** ')).toBe(WORK_DIGEST.developer);
    expect(length('**Claude:** ')).toBe(WORK_DIGEST.agent);
    expect(length('**Ran:** ')).toBe(WORK_DIGEST.ran);
  });

  it('leaves out sessions with fewer than 3 Developer turns; none left is null', () => {
    const two = [dev('short one'), dev('short two'), agent('ok'), ran('Edit')];
    expect(workDigest('t', [two], same)).toBeNull();
    expect(workDigest('t', [], same)).toBeNull();
    const digest = workDigest('t', [two, three, three], same)!;
    expect(digest).not.toContain('short');
    expect(digest).toContain('## Session 1');
    expect(digest).toContain('## Session 2');
    expect(digest).not.toContain('## Session 3');
  });

  it('over the max drops the oldest agent turns, then Ran lines, never a Developer turn', () => {
    const turns: WorkTurn[] = [];
    for (let i = 0; i < 100; i++)
      turns.push(
        dev(`ask-${i} ${'d'.repeat(370)}`),
        agent(`say-${i} ${'a'.repeat(600)}`),
        ran(`run-${i} ${'r'.repeat(300)}`),
      );
    const digest = workDigest('t', [turns], same)!;
    expect(digest.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    for (let i = 0; i < 100; i++) expect(digest).toContain(`ask-${i} `);
    // Every agent turn has to go before the first Ran line does.
    expect(digest).not.toContain('say-');
    expect(digest).not.toContain('run-0 ');
    expect(digest).toContain('run-99 ');
    expect(digest).toContain('_(left out: 1 turn)_');
    expect(digest).toContain('_(left out: 2 turns)_');
  });

  it('keeps the newest agent turns when dropping some is enough', () => {
    const turns: WorkTurn[] = [...three];
    for (let i = 0; i < 150; i++)
      turns.push(agent(`say-${i} ${'a'.repeat(600)}`));
    const digest = workDigest('t', [turns], same)!;
    expect(digest.length).toBeLessThanOrEqual(WORK_DIGEST.max);
    expect(digest).not.toContain('say-0 ');
    expect(digest).toContain('say-149 ');
    expect(digest.match(/_\(left out: \d+ turns\)_/g)).toHaveLength(1);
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
    const digest = workDigest('t', [await claudeWorkTurns(f)], maskFor(null))!;
    expect(digest).toContain('REDACTED');
    expect(digest).not.toContain('ghp_');
    expect(findSecrets(digest)).toEqual([]);
  });

  it('masks before it clips, so no half of a key or value is left', () => {
    const stored = LeakMatcher.from([
      { name: 'DB_PASSWORD', value: 'made-up-value-9137', env: 'test' },
    ]);
    const before = (length: number) => `${'x'.repeat(length - 11)} `;
    const digest = workDigest(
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
    )!;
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
  const digestOf = (...turns: WorkTurn[]) =>
    workDigest('t', [[...three, ...turns]], maskFor(null))!;

  it('takes out everything after a BEGIN without its END', () => {
    const digest = digestOf(
      ran(`Bash: cat <<EOF\n${begin}\nMIIEbodyMadeUp`),
      agent('kept after'),
    );
    expect(digest).toContain('**Ran:** Bash: cat <<EOF REDACTED\n');
    expect(digest).not.toContain('MIIE');
    expect(digest).toContain('**Claude:** kept after');
  });

  it('does so after a complete block too', () => {
    const digest = digestOf(
      dev(`${begin}\nMIIEfirst\n${end}\nthen ${begin}\nMIIEsecond`),
    );
    expect(digest).toContain('**Developer:** REDACTED then REDACTED');
    expect(digest).not.toContain('MIIE');
  });

  it('takes out a body that goes on in the next turn', () => {
    const digest = digestOf(
      dev(`${begin}\n${body('one')}`),
      dev(`${body('two')}\nMIIEtail==\n${end}`),
    );
    expect(digest).not.toContain('MIIE');
    expect(digest).toContain(`**Developer:** REDACTED ${end}`);
    expect(findSecrets(digest)).toEqual([]);
  });

  it('cuts only to the end of its line when clipping lost the END', () => {
    const certificate = `-----BEGIN CERTIFICATE-----\n${'short line\n'.repeat(300)}-----END CERTIFICATE-----`;
    const digest = digestOf(dev(certificate), agent('kept after'));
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
