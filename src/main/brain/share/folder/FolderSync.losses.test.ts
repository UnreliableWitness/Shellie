/** FolderSync: jobs that lost a clash, kept notes and uncaptured sources. The shared setup is in folderSyncHarness.ts. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { REDONE_MESSAGE } from '../../brainCommits';
import { RAN_AGAIN } from '../BrainSync';
import type { FolderBrain } from './changeFiles';
import { jobKey, openLosses } from './losses';
import { readRecord, writeRecord } from './record';
import { commit, git as plainGit, head, T0 } from './testHelpers';
import { describe, expect, it, vi } from 'vitest';
import {
  CAPTURE,
  HOUR,
  KEY,
  MIN,
  ORIGIN,
  SOURCE,
  SOURCES,
  TOKEN,
  clash,
  failing,
  files,
  joiner,
  laptop,
  later,
  outcomes,
  setClock,
  starter,
} from './folderSyncHarness';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// the real scan, which one test makes fail
vi.mock('../secretScan', async (original) => {
  const real = await original<typeof import('../secretScan')>();
  return { ...real, unsentSecretFile: vi.fn(real.unsentSecretFile) };
});

describe('a job that lost a clash', () => {
  const lost = async (subject = CAPTURE, files: object = SOURCES) => {
    const a = await laptop(await starter({ ...files }));
    const b = await laptop(await joiner('b'));
    const loss = await clash(a.b, b.b, T0, subject);
    await a.sync.pull('x');
    return { a, b, loss };
  };
  const open = (b: FolderBrain) => openLosses(plainGit, b.dir, 'HEAD');

  it('runs again once at the front; when it ends well the loss is closed and sent', async () => {
    const { b, loss } = await lost();
    const last = b.jobs.add('capture', SOURCE, 'done');
    last.byHand = true;
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([
      ['capture', SOURCE, { front: true, replays: 1, byHand: true }],
    ]);
    expect((await open(b.b)).map((l) => l.commit)).toEqual([loss]);
    await b.sync.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(1);

    const before = await files();
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    await b.sync.jobEnded(job);
    expect(await open(b.b)).toEqual([]);
    expect(
      (await plainGit.run(b.b.dir, ['log', '-1', '--format=%s'])).trim(),
    ).toBe(REDONE_MESSAGE);
    await vi.waitFor(
      async () => expect((await files()).length).toBe(before.length + 1),
      { timeout: 20_000, interval: 100 },
    );
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('is not queued twice: the run that waits makes up for the loss', async () => {
    const { b } = await lost();
    const waiting = b.jobs.add('capture', SOURCE, 'queued');
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    waiting.status = 'done';
    await b.sync.jobEnded(waiting);
    expect(await open(b.b)).toEqual([]);
  });

  it('one that fails starts again, twice at most; then the loss is closed as left', async () => {
    const { b, loss } = await lost();
    for (const n of [1, 2]) {
      await b.sync.pull('x');
      expect(b.jobs.queued).toHaveLength(n);
      const job = b.jobs.runner.jobs('x')[0];
      job.status = 'failed';
      await b.sync.jobEnded(job);
      const r = await readRecord(plainGit, b.b.dir);
      expect(r.started).not.toContain(loss);
      expect(r.redone).toEqual({ [KEY]: n });
      later(15 * MIN);
    }
    const last = b.jobs.runner.jobs('x')[0];
    expect(b.folder().left).toBe(0);
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect(b.jobs.failed).toEqual([[last.id, RAN_AGAIN]]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
    // and stays so
    later(HOUR);
    await b.sync.pull('x');
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect(b.folder().left).toBe(1);
  });

  it('a job already run again twice is not run, also when no run of it is listed', async () => {
    const { b } = await lost();
    await writeRecord(plainGit, b.b.dir, {
      ...(await readRecord(plainGit, b.b.dir)),
      redone: { [KEY]: 2 },
    });
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    expect(b.jobs.failed).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
  });

  it('after a restart a run that never began is queued again, and one that did counts', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    b.jobs.runner.jobs('x')[0].status = 'stopped';
    const second = b.make();
    await second.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({});
    // it begins: the job asks for a sync before its agent starts
    b.jobs.runner.jobs('x')[0].status = 'running';
    await second.pull('x', { lockHeld: true });
    await second.pull('x', { lockHeld: true });
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('a waiting run that was dropped, or never came, starts again', async () => {
    const { b, loss } = await lost();
    await b.sync.pull('x');
    // the runner forgot it without a word
    b.jobs.forget();
    await b.sync.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({});

    // noted as started by an exchange, then the sync broke off
    // (a new syncer takes the waiting job as it finds it)
    const other = b.make();
    await other.pull('x');
    b.jobs.forget();
    await writeRecord(plainGit, b.b.dir, {
      ...(await readRecord(plainGit, b.b.dir)),
      started: [loss],
    });
    await other.pull('x', { byHand: true });
    expect(b.jobs.queued).toHaveLength(3);
  });

  it('an end that could not be written down is written at the next sync', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) => args.includes('shellie-folder.json'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'failed';
    trouble.on = true;
    await b.sync.jobEnded(job);
    trouble.on = false;
    log.mockRestore();
    later(15 * MIN);
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(2);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it('a redo that worked is not paid again when only its closing failed', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) => args[0] === 'commit-tree');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    trouble.on = true;
    await b.sync.jobEnded(job);
    expect(await open(b.b)).toHaveLength(1);
    await b.sync.pull('x', { byHand: true });
    trouble.on = false;
    log.mockRestore();
    expect(b.jobs.queued).toHaveLength(1);
    later(15 * MIN);
    await b.sync.pull('x');
    expect(await open(b.b)).toEqual([]);
    expect(b.jobs.queued).toHaveLength(1);
    expect((await readRecord(plainGit, b.b.dir)).redone).toEqual({ [KEY]: 1 });
  });

  it.each([
    ['while it waited', null, {}],
    ['while it ran', '2026-12-17T10:00:00.000Z', { [KEY]: 1 }],
  ])(
    'one a person stopped %s is left, not started again',
    async (_, startedAt, redone) => {
      const { b } = await lost();
      await b.sync.pull('x');
      const job = b.jobs.runner.jobs('x')[0];
      Object.assign(job, { status: 'stopped', startedAt });
      await b.sync.jobEnded(job);
      expect(await open(b.b)).toEqual([]);
      expect(b.folder().left).toBe(1);
      expect((await readRecord(plainGit, b.b.dir)).redone).toEqual(redone);
      later(HOUR);
      await b.sync.pull('x', { byHand: true });
      expect(b.jobs.queued).toHaveLength(1);
      expect(b.folder().left).toBe(1);
    },
  );

  it('one whose source is gone from the brain is left, not run', async () => {
    const { b } = await lost(CAPTURE, {});
    const last = b.jobs.add('capture', SOURCE, 'done');
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(await open(b.b)).toEqual([]);
    // the run before did its work: it is not called failed for this
    expect(b.jobs.failed).toEqual([]);
    expect(last.status).toBe('done');
  });

  it.each([
    [
      'a retract, whose source is removed before it runs',
      'Brain: retract sources/gone.md',
    ],
    ['a sync, which has none', 'Brain: sync'],
    ['a long read', 'Brain: write reads/r.md'],
  ])('%s runs again without a source file', async (_, subject) => {
    const { b } = await lost(subject, {});
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(1);
    expect(b.folder().left).toBe(0);
  });

  it('the end of a job counts though the runner no longer lists it, and a sync is under way', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'stopped';
    // more than the runner keeps were waiting
    b.jobs.forget();
    const under = b.sync.pull('x', { byHand: true });
    await b.sync.jobEnded(job);
    await under;
    expect(await open(b.b)).toEqual([]);
    expect(b.folder().left).toBe(1);
    expect(b.jobs.queued).toHaveLength(1);
  });

  it('a start that cannot be counted reads as a sync that failed', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    await b.sync.pull('x');
    expect(b.sharing().status).toBe('ok');
    b.jobs.runner.jobs('x')[0].status = 'running';
    const trouble = failing(b, (args) => args.includes('shellie-folder.json'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    trouble.on = true;
    await b.sync.pull('x', { lockHeld: true });
    trouble.on = false;
    log.mockRestore();
    expect(b.sharing().status).toBe('pending');
    expect(outcomes(b)).toContain('failed');
  });

  it('a close still owed is tried again after 15 minutes while the brain is held', async () => {
    const { b } = await lost();
    await b.sync.pull('x');
    const trouble = failing(b, (args) =>
      args.some((x) => x.startsWith(REDONE_MESSAGE)),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const job = b.jobs.runner.jobs('x')[0];
    job.status = 'done';
    trouble.on = true;
    await b.sync.jobEnded(job);
    await commit(b.b, 'wiki/s.md', `token ${TOKEN}\n`);
    await b.sync.pull('x');
    trouble.on = false;
    log.mockRestore();
    expect(b.sharing().status).toBe('held');
    expect(await open(b.b)).toHaveLength(1);
    later(15 * MIN);
    await b.sync.pull('x');
    expect(await open(b.b)).toEqual([]);
    expect(b.jobs.queued).toHaveLength(1);
  });

  it("the keeper runs another machine's after a working day, the machine itself at once", async () => {
    const a = await laptop(
      await starter({ ...SOURCES, 'brain/origin.json': ORIGIN }),
    );
    const b = await laptop(await joiner('b'));
    await clash(a.b, b.b);
    await a.sync.pull('x');
    await b.sync.pull('x');
    expect(b.jobs.queued).toHaveLength(1);

    // Friday 15:00
    setClock(new Date(2026, 11, 18, 15, 0));
    await a.sync.pull('x');
    expect(await open(a.b)).toHaveLength(1);
    setClock(new Date(2026, 11, 21, 14, 59));
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([]);
    // nothing in the folder changed: the time alone is enough
    setClock(new Date(2026, 11, 21, 15, 0));
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([
      ['capture', SOURCE, { front: true, replays: 1 }],
    ]);
  });

  it('jobs are counted by what the runner takes as the same job', () => {
    expect(jobKey({ kind: 'write', source: null, target: 'reads/r.md' })).toBe(
      'write:reads/r.md',
    );
    expect(jobKey({ kind: 'sync', source: null, target: null })).toBe('sync:');
  });
});

describe('a note a merge kept', () => {
  it.each(['a', 'b'])(
    'is captured only where the lost edit was made, whoever merges first (%s)',
    async (first) => {
      const a = await laptop(await starter());
      const b = await laptop(await joiner('b'));
      await commit(a.b, 'wiki/x.md', 'a wins\n', { at: T0 });
      await commit(b.b, 'wiki/x.md', 'b by hand\n', { at: T0 + 60 });
      const [one, two] = first === 'a' ? [b, a] : [a, b];
      await one.sync.pull('x');
      await two.sync.pull('x');
      await one.sync.pull('x');
      expect(await head(a.b.dir)).toBe(await head(b.b.dir));
      const [note] = await fs.readdir(path.join(b.b.dir, 'sources/notes'));
      expect(b.jobs.queued).toEqual([['capture', `sources/notes/${note}`, {}]]);
      expect(a.jobs.queued).toEqual([]);
      await b.sync.pull('x', { byHand: true });
      expect(b.jobs.queued).toHaveLength(1);
    },
  );
});

it('a kept note is captured also when the record cannot be read after the exchange', async () => {
  const a = await laptop(await starter());
  const b = await laptop(await joiner('b'));
  await commit(a.b, 'wiki/x.md', 'a wins\n', { at: T0 });
  await commit(b.b, 'wiki/x.md', 'b by hand\n', { at: T0 + 60 });
  await a.sync.pull('x');
  const real = plainGit.run.bind(plainGit);
  let records = -1;
  b.run.mockImplementation((cwd, args, o) => {
    // the exchange reads its losses last, then reads and writes the record once
    if (args.includes('--fixed-strings')) records = 0;
    if (records >= 0 && args.includes('shellie-folder.json') && ++records > 2)
      return Promise.reject(new Error('git is in trouble'));
    return real(cwd, args, o);
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await b.sync.pull('x');
  log.mockRestore();
  b.run.mockImplementation(real);
  expect(records).toBeGreaterThan(2);
  const [note] = await fs.readdir(path.join(b.b.dir, 'sources/notes'));
  expect(b.jobs.queued).toEqual([['capture', `sources/notes/${note}`, {}]]);
});

describe("a colleague's source left uncaptured", () => {
  it('is captured by the keeper an hour after it was first seen, however old its commit', async () => {
    const a = await laptop(
      await starter({
        'brain/origin.json': ORIGIN,
        'brain/state.json': '{}',
      }),
    );
    const b = await laptop(await joiner('b'));
    await commit(b.b, SOURCE, 'a note\n', { at: T0 });
    await b.sync.pull('x');
    await a.sync.pull('x');
    later(HOUR);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([]);
    later(15 * MIN);
    await a.sync.pull('x');
    expect(a.jobs.queued).toEqual([['capture', SOURCE, { background: true }]]);
    later(HOUR);
    await b.sync.pull('x');
    expect(b.jobs.queued).toEqual([]);
  });
});
