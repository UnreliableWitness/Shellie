import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BrainOptionsSchema,
  type Brain,
  type BrainJob,
} from '../../shared/brain';
import type { Gathered } from './mapFiles';
import { createMapHooks, MAP_EVERY_MS, readMapFile } from './mapHooks';

let dir: string;
let brain: Brain;
let jobs: BrainJob[];
let now: number;
let commits: Record<string, string>;
let gathered: Gathered;
let automatic: boolean;
let repoCount: number;
let asked: number;

const make = () =>
  createMapHooks({
    brains: { get: (id) => (id === brain.id ? brain : undefined) },
    runner: () => ({
      jobs: () => jobs,
      enqueue: (brainId, kind, _s, o) => {
        const j = {
          id: `j${jobs.length + 1}`,
          brainId,
          kind,
          status: 'queued',
          background: o?.background ?? false,
        } as BrainJob;
        jobs.unshift(j);
        return j;
      },
    }),
    repos: () =>
      Array.from({ length: repoCount }, (_, i) => ({
        name: i ? `r${i}` : 'web',
        path: '/x',
        baseBranch: 'main',
      })),
    commits: async () => {
      asked++;
      return commits;
    },
    gather: async (_repos, dest) => {
      fs.mkdirSync(path.join(dest, 'web'), { recursive: true });
      fs.writeFileSync(path.join(dest, 'web/main.bicep'), 'x');
      return gathered;
    },
    automatic: () => automatic,
    now: () => now,
  });
const mapJob = (id: string, over: Partial<BrainJob> = {}) =>
  ({ id, brainId: 'b1', kind: 'map', status: 'running', ...over }) as BrainJob;
const laidOut = () => fs.existsSync(path.join(dir, '.map'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-maphooks-'));
  fs.mkdirSync(path.join(dir, 'brain'));
  brain = {
    id: 'b1',
    path: dir,
    connectionId: 'c1',
    archived: false,
    templatesVersion: 13,
    options: BrainOptionsSchema.parse({}),
  } as Brain;
  jobs = [];
  now = Date.parse('2026-12-10T10:00:00Z');
  commits = { web: 'aaa1111' };
  gathered = {
    repos: [{ name: 'web', commit: 'aaa1111', files: 1, left: 0 }],
    notes: [],
  };
  automatic = true;
  repoCount = 1;
  asked = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the map job', () => {
  it('is not asked about other jobs', async () => {
    expect(
      await make().promptFor(mapJob('x', { kind: 'lint' })),
    ).toBeUndefined();
  });

  it('gets the repository files laid out and is told which commit each is at', async () => {
    const prompt = await make().promptFor(mapJob('j1'));
    expect(prompt).toBe(
      `/map ${JSON.stringify([{ repo: 'web', commit: 'aaa1111', files: 1 }])}`,
    );
    expect(fs.existsSync(path.join(dir, '.map/web/main.bicep'))).toBe(true);
  });

  it('by itself, has nothing to do when no repository could be read', async () => {
    gathered = { repos: [], notes: ['web is not on this computer'] };
    expect(
      await make().promptFor(mapJob('j1', { background: true })),
    ).toBeNull();
    expect(laidOut()).toBe(false);
  });

  it('asked for by a person, draws from the brain alone when no repository can be read', async () => {
    gathered = { repos: [], notes: ['web is not on this computer'] };
    const h = make();
    expect(await h.promptFor(mapJob('j1'))).toBe('/map []');
    expect(laidOut()).toBe(false);
    await h.stamp(mapJob('j1'));
    expect((await readMapFile(dir))?.repos).toEqual({});
  });

  it('before its commit: the files are gone and what was read is recorded', async () => {
    const h = make();
    await h.promptFor(mapJob('j1'));
    await h.stamp(mapJob('j1'));
    expect(laidOut()).toBe(false);
    expect(await readMapFile(dir)).toEqual({
      format: 1,
      at: '2026-12-10T10:00:00.000Z',
      repos: { web: 'aaa1111' },
    });
  });

  it('a job that failed or was stopped leaves no files and records nothing', async () => {
    const h = make();
    await h.promptFor(mapJob('j1'));
    await h.afterJob(mapJob('j1', { status: 'failed' }));
    expect(laidOut()).toBe(false);
    expect(await readMapFile(dir)).toBeNull();
  });

  it('what could not be read is said in its result', async () => {
    gathered = { ...gathered, notes: ['api is not on this computer'] };
    const h = make();
    await h.promptFor(mapJob('j1'));
    expect(h.notesFor('j1')).toEqual(['api is not on this computer']);
  });
});

