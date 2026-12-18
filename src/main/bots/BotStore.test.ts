import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BotStore, type BotRun } from './BotStore';

let dir: string;
let now = Date.parse('2026-12-05T10:00:00Z');
const open = async () => {
  const s = new BotStore(dir, () => now);
  await s.load();
  return s;
};
const run = (id: string, over: Partial<BotRun> = {}): BotRun => ({
  id,
  botId: 'triage',
  itemId: 7,
  itemTitle: 'Item 7',
  startedAt: new Date(now).toISOString(),
  endedAt: null,
  outcome: 'running',
  reason: null,
  sessionId: null,
  model: 'opencode/x',
  tokens: null,
  eur: null,
  report: null,
  comment: null,
  notes: [],
  read: [],
  posted: false,
  feedback: null,
  ...over,
});

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-botstore-'));
  now = Date.parse('2026-12-05T10:00:00Z');
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('BotStore', () => {
  it('keeps runs newest first, 200 a project, across a restart', async () => {
    const s = await open();
    for (let i = 0; i < 205; i += 1) await s.start('p1', run(`r${i}`));
    await s.start('p2', run('other'));
    const again = await open();
    expect(again.runs('p1')).toHaveLength(200);
    expect(again.runs('p1')[0].id).toBe('r204');
    expect(again.run('p1', 'r0')).toBeNull();
    expect(again.runs('p2').map((r) => r.id)).toEqual(['other']);
    expect(again.runs('nobody')).toEqual([]);
  });
  it('finishes a run and finds it by its session', async () => {
    const s = await open();
    await s.start('p1', run('r1'));
    await s.finish('p1', 'r1', {
      outcome: 'posted',
      sessionId: 'ses_1',
      posted: true,
      endedAt: '2026-12-05T10:01:00.000Z',
    });
    expect(s.run('p1', 'r1')).toMatchObject({
      outcome: 'posted',
      posted: true,
    });
    expect(s.bySession('ses_1')).toMatchObject({
      project: 'p1',
      run: { id: 'r1' },
    });
    expect(s.bySession('ses_x')).toBeNull();
  });
  it('tells its listeners', async () => {
    const s = await open();
    let n = 0;
    const off = s.onChange(() => (n += 1));
    await s.start('p1', run('r1'));
    off();
    await s.finish('p1', 'r1', { outcome: 'failed' });
    expect(n).toBe(1);
  });
  it('keeps feedback on a run', async () => {
    const s = await open();
    await s.start('p1', run('r1'));
    await s.setFeedback('p1', 'r1', { right: false, note: 'Too big.' });
    expect(s.run('p1', 'r1')?.feedback).toEqual({
      right: false,
      note: 'Too big.',
    });
  });
  it('counts an item that keeps failing, and forgets it when asked', async () => {
    const s = await open();
    expect(s.itemFailures('p1', 7)).toBeNull();
    expect(await s.itemFailed('p1', 7)).toBe(1);
    now += 60_000;
    expect(await s.itemFailed('p1', 7)).toBe(2);
    expect(s.itemFailures('p1', 7)).toEqual({
      count: 2,
      lastAt: '2026-12-05T10:01:00.000Z',
    });
    expect(s.skippedItems('p1', 60 * 60_000)).toEqual(['7']);
    now += 61 * 60_000;
    expect(s.skippedItems('p1', 60 * 60_000)).toEqual([]);
    await s.clearItem('p1', 7);
    expect(s.itemFailures('p1', 7)).toBeNull();
  });
  it('keeps the failures of #3 of two repositories apart', async () => {
    const s = await open();
    expect(await s.itemFailed('p1', { repo: 'web', itemId: 3 })).toBe(1);
    expect(s.itemFailures('p1', { repo: 'api', itemId: 3 })).toBeNull();
    expect(s.itemFailures('p1', 3)).toBeNull();
    expect(s.skippedItems('p1', 60 * 60_000)).toEqual(['web#3']);
    await s.clearItem('p1', { repo: 'api', itemId: 3 });
    expect(s.itemFailures('p1', { repo: 'web', itemId: 3 })?.count).toBe(1);
    await s.clearItem('p1', { repo: 'web', itemId: 3 });
    expect(s.skippedItems('p1', 60 * 60_000)).toEqual([]);
  });
  it('reads runs kept before they named a repository', async () => {
    await fs.writeFile(
      path.join(dir, 'bots.json'),
      JSON.stringify({ version: 1, projects: { p1: { runs: [run('r1')] } } }),
    );
    const s = await open();
    expect(s.run('p1', 'r1')?.itemId).toBe(7);
    expect(s.run('p1', 'r1')?.repo ?? null).toBeNull();
    await s.start('p1', run('r2', { repo: 'web', itemId: 3 }));
    expect((await open()).run('p1', 'r2')?.repo).toBe('web');
  });
  it('counts setup failures in a row and switches off at five', async () => {
    const s = await open();
    for (let i = 0; i < 4; i += 1) await s.setupFailed('p1', 'no model');
    expect(s.setup('p1')).toMatchObject({ failures: 4, off: null });
    await s.setupOk('p1');
    expect(s.setup('p1').failures).toBe(0);
    for (let i = 0; i < 5; i += 1) await s.setupFailed('p1', 'no model');
    expect(s.setup('p1')).toMatchObject({ failures: 5, off: 'no model' });
    await s.clearOff('p1');
    expect(s.setup('p1')).toEqual({ failures: 0, lastAt: null, off: null });
  });
  it('remembers when it last looked', async () => {
    const s = await open();
    expect(s.lastLook('p1')).toBeNull();
    await s.looked('p1');
    expect((await open()).lastLook('p1')).toBe(now);
  });
  it('lists the runs a quit left running', async () => {
    const s = await open();
    await s.start('p1', run('r1'));
    await s.start('p1', run('r2'));
    await s.finish('p1', 'r2', { outcome: 'posted' });
    expect((await open()).unfinished().map((u) => u.run.id)).toEqual(['r1']);
  });
  it('a file that cannot be read loads empty and is kept aside', async () => {
    await fs.writeFile(path.join(dir, 'bots.json'), '{"version":');
    const s = new BotStore(dir, () => now);
    expect((await s.load()).recovered).toBe(true);
    expect(s.runs('p1')).toEqual([]);
  });

  it('counts what Claude Code runs used per day, apart from the runs', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-botstore-'));
    const store = new BotStore(dir);
    await store.load();
    expect(store.reportedOn('c1', '2026-12-05')).toEqual({
      tokens: 0,
      eur: 0,
    });
    await store.addReported('c1', '2026-12-05', { tokens: 100, eur: 0.01 });
    await store.addReported('c1', '2026-12-05', { tokens: 50, eur: 0.02 });
    expect(store.reportedOn('c1', '2026-12-05').tokens).toBe(150);
    expect(store.reportedOn('c1', '2026-12-05').eur).toBeCloseTo(0.03);
    expect(store.reportedOn('c2', '2026-12-05').tokens).toBe(0);
    // A use without a price leaves the day's euros unknown.
    await store.addReported('c1', '2026-12-05', { tokens: 1, eur: null });
    expect(store.reportedOn('c1', '2026-12-05')).toEqual({
      tokens: 151,
      eur: null,
    });
    // The next day starts at nothing, and the count survives a restart.
    await store.addReported('c1', '2026-12-06', { tokens: 7, eur: 0 });
    expect(store.reportedOn('c1', '2026-12-05').tokens).toBe(0);
    const again = new BotStore(dir);
    await again.load();
    expect(again.reportedOn('c1', '2026-12-06')).toEqual({
      tokens: 7,
      eur: 0,
    });
    await fs.rm(dir, { recursive: true, force: true });
  });
});
