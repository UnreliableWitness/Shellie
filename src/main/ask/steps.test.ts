import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AskProgress, AskStep } from '../../shared/askProgress';
import {
  claudeEvent,
  claudeStreamResult,
  codexStep,
  isClaudeResultLine,
  opencodeStep,
  progressLog,
} from './steps';

const cwd = path.resolve('/work/brain');
const inCwd = (rel: string) => path.join(cwd, rel);

const oc = (tool: string, input: unknown, status = 'completed') =>
  JSON.stringify({
    type: 'tool_use',
    sessionID: 's1',
    part: { type: 'tool', tool, state: { status, input } },
  });
const claudeTool = (name: string, input: unknown) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name, input }] },
  });
const claudeText = (text: string) =>
  JSON.stringify({
    type: 'stream_event',
    event: {
      type: 'content_block_delta',
      delta: { type: 'text_delta', text },
    },
  });

describe('codexStep', () => {
  const recorded = (name: string) =>
    fs
      .readFileSync(
        path.join(__dirname, '../agents/__fixtures__/codex', `${name}.jsonl`),
        'utf8',
      )
      .trim()
      .split('\n');
  /** The recorded line of a tool that is done, with another tool in it. */
  const cx = (tool: string, args: object, over: object = {}) => {
    const line = JSON.parse(
      recorded('good').find(
        (l) => l.includes('mcp_tool_call') && l.includes('item.completed'),
      )!,
    );
    Object.assign(line.item, { tool, arguments: args }, over);
    return JSON.stringify(line);
  };
  const label = (tool: string, args: object) =>
    codexStep(cx(tool, args), cwd)?.label;

  it('is one step for a tool that is done, of a whole recorded run', () => {
    expect(
      recorded('good')
        .map((l) => codexStep(l, cwd))
        .filter(Boolean),
    ).toEqual([{ kind: 'read', label: 'Read a.txt' }]);
  });

  it('names what was searched, written and asked of git', () => {
    expect(label('search_files', { text: 'carrier', folder: 'wiki' })).toBe(
      'Searched for “carrier”',
    );
    expect(label('search_files', { text: 'carrier', pattern: '**/*.md' })).toBe(
      'Searched for “carrier”',
    );
    expect(label('list_files', { pattern: 'wiki/*.md' })).toBe(
      'Looked for wiki/*.md',
    );
    expect(label('write_file', { path: 'wiki/a.md', content: 'x' })).toBe(
      'Wrote wiki/a.md',
    );
    expect(label('edit_file', { path: inCwd('wiki/a.md') })).toBe(
      'Edited wiki/a.md',
    );
    expect(label('remove_file', { path: 'wiki/a.md' })).toBe(
      'Removed wiki/a.md',
    );
    expect(label('git_read', { args: ['log'] })).toBe('Read the history');
    expect(label('read_file', { path: '../x.md' })).toBe(
      'Read a file outside the folder',
    );
  });

  it('is no step for what failed, for another server, or for a line that was cut', () => {
    expect(
      codexStep(cx('read_file', { path: 'a' }, { status: 'failed' }), cwd),
    ).toBeNull();
    for (const l of recorded('other-server'))
      expect(codexStep(l, cwd)).toBeNull();
    const long = cx('write_file', { path: 'a.md', content: 'x'.repeat(7e4) });
    expect(codexStep(long.slice(0, 65_536), cwd)).toBeNull();
    for (const l of ['', 'null', '{}', '{"item":null}', '{"item":{}}'])
      expect(codexStep(l, cwd)).toBeNull();
  });
});

