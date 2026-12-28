import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRunLogs, KEEP_LOGS } from './runLog';

let dir: string;
let out: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-runlog-'));
  out = path.join(dir, 'out');
  fs.mkdirSync(out);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('what a bot run printed, kept on this computer', () => {
  it('keeps the head, every line, how it ended and what the bot wrote', async () => {
    const logs = createRunLogs(dir);
    logs.start('c1', 'r1', 'model: opencode/x\nprompt:\nTriage it.');
    logs.add('c1', 'r1', '{"type":"step"}');
    logs.add('c1', 'r1', 'plain words');
    fs.writeFileSync(path.join(out, 'report.json'), '{"size":"m"');
    fs.writeFileSync(path.join(out, 'notes.txt'), 'x');
    await logs.end('c1', 'r1', { out, error: 'OpenCode stopped' });
    const r = await logs.read('c1', 'r1');
    expect(r.log).toContain('model: opencode/x');
    expect(r.log).toContain('{"type":"step"}\nplain words\n');
    expect(r.log).toContain('ended: OpenCode stopped');
    expect(r.truncated).toBe(false);
    // The report as the bot wrote it, valid or not, and what else is in its folder.
    expect(r.output).toBe('{"size":"m"');
    expect(r.outFiles).toEqual(['notes.txt', 'report.json']);
  });

  it('masks the head, every line, how it ended and the report when told to', async () => {
    const logs = createRunLogs(dir);
    const mask = (text: string) => text.replaceAll('hunter2', '***');
    logs.start('c1', 'r1', 'prompt: hunter2', { mask });
    logs.add('c1', 'r1', 'read hunter2');
    fs.writeFileSync(path.join(out, 'report.json'), '{"a":"hunter2"}');
    await logs.end('c1', 'r1', { out, error: 'no hunter2' });
    const r = await logs.read('c1', 'r1');
    expect(r.log).toContain('prompt: ***');
    expect(r.log).toContain('read ***');
    expect(r.log).toContain('ended: no ***');
    expect(r.output).toBe('{"a":"***"}');
    expect(r.log).not.toContain('hunter2');
  });

  it('keeps the first report before the second read’s, also when one of them is not there', async () => {
    const logs = createRunLogs(dir);
    const report = path.join(out, 'report.json');
    const run = async (id: string, first?: string, second?: string) => {
      for (const [i, text] of [first, second].entries()) {
        fs.rmSync(report, { force: true });
        if (text) fs.writeFileSync(report, text);
        logs.start('c1', id, `head ${i}`, { goesOn: i > 0 });
        await logs.end('c1', id, { out, ...(i > 0 ? { second: true } : {}) });
      }
      return (await logs.read('c1', id)).output;
    };
    const line = '\n--- the second read\n';
    expect(await run('r1', '{"a":1}', '{"b":2}')).toBe(`{"a":1}${line}{"b":2}`);
    expect(await run('r2', '{"a":1}')).toBe(`{"a":1}${line}`);
    expect(await run('r3', undefined, '{"b":2}')).toBe(`${line}{"b":2}`);
  });

  it('a log that goes on without being a second read keeps the last report only', async () => {
    const logs = createRunLogs(dir);
    for (const n of [1, 2]) {
      fs.writeFileSync(path.join(out, 'report.json'), `{"n":${n}}`);
      logs.start('c1', 'r1', `head ${n}`, { goesOn: true });
      await logs.end('c1', 'r1', { out });
    }
    expect((await logs.read('c1', 'r1')).output).toBe('{"n":2}');
  });

  it('a run that wrote nothing: no output, and the log says the folder is empty', async () => {
    const logs = createRunLogs(dir);
    logs.start('c1', 'r1', 'head');
    await logs.end('c1', 'r1', { out });
    const r = await logs.read('c1', 'r1');
    expect(r.output).toBeNull();
    expect(r.outFiles).toEqual([]);
    expect(r.log).toContain('ended: the agent finished');
  });

  it('nothing kept for a run: all empty; an id that is not an id reads nothing', async () => {
    const logs = createRunLogs(dir);
    const none = { log: null, truncated: false, output: null, outFiles: [] };
    expect(await logs.read('c1', 'nope')).toEqual(none);
    expect(await logs.read('c1', '../../etc/passwd')).toEqual(none);
    expect(await logs.read('../c1', 'r1')).toEqual(none);
  });

  it('shows the end of a very long log and says so', async () => {
    const logs = createRunLogs(dir, { readBytes: 100 });
    logs.start('c1', 'r1', 'head');
    for (let i = 0; i < 50; i += 1) logs.add('c1', 'r1', `line ${i}`);
    await logs.end('c1', 'r1', { out });
    const r = await logs.read('c1', 'r1');
    expect(r.truncated).toBe(true);
    expect(r.log).not.toContain('head');
    expect(r.log).toContain('line 49');
  });

  it('keeps the newest runs of a project and drops the older', async () => {
    const logs = createRunLogs(dir);
    for (let i = 0; i < KEEP_LOGS + 3; i += 1) {
      const id = `r${String(i).padStart(3, '0')}`;
      logs.start('c1', id, 'head');
      await logs.end('c1', id, { out });
    }
    expect((await logs.read('c1', 'r000')).log).toBeNull();
    expect((await logs.read('c1', 'r003')).log).not.toBeNull();
  });
});
