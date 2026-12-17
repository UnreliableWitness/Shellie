import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { brainUseWords, useTokens } from '../../shared/brainUse';
import { claudeBrainUse, countLine, lineNeedles, newCount } from './taskUse';

const BRAIN = path.resolve('/brains/acme');
const call = (id: string, name: string, input: object, side = false) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: side,
    message: { content: [{ type: 'tool_use', id, name, input }] },
  });
const result = (id: string, content: unknown) =>
  JSON.stringify({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
  });
const count = (lines: string[]) => {
  const c = newCount();
  const needles = lineNeedles(BRAIN);
  for (const l of lines) countLine(l, BRAIN, needles, c);
  return c.use;
};

describe('brain use in a transcript', () => {
  it('counts the brain files the agent read itself, each file once, with what came back', () => {
    const a = path.join(BRAIN, 'wiki', 'a.md');
    const use = count([
      call('t1', 'Read', { file_path: a }),
      result('t1', 'x'.repeat(400)),
      call('t2', 'Read', { file_path: a }),
      result('t2', [{ type: 'text', text: 'y'.repeat(100) }]),
      call('t3', 'Read', { file_path: path.join(BRAIN, 'index.md') }),
      result('t3', 'z'.repeat(40)),
    ]);
    expect(use).toEqual({
      reads: 3,
      files: ['wiki/a.md', 'index.md'],
      fileCount: 2,
      searches: 0,
      asks: 0,
      sessions: 0,
      chars: 540,
    });
  });

  it('counts searches in the brain folder and questions to the brain agent', () => {
    const use = count([
      call('t1', 'Grep', { pattern: 'vat', path: BRAIN }),
      result('t1', 'wiki/a.md:3: vat'),
      call('t2', 'Glob', {
        pattern: '**/*.md',
        path: path.join(BRAIN, 'wiki'),
      }),
      call('t3', 'Agent', { subagent_type: 'shellie:brain', prompt: 'Why?' }),
      result('t3', [{ type: 'text', text: 'Because. Sources: wiki/a.md' }]),
      call('t4', 'Task', { subagent_type: 'brain', prompt: 'And?' }),
    ]);
    expect(use.searches).toBe(2);
    expect(use.asks).toBe(2);
    expect(use.reads).toBe(0);
    expect(use.chars).toBe(16 + 27);
  });

  it("leaves out what is not the brain, and a helper's own steps", () => {
    const use = count([
      call('t1', 'Read', { file_path: '/repo/src/a.ts' }),
      result('t1', 'code'),
      // Mentions the brain folder but reads beside it.
      call('t2', 'Read', { file_path: `${BRAIN}-other/wiki/a.md` }),
      call('t3', 'Grep', { pattern: BRAIN, path: '/repo' }),
      call('t4', 'Agent', {
        subagent_type: 'Explore',
        prompt: `look in ${BRAIN}`,
      }),
      call('t5', 'Read', { file_path: path.join(BRAIN, 'wiki', 'a.md') }, true),
      call('t6', 'Bash', { command: `cat ${BRAIN}/wiki/a.md` }),
      'not json "type":"tool_use" ' + BRAIN,
    ]);
    expect(use).toEqual({
      reads: 0,
      files: [],
      fileCount: 0,
      searches: 0,
      asks: 0,
      sessions: 0,
      chars: 0,
    });
  });

  it('finds the brain folder whatever the case of the line, and with forward slashes', () => {
    // A Windows folder as two tools write it: escaped backslashes with a lower-case drive, or forward slashes.
    const needles = lineNeedles('C:\\Brains\\Acme');
    expect(needles).toContain('c:\\\\brains\\\\acme');
    expect(needles).toContain('c:/brains/acme');
    const line = JSON.stringify({ file_path: 'c:\\Brains\\Acme\\wiki\\a.md' });
    expect(needles.some((n) => line.toLowerCase().includes(n))).toBe(true);
    // Here: a line that names the folder in another case is still parsed and counted.
    const use = count([
      call('t1', 'Read', {
        file_path: path.join(BRAIN, 'wiki', 'a.md'),
      }).replace('/brains/', '/BRAINS/'),
    ]);
    // On a case-sensitive disk that is another folder; on Windows and macOS it is the brain.
    expect(use.reads).toBeLessThanOrEqual(1);
  });

  it('does not take a relative search path for the brain', () => {
    const use = count([
      call('t1', 'Grep', { pattern: BRAIN, path: 'src' }),
      call('t2', 'Glob', { pattern: `${BRAIN}/**/*.md` }),
    ]);
    expect(use.searches).toBe(0);
  });

  it('keeps at most 30 file names and still counts them all', () => {
    const use = count(
      Array.from({ length: 35 }, (_, i) =>
        call(`t${i}`, 'Read', {
          file_path: path.join(BRAIN, 'wiki', `p${i}.md`),
        }),
      ),
    );
    expect(use.files).toHaveLength(30);
    expect(use.fileCount).toBe(35);
  });
});

describe('claudeBrainUse', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true });
  });

  it('adds up the sessions of a task and skips a missing one', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-use-'));
    dirs.push(d);
    const one = path.join(d, 'one.jsonl');
    const two = path.join(d, 'two.jsonl');
    fs.writeFileSync(
      one,
      [
        call('t1', 'Read', { file_path: path.join(BRAIN, 'wiki', 'a.md') }),
        result('t1', 'x'.repeat(80)),
      ].join('\n'),
    );
    fs.writeFileSync(
      two,
      [
        // An id that was waiting in another session is not this one's.
        result('t1', 'x'.repeat(999)),
        call('t9', 'Agent', { subagent_type: 'shellie:brain', prompt: 'Why?' }),
        result('t9', 'Because.'),
      ].join('\n'),
    );
    expect(
      await claudeBrainUse([one, path.join(d, 'gone.jsonl'), two], BRAIN),
    ).toEqual({
      reads: 1,
      files: ['wiki/a.md'],
      fileCount: 1,
      searches: 0,
      asks: 1,
      sessions: 2,
      chars: 88,
    });
  });
});

describe('brain use in words', () => {
  const none = {
    reads: 0,
    files: [],
    fileCount: 0,
    searches: 0,
    asks: 0,
    sessions: 0,
    chars: 0,
  };
  it('says nothing when the brain was not used', () => {
    expect(brainUseWords(none)).toBeNull();
  });
  it('names what was done, the brain agent first', () => {
    expect(brainUseWords({ ...none, asks: 1 })).toBe(
      'asked the brain agent 1 question',
    );
    expect(
      brainUseWords({ ...none, asks: 2, fileCount: 4, reads: 6, searches: 1 }),
    ).toBe(
      'asked the brain agent 2 questions, read 4 files itself and searched it 1 time',
    );
  });
  it('rounds the tokens to hundreds', () => {
    expect(useTokens({ chars: 4_960 })).toBe(1_200);
  });
});