describe('the map pass', () => {
  const record = (repos: Record<string, string>, at: number) =>
    fs.writeFileSync(
      path.join(dir, 'brain/map.json'),
      JSON.stringify({ format: 1, at: new Date(at).toISOString(), repos }),
    );

  it('queues one background map job when nothing was read yet', async () => {
    const h = make();
    await h.mapPass('b1');
    expect(jobs.map((j) => [j.kind, j.background])).toEqual([['map', true]]);
    expect(h.passRunning('b1')).toBe(true);
    await h.mapPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it('queues nothing while every repository is where the last pass read it', async () => {
    record({ web: 'aaa1111' }, now - 3 * MAP_EVERY_MS);
    await make().mapPass('b1');
    expect(jobs).toHaveLength(0);
  });

  it('queues one when a repository moved, but not within a day of the last pass', async () => {
    record({ web: 'old0000' }, now - MAP_EVERY_MS + 60_000);
    await make().mapPass('b1');
    expect(jobs).toHaveLength(0);
    now += 120_000;
    await make().mapPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it.each([
    [
      'skills older than v13',
      () => (brain = { ...brain, templatesVersion: 12 }),
    ],
    [
      'the option off',
      () =>
        (brain = {
          ...brain,
          options: { ...brain.options, mapByItself: false },
        }),
    ],
    ['an archived brain', () => (brain = { ...brain, archived: true })],
    [
      'a computer that does not run this brain’s automatic work',
      () => (automatic = false),
    ],
    ['no repository', () => (repoCount = 0)],
    ['no repository that can be read', () => (commits = {})],
    [
      'another job pending',
      () => jobs.push({ kind: 'capture', status: 'paused' } as BrainJob),
    ],
  ])('queues nothing with %s', async (_n, arrange) => {
    arrange();
    const before = jobs.length;
    await make().mapPass('b1');
    expect(jobs).toHaveLength(before);
  });

  it('after a map job that failed, waits a day before the next one by itself', async () => {
    const h = make();
    await h.promptFor(mapJob('j1'));
    await h.afterJob(mapJob('j1', { status: 'failed' }));
    await h.mapPass('b1');
    expect(jobs).toHaveLength(0);
    now += MAP_EVERY_MS + 1;
    await h.mapPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it('repositories that say nothing about the system are not read again until one moves', async () => {
    gathered = {
      repos: [{ name: 'web', commit: 'aaa1111', files: 0, left: 0 }],
      notes: [],
    };
    const h = make();
    expect(await h.promptFor(mapJob('j1', { background: true }))).toBeNull();
    expect(h.notesFor('j1')).toEqual([
      'Nothing in the repositories describes how the system is built',
    ]);
    await h.afterJob(mapJob('j1', { status: 'done' }));
    // Also after a restart, and after any number of days.
    now += 5 * MAP_EVERY_MS;
    await make().mapPass('b1');
    expect(jobs).toHaveLength(0);
    commits = { web: 'bbb2222' };
    await make().mapPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it.each(['stopped', 'failed'] as const)(
    'after a map job that was %s, waits a day, also across a restart',
    async (status) => {
      const h = make();
      await h.promptFor(mapJob('j1'));
      await h.afterJob(mapJob('j1', { status }));
      now += 60_000;
      await make().mapPass('b1');
      expect(jobs).toHaveLength(0);
      now += MAP_EVERY_MS;
      await make().mapPass('b1');
      expect(jobs).toHaveLength(1);
    },
  );

  it('a record dated in the future does not hold the pass back', async () => {
    record({ web: 'old0000' }, now + 30 * MAP_EVERY_MS);
    await make().mapPass('b1');
    expect(jobs).toHaveLength(1);
  });

  it('looks where the repositories are at most once an hour', async () => {
    record({ web: 'aaa1111' }, now - 3 * MAP_EVERY_MS);
    const h = make();
    await h.mapPass('b1');
    now += 15 * 60_000;
    await h.mapPass('b1');
    expect(asked).toBe(1);
    now += 60 * 60_000;
    await h.mapPass('b1');
    expect(asked).toBe(2);
  });
});