describe('opencodeStep', () => {
  it('names a read, an edit and a write by the path in the folder', () => {
    expect(
      opencodeStep(oc('read', { filePath: inCwd('wiki/a.md') }), cwd),
    ).toEqual({ kind: 'read', label: 'Read wiki/a.md' });
    expect(
      opencodeStep(oc('edit', { filePath: inCwd('rules/b.md') }), cwd),
    ).toEqual({ kind: 'edit', label: 'Edited rules/b.md' });
    expect(opencodeStep(oc('write', { filePath: 'new.md' }), cwd)).toEqual({
      kind: 'write',
      label: 'Wrote new.md',
    });
  });

  it('names a search by its pattern, cut at 60 characters', () => {
    expect(opencodeStep(oc('grep', { pattern: 'retry' }), cwd)).toEqual({
      kind: 'search',
      label: 'Searched for “retry”',
    });
    expect(opencodeStep(oc('glob', { pattern: '**/*.md' }), cwd)).toEqual({
      kind: 'search',
      label: 'Looked for **/*.md',
    });
    const long = opencodeStep(oc('grep', { pattern: 'x'.repeat(200) }), cwd);
    expect(long?.label).toBe(`Searched for “${'x'.repeat(59)}…”`);
  });

  it('never shows a path outside the folder', () => {
    for (const filePath of ['/etc/passwd', '../secret.md', inCwd('../x.md')])
      expect(opencodeStep(oc('read', { filePath }), cwd)).toEqual({
        kind: 'read',
        label: 'Read a file outside the folder',
      });
  });

  it('never shows a search pattern that leaves the folder', () => {
    for (const pattern of ['/Users/x/secret/**/*.md', '../../**', 'a/../../b'])
      expect(opencodeStep(oc('glob', { pattern }), cwd)).toEqual({
        kind: 'search',
        label: 'Looked through the files',
      });
  });

  it('keeps a very long path short, by its end, on one line', () => {
    const long = `${'deep/'.repeat(60)}the\n page.md`;
    const step = opencodeStep(oc('read', { filePath: long }), cwd);
    expect(step?.label.length).toBeLessThanOrEqual(5 + 120);
    expect(step?.label.startsWith('Read …')).toBe(true);
    expect(step?.label.endsWith('deep/the page.md')).toBe(true);
  });

  it('says nothing of a file in a folder that is to be left out', () => {
    const data = path.resolve('/work/data');
    const quiet = { quiet: [data] };
    expect(
      opencodeStep(
        oc('write', { filePath: path.join(data, 'adjust.json') }),
        cwd,
        quiet,
      ),
    ).toBe(null);
    expect(
      opencodeStep(oc('read', { filePath: inCwd('a.md') }), cwd, quiet),
    ).toEqual({ kind: 'read', label: 'Read a.md' });
    expect(
      opencodeStep(oc('read', { filePath: '/etc/passwd' }), cwd, quiet),
    ).toEqual({ kind: 'read', label: 'Read a file outside the folder' });
  });

  it('names any other tool plainly, and is nothing for what is not a finished tool call', () => {
    expect(opencodeStep(oc('todowrite', {}), cwd)).toEqual({
      kind: 'other',
      label: 'Used todowrite',
    });
    expect(opencodeStep(oc('weird tool\n<b>', {}), cwd)).toEqual({
      kind: 'other',
      label: 'Used a tool',
    });
    expect(opencodeStep(oc('read', { filePath: 'a.md' }, 'running'), cwd)).toBe(
      null,
    );
    expect(opencodeStep('{"type":"text","part":{"text":"hi"}}', cwd)).toBe(
      null,
    );
    expect(opencodeStep('not json', cwd)).toBe(null);
    expect(opencodeStep('null', cwd)).toBe(null);
  });
});

describe('claudeEvent', () => {
  it('gives a step for a tool call, and says the text so far is not the answer', () => {
    expect(
      claudeEvent(claudeTool('Read', { file_path: inCwd('wiki/a.md') }), cwd),
    ).toEqual({ step: { kind: 'read', label: 'Read wiki/a.md' }, reset: true });
    expect(claudeEvent(claudeTool('Grep', { pattern: 'ships' }), cwd)).toEqual({
      step: { kind: 'search', label: 'Searched for “ships”' },
      reset: true,
    });
    expect(claudeEvent(claudeTool('Glob', { pattern: '*.md' }), cwd)).toEqual({
      step: { kind: 'search', label: 'Looked for *.md' },
      reset: true,
    });
  });

  it('gives the text of a text delta, and nothing for thinking or anything else', () => {
    expect(claudeEvent(claudeText('The release'), cwd)).toEqual({
      text: 'The release',
    });
    expect(
      claudeEvent(
        JSON.stringify({
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'hm' },
          },
        }),
        cwd,
      ),
    ).toBe(null);
    expect(claudeEvent('{"type":"system","subtype":"init"}', cwd)).toBe(null);
    expect(claudeEvent('bash: profile noise', cwd)).toBe(null);
  });
});

