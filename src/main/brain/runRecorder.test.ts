import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../shared/brain';
import { RunLog } from './runLog';
import { createRunRecorder } from './runRecorder';

const NOW = new Date('2026-12-13T12:00:00.000Z');

let dir: string;
let log: RunLog;
let now: Date;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'run-recorder-'));
  now = NOW;
  log = new RunLog({ dir, now: () => now });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const job = (over: Partial<BrainJob> = {}): BrainJob => ({
  id: 'b:job-1:1',
  brainId: 'b',
  kind: 'capture',
  source: 'sources/a.md',
  status: 'done',
  startedAt: '2026-12-13T11:58:00.000Z',
  endedAt: '2026-12-13T11:59:00.000Z',
  sessionId: 'sess-1',
  result: 'Captured 2 sources',
  error: null,
  background: false,
  agent: 'claude',
  model: null,
  replays: 0,
  ...over,
});

describe('createRunRecorder', () => {
  it.each([
    ['done', 'Captured 2 sources', 'changed'],
    ['done', 'Nothing to tidy', 'nothing'],
    ['done', 'Nothing to re-evaluate', 'nothing'],
    ['failed', null, 'failed'],
    ['stopped', null, 'stopped'],
  ] as const)(
    'a %s job (%s) is logged as %s',
    async (status, result, outcome) => {
      const runs = createRunRecorder({ log, now: () => now });
      runs.job(job({ status, result }));
      expect(await log.read('b')).toEqual([
        {
          id: 'b:job-1:1',
          brainId: 'b',
          channel: 'files',
          outcome,
          startedAt: '2026-12-13T11:58:00.000Z',
          at: '2026-12-13T11:59:00.000Z',
          sessionId: 'sess-1',
          byHand: false,
          counts: {},
        },
      ]);
    },
  );

  it('logs nothing for a job that has not ended', async () => {
    const runs = createRunRecorder({ log, now: () => now });
    runs.job(job({ status: 'running', endedAt: null }));
    runs.job(job({ status: 'queued', endedAt: null }));
    expect(await log.read('b')).toEqual([]);
  });

  it('a job is by hand when it was queued by hand, whatever its lane', async () => {
    const runs = createRunRecorder({ log, now: () => now });
    // Run now's book job: background, by hand.
    runs.job(
      job({
        id: 'book',
        kind: 'sync',
        source: null,
        background: true,
        byHand: true,
      }),
    );
    // The scheduler's digest: not background, not by hand.
    runs.job(job({ id: 'digest', kind: 'digest', source: null }));
    runs.job(job({ id: 'hand', kind: 'tidy', source: null, byHand: true }));
    const read = await log.read('b');
    expect(read.map((r) => [r.id, r.byHand])).toEqual([
      ['book', true],
      ['digest', false],
      ['hand', true],
    ]);
  });

  it('a sync queued by a wiki refresh lands on the wiki channel, another on files', async () => {
    const runs = createRunRecorder({ log, now: () => now });
    runs.job(
      job({ id: 'refresh', kind: 'sync', source: null, cause: 'refresh' }),
    );
    runs.job(job({ id: 'plain', kind: 'sync', source: null }));
    runs.job(job({ id: 'tidy', kind: 'tidy', source: null }));
    const read = await log.read('b');
    expect(read.map((r) => [r.id, r.channel])).toEqual([
      ['refresh', 'wiki'],
      ['plain', 'files'],
      ['tidy', 'tidy'],
    ]);
  });

  it('a job turned to failed after it finished ends as one failed run', async () => {
    const runs = createRunRecorder({ log, now: () => now });
    const j = job();
    runs.job(j);
    j.status = 'failed';
    j.error = 'Ran again';
    runs.job(j);
    const read = await log.read('b');
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ id: 'b:job-1:1', outcome: 'failed' });
  });

  it('waited is logged once per job per day however often the queue is pumped', async () => {
    const append = vi.spyOn(log, 'append');
    const runs = createRunRecorder({ log, now: () => now });
    const paused = job({
      status: 'paused',
      startedAt: null,
      endedAt: null,
      sessionId: null,
      result: null,
      background: true,
    });
    runs.waited(paused);
    runs.waited(paused);
    runs.waited(paused);
    expect(append).toHaveBeenCalledTimes(1);
    expect(await log.read('b')).toEqual([
      {
        id: 'b:job-1:1-waited-2026-12-13',
        brainId: 'b',
        channel: 'files',
        outcome: 'waited',
        startedAt: null,
        at: NOW.toISOString(),
        sessionId: null,
        byHand: false,
        counts: {},
      },
    ]);
    // The next day it waits again: a new run.
    now = new Date('2026-12-14T12:00:00.000Z');
    runs.waited(paused);
    const read = await log.read('b');
    expect(read.map((r) => r.id)).toEqual([
      'b:job-1:1-waited-2026-12-13',
      'b:job-1:1-waited-2026-12-14',
    ]);
  });

  it('record fills in the time when none is given and keeps one that is', async () => {
    const runs = createRunRecorder({ log, now: () => now });
    runs.record({
      id: 'refresh-1',
      brainId: 'b',
      channel: 'wiki',
      outcome: 'changed',
      startedAt: null,
      sessionId: null,
      byHand: true,
      counts: { pages: 3 },
    });
    runs.record({
      id: 'refresh-2',
      brainId: 'b',
      channel: 'wiki',
      outcome: 'nothing',
      startedAt: null,
      sessionId: null,
      byHand: false,
      counts: {},
      at: '2026-12-13T10:00:00.000Z',
    });
    const read = await log.read('b');
    expect(read.map((r) => [r.id, r.at, r.counts])).toEqual([
      ['refresh-1', NOW.toISOString(), { pages: 3 }],
      ['refresh-2', '2026-12-13T10:00:00.000Z', {}],
    ]);
  });

  it('a log that cannot be written does not throw into the caller', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = {
      append: () => {
        throw new Error('disk full');
      },
    } as unknown as RunLog;
    const runs = createRunRecorder({
      log: broken,
      now: () => {
        throw new Error('no clock');
      },
    });
    expect(() => runs.job(job())).not.toThrow();
    expect(() => runs.waited(job({ status: 'paused' }))).not.toThrow();
    expect(() =>
      runs.record({
        id: 'x',
        brainId: 'b',
        channel: 'wiki',
        outcome: 'failed',
        startedAt: null,
        sessionId: null,
        byHand: false,
        counts: {},
      }),
    ).not.toThrow();
    expect(err).toHaveBeenCalledTimes(3);
  });
});
