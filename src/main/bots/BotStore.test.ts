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

it('reads a run with a field of a newer Shellie, without that field', async () => {
  const s = await open();
  await s.start('p1', { ...run('r1'), try: true });
  const file = path.join(dir, 'bots.json');
  const kept = JSON.parse(await fs.readFile(file, 'utf8')) as {
    projects: { p1: { runs: object[] } };
  };
  Object.assign(kept.projects.p1.runs[0], { ofANewerShellie: true });
  await fs.writeFile(file, JSON.stringify(kept));
  const again = new BotStore(dir, () => now);
  expect((await again.load()).recovered).toBe(false);
  expect(again.runs('p1')).toEqual([{ ...run('r1'), try: true }]);
});

describe('a change that cannot be written', () => {
  it('leaves everything as it was', async () => {
    const s = await open();
    await s.start('p1', run('r1'));
    await s.itemFailed('p1', 7);
    await s.modelFailed('p1', 'opencode/x', 'no answer');
    // A folder in the place of the file: no write gets through.
    await fs.rm(path.join(dir, 'bots.json'));
    await fs.mkdir(path.join(dir, 'bots.json', 'x'), { recursive: true });
    const refused = [
      () => s.itemFailed('p1', 7),
      () => s.itemFailed('p1', 8),
      () => s.clearItem('p1', 7),
      () => s.modelFailed('p1', 'opencode/x', 'no answer'),
      () => s.clearModel('p1', 'opencode/x'),
      () => s.finish('p1', 'r1', { endedAt: '2026-12-05T10:01:00Z' }),
      () => s.start('p2', run('r2')),
    ];
    for (const change of refused) await expect(change()).rejects.toThrow();
    expect(s.itemFailures('p1', 7)?.count).toBe(1);
    expect(s.itemFailures('p1', 8)).toBeNull();
    expect(s.modelSetup('p1', 'opencode/x').failures).toBe(1);
    expect(s.run('p1', 'r1')?.endedAt).toBeNull();
    expect(s.runs('p2')).toEqual([]);
  });
});