describe('claudeStreamResult', () => {
  const result = (over: object = {}) =>
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'At noon.',
      session_id: 's9',
      ...over,
    });
  it('reads the answer and the session from the result line', () => {
    const out = ['profile noise', claudeText('At'), result(), ''].join('\n');
    expect(claudeStreamResult(out)).toEqual({
      result: 'At noon.',
      sessionId: 's9',
    });
  });
  it('knows the result line whatever the order of its keys', () => {
    expect(isClaudeResultLine(result())).toBe(true);
    expect(
      isClaudeResultLine('{"duration_ms":4928,"result":"x","type":"result"}'),
    ).toBe(true);
    expect(isClaudeResultLine(claudeText('"type":"result"'))).toBe(false);
    expect(isClaudeResultLine('not json "type":"result"')).toBe(false);
  });
  it('fails as a single JSON result does', () => {
    expect(() => claudeStreamResult(claudeText('At'))).toThrow(
      'Claude Code gave no result',
    );
    expect(() =>
      claudeStreamResult(result({ subtype: 'error_max_turns', result: '' })),
    ).toThrow('Claude Code stopped (error_max_turns)');
    expect(() => claudeStreamResult('')).toThrow('Claude Code printed nothing');
  });
});

describe('progressLog', () => {
  const step = (n: number): AskStep => ({ kind: 'read', label: `Read ${n}` });
  it('keeps the newest forty steps and counts the rest', () => {
    const log = progressLog(() => undefined);
    for (let i = 1; i <= 45; i++) log.step(step(i));
    const p = log.snapshot();
    expect(p.steps).toHaveLength(40);
    expect(p.steps[0]).toEqual(step(6));
    expect(p.earlier).toBe(5);
  });
  it('takes a step that repeats the last one once', () => {
    const log = progressLog(() => undefined);
    log.step(step(1));
    log.step(step(1));
    log.step(step(2));
    log.step(step(1));
    expect(log.snapshot().steps).toEqual([step(1), step(2), step(1)]);
  });
  it('adds text up, and forgets it on a reset', () => {
    const log = progressLog(() => undefined);
    log.text('Let me ');
    log.text('look.');
    expect(log.snapshot().text).toBe('Let me look.');
    log.resetText();
    log.text('At noon.');
    expect(log.snapshot().text).toBe('At noon.');
  });
  it('says nothing more once stopped', () => {
    vi.useFakeTimers();
    try {
      const seen: AskProgress[] = [];
      const log = progressLog((p) => seen.push(p), { everyMs: 250 });
      log.text('a');
      log.text('b');
      log.stop();
      vi.advanceTimersByTime(1000);
      log.text('c');
      log.flush();
      expect(seen.map((p) => p.text)).toEqual(['a']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so at once, then at most once per interval, the last state always', () => {
    vi.useFakeTimers();
    try {
      const seen: AskProgress[] = [];
      const log = progressLog((p) => seen.push(p), { everyMs: 250 });
      for (let i = 0; i < 10; i++) log.text('a');
      expect(seen.map((p) => p.text)).toEqual(['a']);
      vi.advanceTimersByTime(250);
      expect(seen.map((p) => p.text)).toEqual(['a', 'a'.repeat(10)]);
      vi.advanceTimersByTime(1000);
      expect(seen).toHaveLength(2);
      log.text('b');
      log.flush();
      expect(seen.at(-1)?.text).toBe(`${'a'.repeat(10)}b`);
      vi.advanceTimersByTime(1000);
      expect(seen).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
