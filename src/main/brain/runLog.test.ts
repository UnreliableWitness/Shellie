import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainRunSchema, type BrainRun } from '../../shared/brainRuns';
import { RunLog } from './runLog';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

let dir: string;
let log: RunLog;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'run-log-'));
  log = new RunLog({ dir, now: () => NOW });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const run = (
  id: string,
  over: Partial<BrainRun> = {},
  brainId = 'b',
): BrainRun =>
  BrainRunSchema.parse({
    id,
    brainId,
    channel: 'wiki',
    outcome: 'changed',
    at: new Date(NOW.getTime() - 1000).toISOString(),
    ...over,
  });

const file = (brainId: string) => path.join(dir, `${brainId}.jsonl`);

describe('RunLog', () => {
  it('appends and reads back, oldest first', async () => {
    await log.append(run('r1'));
    await log.append(run('r2'));
    expect((await log.read('b')).map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('keeps one file per brain under the dir', async () => {
    await log.append(run('a1', {}, 'a'));
    await log.append(run('b1', {}, 'b'));
    expect((await fs.readdir(dir)).sort()).toEqual(['a.jsonl', 'b.jsonl']);
    expect((await log.read('a')).map((r) => r.id)).toEqual(['a1']);
  });

  it('a later line with the same id replaces the earlier one', async () => {
    await log.append(run('r1', { outcome: 'changed' }));
    await log.append(run('r1', { outcome: 'failed' }));
    const runs = await log.read('b');
    expect(runs).toHaveLength(1);
    expect(runs[0].outcome).toBe('failed');
  });

  it('skips a half-written or foreign line and keeps the rest', async () => {
    const good = JSON.stringify(run('good'));
    await fs.writeFile(
      file('b'),
      `${good}\nnot json at all\n{"id":"x","brai`,
      'utf8',
    );
    expect((await log.read('b')).map((r) => r.id)).toEqual(['good']);
    await log.append(run('after'));
    expect((await log.read('b')).map((r) => r.id)).toEqual(['good', 'after']);
  });

  it('a half line with no newline never swallows the next runs, even after the prune ran', async () => {
    await log.append(run('good'));
    await fs.appendFile(file('b'), '{"id":"x","brai', 'utf8');
    await log.append(run('n1'));
    await log.append(run('n2'));
    expect((await log.read('b')).map((r) => r.id)).toEqual([
      'good',
      'n1',
      'n2',
    ]);
  });

  it('a prune that fails is tried again on the next append', async () => {
    const old = run('old', {
      at: new Date(NOW.getTime() - 91 * DAY).toISOString(),
    });
    await fs.writeFile(file('b'), `${JSON.stringify(old)}\n`, 'utf8');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rename = vi
      .spyOn(fs, 'rename')
      .mockRejectedValueOnce(Object.assign(new Error('io'), { code: 'EIO' }));
    await log.append(run('n1'));
    expect(await fs.readFile(file('b'), 'utf8')).toContain('"old"');
    await log.append(run('n2'));
    rename.mockRestore();
    expect(await fs.readFile(file('b'), 'utf8')).not.toContain('"old"');
    expect((await log.read('b')).map((r) => r.id)).toEqual(['n1', 'n2']);
  });

  it('twenty appends at once all land as whole lines', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `r${i}`);
    await Promise.all(ids.map((id) => log.append(run(id))));
    expect((await log.read('b')).map((r) => r.id).sort()).toEqual(
      [...ids].sort(),
    );
    const lines = (await fs.readFile(file('b'), 'utf8'))
      .split('\n')
      .filter(Boolean);
    expect(lines).toHaveLength(20);
    for (const l of lines) expect(() => JSON.parse(l)).not.toThrow();
  });

  it('leaves out runs older than 90 days and drops them from the file on the next append', async () => {
    const old = run('old', {
      at: new Date(NOW.getTime() - 91 * DAY).toISOString(),
    });
    const recent = run('recent', {
      at: new Date(NOW.getTime() - 89 * DAY).toISOString(),
    });
    await fs.writeFile(
      file('b'),
      `${JSON.stringify(old)}\n${JSON.stringify(recent)}\n`,
      'utf8',
    );
    expect((await log.read('b')).map((r) => r.id)).toEqual(['recent']);
    await log.append(run('new'));
    const lines = (await fs.readFile(file('b'), 'utf8'))
      .split('\n')
      .filter(Boolean);
    expect(lines.map((l) => JSON.parse(l).id)).toEqual(['recent', 'new']);
  });

  it('does not rewrite the file when the prune drops nothing', async () => {
    const recent = run('recent', {
      at: new Date(NOW.getTime() - 89 * DAY).toISOString(),
    });
    await fs.writeFile(file('b'), `${JSON.stringify(recent)}\n`, 'utf8');
    const rename = vi.spyOn(fs, 'rename');
    await log.append(run('new'));
    expect(rename).not.toHaveBeenCalled();
    expect((await log.read('b')).map((r) => r.id)).toEqual(['recent', 'new']);
  });

  it('prunes at most once a day per brain', async () => {
    let now = NOW;
    const l = new RunLog({ dir, now: () => now });
    await l.append(run('first'));
    const old = run('old', {
      at: new Date(NOW.getTime() - 91 * DAY).toISOString(),
    });
    await fs.appendFile(file('b'), `${JSON.stringify(old)}\n`, 'utf8');
    await l.append(run('second'));
    expect(await fs.readFile(file('b'), 'utf8')).toContain('"old"');
    now = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
    await l.append(run('third', { at: now.toISOString() }));
    expect(await fs.readFile(file('b'), 'utf8')).not.toContain('"old"');
  });

  it('read of a brain with no file is empty', async () => {
    expect(await log.read('none')).toEqual([]);
  });

  it('remove deletes the file', async () => {
    await log.append(run('r1'));
    await log.remove('b');
    await expect(fs.access(file('b'))).rejects.toThrow();
    expect(await log.read('b')).toEqual([]);
  });

  it('an append queued before remove is dropped, so the file does not come back', async () => {
    await log.append(run('r1'));
    const late = log.append(run('late'));
    await log.remove('b');
    await late;
    await expect(fs.access(file('b'))).rejects.toThrow();
  });

  it('an append made after remove resolved writes a new file', async () => {
    await log.append(run('r1'));
    await log.remove('b');
    await log.append(run('fresh'));
    expect((await log.read('b')).map((r) => r.id)).toEqual(['fresh']);
  });

  it('append does not reject when the dir cannot be written', async () => {
    const blocked = path.join(dir, 'blocked');
    await fs.writeFile(blocked, 'a file, not a folder', 'utf8');
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const bad = new RunLog({ dir: blocked, now: () => NOW });
    await expect(bad.append(run('r1'))).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledWith('[brain] run log', expect.anything());
  });

  it('refuses a brain id that is not a plain file name', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const inner = path.join(dir, 'inner');
    const l = new RunLog({ dir: inner, now: () => NOW });
    await l.append(run('r1', {}, '../x'));
    expect(await l.read('../x')).toEqual([]);
    await l.remove('../x');
    expect(err).toHaveBeenCalled();
    expect(await fs.readdir(dir)).toEqual([]);
  });
});