describe('what a person started', () => {
  const wish = (id: string, itemId: number, repo: string | null = null) => ({
    id,
    botId: 'triage',
    bot: 'Triage',
    itemId,
    repo,
    title: 'Item',
    at: new Date(now).toISOString(),
    practising: false,
    claim: 'c0c0c0',
  });
  it('is one per item while it waits, in order over all projects, and survives a restart', async () => {
    const s = await open();
    expect(await s.addWish('p1', wish('a', 7))).toBe(true);
    now += 1;
    const two = await Promise.all([
      s.addWish('p2', wish('b', 7)),
      s.addWish('p2', wish('b2', 7)),
      s.addWish('p1', wish('c', 7, 'web')),
    ]);
    expect(two).toEqual([true, false, true]);
    expect(await s.addWish('p1', wish('d', 7))).toBe(false);
    expect((await open()).waiting().map((w) => w.wish.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });
  it('an end is kept until the item is started again, put away or old', async () => {
    const s = await open();
    await s.addWish('p1', wish('a', 7));
    await s.addWish('p1', wish('b', 8));
    await s.endWish('p1', 'a', { why: 'The item is closed.', runId: null });
    await s.endWish('p1', 'a', { why: 'Later', runId: 'r' });
    expect(s.wishes('p1')[0].ended?.why).toBe('The item is closed.');
    expect(s.waiting().map((w) => w.wish.id)).toEqual(['b']);
    expect(await s.addWish('p1', wish('c', 7))).toBe(true);
    expect(s.wishes('p1').map((w) => w.id)).toEqual(['b', 'c']);
    await s.endWish('p1', 'c', { why: null, runId: 'r' });
    await s.dropWish('p1', 'b');
    now += 15 * 24 * 3_600_000;
    await s.addWish('p1', wish('e', 9));
    expect(s.wishes('p1').map((w) => w.id)).toEqual(['e']);
  });
  it('a line this Shellie cannot read does not lose the runs', async () => {
    const s = await open();
    await s.start('p1', run('r'));
    const file = path.join(dir, 'bots.json');
    const f = JSON.parse(await fs.readFile(file, 'utf8'));
    f.projects.p1.wishes = [{ odd: true }];
    await fs.writeFile(file, JSON.stringify(f));
    const again = await open();
    expect(again.runs('p1')).toHaveLength(1);
    expect(again.wishes('p1')).toEqual([]);
  });
});

describe('BotStore', () => {
  it('keeps runs newest first, 200 a bot, across a restart', async () => {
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
  it('keeps an old run that something still needs', async () => {
    const s = await open();
    s.keepRuns((project, id) => project === 'p1' && id === 'r0');
    for (let i = 0; i < 205; i += 1) await s.start('p1', run(`r${i}`));
    expect(s.runs('p1').at(-1)?.id).toBe('r0');
    expect(s.run('p1', 'r1')).toBeNull();
    expect(s.runs('p1')).toHaveLength(201);
  });
  it('a busy bot does not push out another bot’s runs', async () => {
    const s = await open();
    for (let i = 0; i < 3; i += 1)
      await s.start('p1', run(`b${i}`, { botId: 'b' }));
    for (let i = 0; i < 250; i += 1)
      await s.start('p1', run(`a${i}`, { botId: 'a' }));
    const ids = (bot: string) =>
      s
        .runs('p1')
        .filter((r) => r.botId === bot)
        .map((r) => r.id);
    expect(ids('b')).toEqual(['b2', 'b1', 'b0']);
    expect(ids('a')).toHaveLength(200);
    expect(ids('a')[0]).toBe('a249');
    expect(ids('a').at(-1)).toBe('a50');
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
    expect(s.run('p1', 'r1')).not.toHaveProperty('sessions');
    await s.finish('p1', 'r1', { sessions: ['ses_1', 'ses_2'] });
    expect((await open()).bySession('ses_2')?.run.id).toBe('r1');
  });
  it.each(['asked', 'person'] as const)(
    'keeps that an Implementer’s check came to %s, across a restart',
    async (result) => {
      const implement = {
        result,
        criteria: [{ text: 'The total is right', from: 'the item' }],
        repositories: ['web'],
        approach: null,
        questions: [
          { question: 'With VAT?', why: 'Two totals', otherwise: 'Without' },
        ],
        round: 1,
        asked: true,
        picked: true as const,
        given: { comments: '3fa9c1', assignedTo: null },
      };
      const s = await open();
      await s.start(
        'p1',
        run('r1', { botId: 'implementer', kind: 'implementer' }),
      );
      await s.finish('p1', 'r1', { implement });
      expect((await open()).run('p1', 'r1')).toMatchObject({
        kind: 'implementer',
        implement,
      });
    },
  );
  it('keeps the ways a check followed; an older run has none', async () => {
    const implement = {
      result: 'clear' as const,
      criteria: [],
      repositories: ['web'],
      approach: null,
      questions: [],
      round: 0,
      asked: false,
    };
    const ways = [{ page: 'wiki/way-vat.md', when: 'a total changes' }];
    const s = await open();
    for (const id of ['r1', 'r2'])
      await s.start(
        'p1',
        run(id, { botId: 'implementer', kind: 'implementer' }),
      );
    await s.finish('p1', 'r1', { implement });
    await s.finish('p1', 'r2', { implement: { ...implement, ways } });
    const again = await open();
    expect(again.run('p1', 'r1')?.implement).toEqual(implement);
    expect(again.run('p1', 'r2')?.implement?.ways).toEqual(ways);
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
  it('counts an agent’s failures under its model: five switch off that model only', async () => {
    const s = await open();
    const none = { failures: 0, lastAt: null, off: null };
    expect(s.modelSetup('p1', 'claude-code:haiku')).toEqual(none);
    for (let i = 0; i < 4; i += 1)
      await s.modelFailed('p1', 'claude-code:haiku', 'signed out');
    expect(s.modelSetup('p1', 'claude-code:haiku')).toEqual({
      failures: 4,
      lastAt: '2026-12-05T10:00:00.000Z',
      off: null,
    });
    await s.modelFailed('p1', 'claude-code:haiku', 'signed out');
    const again = await open();
    expect(again.modelSetup('p1', 'claude-code:haiku')).toMatchObject({
      failures: 5,
      off: 'signed out',
    });
    expect(again.modelSetup('p1', 'opencode/x')).toEqual(none);
    expect(again.modelSetup('p2', 'claude-code:haiku')).toEqual(none);
    expect(again.setup('p1')).toEqual(none);
  });
  it('a model that works again starts at nothing, but stays off until it is cleared', async () => {
    const s = await open();
    await s.modelFailed('p1', 'opencode/x', 'quiet');
    await s.modelOk('p1', 'opencode/x');
    expect(s.modelSetup('p1', 'opencode/x')).toEqual({
      failures: 0,
      lastAt: null,
      off: null,
    });
    await s.modelOff('p1', 'opencode/x', 'Another model answered');
    expect(s.modelSetup('p1', 'opencode/x')).toEqual({
      failures: 0,
      lastAt: '2026-12-05T10:00:00.000Z',
      off: 'Another model answered',
    });
    await s.modelOk('p1', 'opencode/x');
    expect(s.modelSetup('p1', 'opencode/x').off).toBe('Another model answered');
    await s.clearModel('p1', 'opencode/x');
    expect(s.modelSetup('p1', 'opencode/x').off).toBeNull();
  });
  it('a model that never failed writes nothing when it works', async () => {
    const s = await open();
    let n = 0;
    s.onChange(() => (n += 1));
    await s.modelOk('p1', 'opencode/x');
    await s.clearModel('p1', 'opencode/x');
    expect(n).toBe(0);
  });
  it('counts what a bot used on the local day its run ended, once, also of a try thrown away', async () => {
    const s = await open();
    // Started before midnight, ended after it: counted on the day it ended.
    const ended = new Date(2026, 11, 6, 0, 5).toISOString();
    await s.start('p1', run('r1'));
    await s.finish('p1', 'r1', { sessionId: 'ses_1' });
    expect(s.usedBy('p1', 'triage', '2026-12-06').tokens).toBe(0);
    await s.finish('p1', 'r1', {
      outcome: 'tried',
      endedAt: ended,
      tokens: 40,
    });
    expect(s.usedBy('p1', 'triage', '2026-12-06').tokens).toBe(40);
    expect(s.usedBy('p1', 'triage', '2026-12-05').tokens).toBe(0);
    await s.finish('p1', 'r1', { endedAt: ended, tokens: 40 });
    // Its use had no price, so the day's euros are not known.
    expect(s.usedBy('p1', 'triage', '2026-12-06').eur).toBeNull();
    await s.setFeedback('p1', 'r1', { right: true, note: '' });
    expect(s.usedBy('p1', 'triage', '2026-12-06').tokens).toBe(40);
    await s.dropTry('p1', 'r1');
    await s.start('p1', run('r2'));
    await s.finish('p1', 'r2', {
      outcome: 'failed',
      endedAt: ended,
      tokens: 2,
    });
    // Ended without a known use, as after a crash: nothing to add.
    await s.start('p1', run('r3'));
    await s.finish('p1', 'r3', { outcome: 'stopped', endedAt: ended });
    await s.start('p1', run('r4', { botId: 'other' }));
    await s.finish('p1', 'r4', {
      outcome: 'posted',
      endedAt: ended,
      tokens: 5,
    });
    const again = await open();
    expect(again.usedBy('p1', 'triage', '2026-12-06').tokens).toBe(42);
    expect(again.usedBy('p1', 'other', '2026-12-06').tokens).toBe(5);
    expect(again.usedBy('p2', 'triage', '2026-12-06').tokens).toBe(0);
    // The next day starts at nothing.
    await s.start('p1', run('r5'));
    await s.finish('p1', 'r5', {
      outcome: 'posted',
      endedAt: new Date(2026, 11, 7, 9).toISOString(),
      tokens: 3,
    });
    expect(s.usedBy('p1', 'triage', '2026-12-07').tokens).toBe(3);
    expect(s.usedBy('p1', 'other', '2026-12-07').tokens).toBe(0);
  });
  it('a file from before models and bots were counted apart loads unchanged', async () => {
    const setup = { failures: 5, lastAt: '2026-12-04T10:00:00Z', off: 'x' };
    await fs.writeFile(
      path.join(dir, 'bots.json'),
      JSON.stringify({
        version: 1,
        projects: { p1: { runs: [run('r1')], setup, lastLook: 3 } },
      }),
    );
    const s = new BotStore(dir, () => now);
    expect((await s.load()).recovered).toBe(false);
    expect(s.runs('p1')).toEqual([run('r1')]);
    expect(s.setup('p1')).toEqual(setup);
    expect(s.lastLook('p1')).toBe(3);
    expect(s.modelSetup('p1', 'opencode/x').failures).toBe(0);
    expect(s.usedBy('p1', 'triage', '2026-12-05').tokens).toBe(0);
  });
  it('keeps that a limit stopped a run, and says nothing of a run without it', async () => {
    const s = await open();
    await s.start('p1', run('r1'));
    await s.start('p1', run('r2'));
    await s.finish('p1', 'r1', { outcome: 'failed', limited: true });
    const again = await open();
    expect(again.run('p1', 'r1')?.limited).toBe(true);
    expect(again.run('p1', 'r2')).toEqual(run('r2'));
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
