import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain, BrainJob } from '../../../shared/brain';
import type { Repo, Task } from '../../../shared/types';
import { GitClient, GitError, GitTimeoutError } from '../../services/GitClient';
import type { FoundSession } from '../../sessions/allSessions';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { scaffoldBrain } from '../scaffold';
import { readSightings, readWays, setWay } from './store';
import { claudeKeepsDays, createWaysActions, gitTopOf } from './training';
import { createWaysHooks } from './waysHooks';
import { stagedKey, WaysQueue } from './WaysQueue';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
let data: string;
let brainDir: string;
let shop: string;
let other: string;

beforeEach(async () => {
  data = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-train-'));
  brainDir = makeRepo('brain');
  shop = makeRepo('shop');
  other = makeRepo('other');
});
afterEach(async () => {
  cleanupTempRepos();
  await fs.rm(data, { recursive: true, force: true });
});

let n = 0;
const session = (over: Partial<FoundSession>): FoundSession => ({
  agent: 'claude',
  id: `s${++n}`,
  folder: shop,
  branch: 'feature/basket',
  first: NOW - 2 * DAY,
  last: NOW - 2 * DAY,
  typed: 5,
  title: null,
  ...over,
});
const brain = (id: string) => ({ id, path: brainDir }) as Brain;
const way = (title: string, known: string | null = null) => ({
  known,
  title,
  when: `When ${title}.`,
  steps: [{ do: `Do ${title}.`, needs: '', outside: false }],
  ends: '',
});

function setup(sessions: FoundSession[]) {
  const queue = new WaysQueue(path.join(data, 'ways.json'));
  const jobs: BrainJob[] = [];
  const events: unknown[] = [];
  const hooks = createWaysHooks({
    git,
    brainDir: () => brainDir,
    runner: () => ({
      jobs: () => jobs,
      enqueue: (brainId, kind, _source, o) => {
        const job = {
          id: `j${jobs.length}`,
          brainId,
          kind,
          status: 'queued',
          input: o?.input,
        } as BrainJob;
        jobs.push(job);
        return job;
      },
      stopJob: (_b, id) => {
        const job = jobs.find((j) => j.id === id);
        if (job) job.status = 'stopped';
        return !!job;
      },
    }),
    queue,
    turns: async () => [],
    matcher: () => null,
    installId: async () => 'aaaaaaaa-1111',
  });
  const own = {
    folders: [path.join(data, 'bots')],
    sessionIds: new Set(['bot-1']),
    titles: [],
  };
  const topOf = vi.fn(gitTopOf(git));
  const clock = { now: NOW };
  const actions = createWaysActions({
    git,
    queue,
    hooks,
    sessions: async () => sessions,
    ownRuns: async () => own,
    tasks: () => [] as Task[],
    repos: () =>
      [
        { id: 'r1', path: shop },
        { id: 'r2', path: other },
      ] as Repo[],
    // Brain b1 is of the shop, b2 of the other project.
    reposOf: (b) => (b.id === 'b1' ? ['r1'] : ['r2']),
    brains: () => [
      { id: 'b1', path: brainDir },
      { id: 'b2', path: path.join(data, 'brain-2') },
    ],
    topOf,
    claudeKeepsDays: async () => 30,
    installId: async () => 'aaaaaaaa-1111',
    now: () => new Date(clock.now),
    event: (name, props) => events.push([name, props]),
  });
  /** As the runner ends a job. */
  const fail = (job: BrainJob, reason: BrainJob['reason']) => {
    Object.assign(job, { status: 'failed', failedIn: 'agent', reason });
    hooks.afterJob(job);
  };
  return { queue, hooks, jobs, events, actions, sessions, topOf, clock, fail };
}
const commits = async () =>
  Number((await git.run(brainDir, ['rev-list', '--count', 'HEAD'])).trim());

describe('the training', () => {
  it('counts the work of this project, per agent, and lists what was not placed', async () => {
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([
      session({ id: 'a' }),
      session({ id: 'b', agent: 'opencode', first: NOW - 9 * DAY }),
      session({ id: 'c', branch: 'feature/pay' }),
      session({ id: 'short', branch: 'feature/tiny', typed: 2 }),
      session({ id: 'bot-1', branch: 'feature/bot' }),
      session({ folder: path.join(data, 'bots', 'x') }),
      session({ folder: other }),
      session({ folder: loose, branch: null }),
    ]);
    expect(await t.actions.survey(brain('b1'))).toEqual({
      work: 2,
      sessions: { claude: 2, opencode: 1 },
      from: '2026-12-15',
      notPlaced: [{ folder: loose, sessions: 1, assignable: true }],
      byHand: [],
      alreadyRead: 0,
      claudeKeepsDays: 30,
    });
    expect(t.events).toEqual([
      ['brain.ways', { action: 'survey', work: 2, ways: 0, dropped: 0 }],
    ]);
  });

  it('takes a folder by hand, for one brain only, and gives it back', async () => {
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([session({ id: 'l', folder: loose, branch: null })]);
    const [one, two] = [brain('b1'), brain('b2')];
    // Only a folder it offered.
    await expect(t.actions.place(one, data, true)).rejects.toThrow();
    await t.actions.survey(one);
    await t.actions.survey(two);
    await t.actions.place(one, loose, true);
    expect(await t.actions.survey(one)).toMatchObject({
      work: 1,
      notPlaced: [],
      byHand: [loose],
    });
    // Offered to the other brain before: it may not take it now.
    await expect(t.actions.place(two, loose, true)).rejects.toThrow(
      'another brain',
    );
    expect(await t.actions.survey(two)).toMatchObject({
      work: 0,
      notPlaced: [],
    });
    expect(await t.actions.train(one)).toEqual({ work: 1 });
    expect(t.queue.pending('b1')).toMatchObject([
      {
        work: expect.stringMatching(/^branch-main-\d{4}-\d{2}-\d{2}$/),
        repoIds: [],
        from: 'training',
      },
    ]);
    await t.actions.place(one, loose, false);
    expect(t.queue.placedByHand('b1')).toEqual([]);
    // Its work is not read any more.
    expect(t.queue.pending('b1')).toEqual([]);
    expect(t.jobs.map((j) => j.status)).toEqual(['stopped']);
    expect((await t.actions.survey(two)).notPlaced).toHaveLength(1);
  });

  it('takes back only the folder’s own sessions of work it shares, and keeps what waits for a look', async () => {
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([
      session({ id: 'l', folder: loose, branch: 'x' }),
      session({ id: 'r', branch: 'x' }),
    ]);
    const one = brain('b1');
    await t.actions.survey(one);
    await t.actions.place(one, loose, true);
    await t.actions.train(one);
    await t.queue.stageDone(
      'b1',
      { work: 'w', title: 'w', ways: [way('a')] },
      [],
    );
    await t.actions.place(one, loose, false);
    expect(t.queue.pending('b1').map((w) => w.sessions)).toEqual([
      [{ agent: 'claude', id: 'r' }],
    ]);
    // The job that was told of both is stopped, another reads what is left.
    expect(t.jobs.map((j) => j.status)).toEqual(['stopped', 'queued']);
    expect(t.queue.staged('b1')).toHaveLength(1);
    expect(t.queue.training('b1')).toEqual({ waiting: 1, done: 0, of: 1 });
  });

  it('gives by hand neither a folder in a repository it knows nor a brain’s', async () => {
    const gone = path.join(shop, 'gone');
    const inBrain = path.join(brainDir, 'wiki');
    await fs.mkdir(inBrain);
    const t = setup([session({ folder: gone }), session({ folder: inBrain })]);
    const s = await t.actions.survey(brain('b1'));
    expect(s.notPlaced).toEqual([
      { folder: gone, sessions: 1, assignable: false },
    ]);
    for (const folder of [gone, inBrain, brainDir])
      await expect(t.actions.place(brain('b1'), folder, true)).rejects.toThrow(
        'it cannot be given by hand',
      );
    expect(t.queue.byHand()).toEqual([]);
  });

  it('a folder below one given by hand stays free for another brain', async () => {
    const work = path.join(data, 'work');
    const customer = path.join(work, 'other-customer');
    await fs.mkdir(customer, { recursive: true });
    const t = setup([
      session({ folder: work, branch: null }),
      session({ folder: customer, branch: null }),
    ]);
    const [one, two] = [brain('b1'), brain('b2')];
    await t.actions.survey(one);
    await t.actions.survey(two);
    await t.actions.place(one, work, true);
    expect(await t.actions.survey(one)).toMatchObject({
      work: 1,
      notPlaced: [{ folder: customer }],
    });
    await t.actions.place(two, customer, true);
    expect((await t.actions.survey(one)).work).toBe(1);
    expect((await t.actions.survey(two)).work).toBe(1);
  });

  it('is paused after a usage limit, says why, and goes on where it was', async () => {
    const t = setup(
      ['a', 'b', 'c'].map((branch, i) =>
        session({ id: branch, branch, last: NOW - i * DAY }),
      ),
    );
    const one = brain('b1');
    await t.actions.train(one);
    await t.queue.stageDone(
      'b1',
      { work: 'branch-a', title: 'a', ways: [way('one')] },
      ['a'],
    );
    t.jobs[0].status = 'done';
    t.fail(t.jobs[1], 'out-of-usage');
    expect((await t.actions.view(one)).training).toEqual({
      state: 'running',
      done: 1,
      of: 3,
      reason: null,
    });
    t.fail(t.jobs[2], 'not-signed-in');
    expect((await t.actions.view(one)).training).toEqual({
      state: 'paused',
      done: 1,
      of: 3,
      reason: 'sign-in',
    });
    const [staged] = t.queue.staged('b1')[0].ways;
    await expect(t.actions.accept(one, [staged.id], [])).rejects.toThrow(
      'Wait until the training has finished, or stop it first.',
    );
    t.sessions.push(session({ id: 'd', branch: 'd' }));
    expect(await t.actions.train(one)).toEqual({ work: 3 });
    expect(t.jobs.slice(3).map((j) => j.input)).toEqual([
      '{"work":"branch-b"}',
      '{"work":"branch-c"}',
      '{"work":"branch-d"}',
    ]);
    expect((await t.actions.view(one)).training).toEqual({
      state: 'running',
      done: 1,
      of: 4,
      reason: null,
    });
    expect(await t.actions.train(one)).toEqual({ work: 0 });
    await expect(t.actions.accept(one, [staged.id], [])).rejects.toThrow();
    t.fail(t.jobs[3], 'out-of-usage');
    t.fail(t.jobs[4], 'out-of-usage');
    t.fail(t.jobs[5], 'out-of-usage');
    expect((await t.actions.view(one)).training.reason).toBe('usage');
  });

  it('counts from nothing after a training that finished', async () => {
    const t = setup([
      session({ id: 'a', branch: 'a' }),
      session({ id: 'b', branch: 'b' }),
    ]);
    const one = brain('b1');
    await t.actions.train(one);
    await t.queue.done('b1', 'branch-a', ['a']);
    await t.queue.done('b1', 'branch-b', ['b']);
    expect(t.queue.training('b1')).toEqual({ waiting: 0, done: 2, of: 2 });
    t.sessions.push(session({ id: 'c', branch: 'c' }));
    await t.actions.train(one);
    expect(t.queue.training('b1')).toEqual({ waiting: 1, done: 0, of: 1 });
  });

  it('starts on git’s word of now, never on the survey’s', async () => {
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([session({ folder: loose, branch: 'x' })]);
    // At the survey it is a worktree of the shop; then something else took its place.
    const real = gitTopOf(git);
    let inShop = true;
    t.topOf.mockImplementation((folder) =>
      real(folder === loose && inShop ? shop : folder),
    );
    expect((await t.actions.survey(brain('b1'))).work).toBe(1);
    inShop = false;
    expect(await t.actions.train(brain('b1'))).toEqual({ work: 0 });
  });

  it('neither lists nor gives by hand a brain Shellie no longer has', async () => {
    const old = path.join(data, 'old-brain');
    await scaffoldBrain(git, old, 'Old');
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([
      session({ folder: old }),
      session({ folder: path.join(old, 'wiki') }),
      session({ folder: path.join(old, 'gone', 'deep') }),
      session({ folder: loose }),
    ]);
    const s = await t.actions.survey(brain('b1'));
    expect(s.notPlaced.map((f) => f.folder)).toEqual([loose]);
    await expect(t.actions.place(brain('b1'), old, true)).rejects.toThrow(
      'it cannot be given by hand',
    );
    // One that became a brain after the survey too.
    await scaffoldBrain(git, loose, 'New');
    await expect(t.actions.place(brain('b1'), loose, true)).rejects.toThrow(
      'it cannot be given by hand',
    );
  });

  it('asks git about a folder once in ten minutes, but again after a failure', async () => {
    const loose = path.join(data, 'loose');
    await fs.mkdir(loose);
    const t = setup([session({ folder: loose }), session({})]);
    const real = gitTopOf(git);
    let failed = false;
    t.topOf.mockImplementation(async (folder) => {
      if (folder !== loose || failed) return real(folder);
      failed = true;
      throw new GitTimeoutError('git timed out');
    });
    await t.actions.survey(brain('b1'));
    const asked = t.topOf.mock.calls.length;
    await t.actions.survey(brain('b1'));
    // Only the one that failed.
    expect(t.topOf.mock.calls.length).toBe(asked + 1);
    await t.actions.survey(brain('b2'));
    expect(t.topOf.mock.calls.length).toBe(asked + 1);
    t.clock.now += 11 * 60_000;
    await t.actions.survey(brain('b1'));
    expect(t.topOf.mock.calls.length).toBeGreaterThan(asked + 1);
  });

  it('queues only this project’s unread work, newest first, once', async () => {
    const t = setup([
      session({ id: 'old', branch: 'a', last: NOW - 5 * DAY }),
      session({ id: 'read', branch: 'b' }),
      session({ id: 'new', branch: 'c', last: NOW }),
      session({ id: 'x', folder: other }),
      session({ id: 'up', branch: 'd' }),
    ]);
    await t.queue.done('b1', 'branch-b', ['read']);
    await t.hooks.learn({
      brainId: 'b1',
      work: 'branch-d',
      title: 'd',
      from: 'training',
      sessions: [{ agent: 'claude', id: 'up' }],
      repoIds: ['r1'],
    });
    await t.queue.failed('b1', 'branch-d');
    await t.queue.failed('b1', 'branch-d');
    t.jobs.length = 0;
    expect(await t.actions.survey(brain('b1'))).toMatchObject({
      work: 2,
      alreadyRead: 2,
    });
    const both = await Promise.all([
      t.actions.train(brain('b1')),
      t.actions.train(brain('b1')),
    ]);
    expect(both.map((r) => r.work).toSorted()).toEqual([0, 2]);
    expect(t.jobs.map((j) => j.input)).toEqual([
      '{"work":"branch-c"}',
      '{"work":"branch-a"}',
    ]);
    expect(await t.actions.view(brain('b1'))).toMatchObject({
      ready: true,
      training: { state: 'running', done: 0, of: 2 },
    });
  });

  it('goes on after a quit in the middle, and stops without losing what waits for a look', async () => {
    const all = ['a', 'b', 'c'].map((branch, i) =>
      session({ id: branch, branch, last: NOW - i * DAY }),
    );
    const t = setup(all);
    await t.actions.train(brain('b1'));
    await t.queue.stageDone(
      'b1',
      { work: 'branch-a', title: 'a', ways: [way('one')] },
      ['a'],
    );
    const next = setup(all);
    await next.queue.load();
    next.hooks.resume();
    expect(next.jobs.map((j) => j.input)).toEqual([
      '{"work":"branch-b"}',
      '{"work":"branch-c"}',
    ]);
    expect(await next.actions.train(brain('b1'))).toEqual({ work: 0 });
    expect(await next.actions.view(brain('b1'))).toMatchObject({
      training: { state: 'running', done: 1, of: 3 },
      staged: [{ work: 'branch-a' }],
    });
    await next.actions.stop(brain('b1'));
    expect(next.jobs.map((j) => j.status)).toEqual(['stopped', 'stopped']);
    expect(await next.actions.view(brain('b1'))).toMatchObject({
      training: { state: 'review', done: 1, of: 1 },
      staged: [{ work: 'branch-a' }],
    });
    // Stopped is not read: a new start takes it up again.
    expect(await next.actions.train(brain('b1'))).toEqual({ work: 2 });
  });

  it('adds the kept ways only, in one commit; a way that says the same as another is one page', async () => {
    const t = setup([]);
    const stage = async (work: string, ways: ReturnType<typeof way>[]) => {
      await t.queue.stageDone('b1', { work, title: work, ways }, []);
      return t.queue
        .staged('b1')
        .at(-1)!
        .ways.map((w) => w.id);
    };
    const [a, b] = await stage('w1', [way('a'), way('b')]);
    const [againA, againB] = await stage('w2', [
      way('same as a', stagedKey(a)),
      way('same as b', stagedKey(b)),
    ]);
    const [c] = await stage('w3', [way('c')]);
    const [later] = await stage('w4', [way('later', stagedKey(a))]);
    const before = await commits();
    expect(
      await t.actions.accept(brain('b1'), [a, againA, againB], [b, c]),
    ).toEqual({ ways: 2 });
    expect(await commits()).toBe(before + 1);
    expect(
      (await readWays(brainDir)).map((w) => [
        w.page,
        w.seenIn.map((s) => s.work).sort(),
      ]),
    ).toEqual([
      ['wiki/way-a.md', ['w1', 'w2']],
      ['wiki/way-same-as-b.md', ['w2']],
    ]);
    expect((await readSightings(brainDir)).map((s) => s.from)).toEqual([
      'training',
      'training',
    ]);
    expect(t.events.at(-1)).toEqual([
      'brain.ways',
      { action: 'accepted', work: 2, ways: 2, dropped: 2 },
    ]);
    // What still waits names the page now.
    expect(t.queue.staged('b1')).toMatchObject([
      { work: 'w4', ways: [{ id: later, known: 'wiki/way-a.md' }] },
    ]);
    await t.actions.accept(brain('b1'), [later], []);
    expect(await readWays(brainDir)).toHaveLength(2);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('makes no double of a page with the same words, and no commit when nothing is kept', async () => {
    const t = setup([]);
    const s = { title: 'w', ways: [way('a')] };
    await t.queue.stageDone('b1', { work: 'w1', ...s }, []);
    await t.queue.stageDone('b1', { work: 'w2', ...s }, []);
    const ids = t.queue.staged('b1').flatMap((x) => x.ways.map((w) => w.id));
    expect(await t.actions.accept(brain('b1'), ids, [])).toEqual({ ways: 1 });
    await t.queue.stageDone('b1', { work: 'w3', ...s }, []);
    const [third] = t.queue.staged('b1')[0].ways;
    await t.actions.accept(brain('b1'), [third.id], []);
    expect(await readWays(brainDir)).toMatchObject([
      { page: 'wiki/way-a.md', seenIn: [{}, {}, {}] },
    ]);
    await t.queue.stageDone('b1', { work: 'w4', ...s }, []);
    const before = await commits();
    const [fourth] = t.queue.staged('b1')[0].ways;
    expect(await t.actions.accept(brain('b1'), [], [fourth.id])).toEqual({
      ways: 0,
    });
    expect(await commits()).toBe(before);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('a way that says the same as one a person removed stays out', async () => {
    const t = setup([]);
    await t.queue.stageDone(
      'b1',
      { work: 'w1', title: 'w', ways: [way('a')] },
      [],
    );
    await t.actions.accept(
      brain('b1'),
      [t.queue.staged('b1')[0].ways[0].id],
      [],
    );
    await t.queue.stageDone(
      'b1',
      { work: 'w2', title: 'w', ways: [way('x', 'wiki/way-a.md')] },
      [],
    );
    await setWay(git, brainDir, 'wiki/way-a.md', 'removed');
    const [x] = t.queue.staged('b1')[0].ways;
    expect(await t.actions.accept(brain('b1'), [x.id], [])).toEqual({
      ways: 0,
    });
    expect(await readWays(brainDir)).toHaveLength(1);
  });

  it('pins and rewrites a way in one line each, clipped, and touches no other page', async () => {
    const t = setup([]);
    await t.queue.stageDone(
      'b1',
      { work: 'w1', title: 'w', ways: [way('a')] },
      [],
    );
    await t.actions.accept(
      brain('b1'),
      [t.queue.staged('b1')[0].ways[0].id],
      [],
    );
    await t.actions.set(brain('b1'), 'wiki/way-a.md', 'pinned');
    await t.actions.save(brain('b1'), 'wiki/way-a.md', {
      when: 'One\ntwo',
      do: 'x'.repeat(900),
    });
    const [row] = await readWays(brainDir);
    expect(row).toMatchObject({
      state: 'pinned',
      when: 'One two',
      setByPerson: true,
    });
    expect(row.steps).toHaveLength(1);
    expect(row.steps[0].do).toHaveLength(200);
    await expect(
      t.actions.set(brain('b1'), 'wiki/orders.md', 'removed'),
    ).rejects.toThrow();
    await expect(
      t.actions.set(brain('b1'), 'wiki/way-a.md', 'gone' as never),
    ).rejects.toThrow();
  });
});

describe('gitTopOf', () => {
  it('gives git a time limit, and tells no repository from no answer', async () => {
    const commonDir = vi.fn(async () => '/made-up/.git');
    const remoteUrl = vi.fn(async () => 'https://example.test/x.git');
    const topOf = gitTopOf({ commonDir, remoteUrl });
    expect(await topOf('/made-up')).toEqual({
      commonDir: '/made-up/.git',
      remote: 'https://example.test/x.git',
    });
    expect(commonDir).toHaveBeenCalledWith('/made-up', { timeoutMs: 5000 });
    expect(remoteUrl).toHaveBeenCalledWith('/made-up', 'origin', {
      timeoutMs: 5000,
    });
    commonDir.mockRejectedValueOnce(
      new GitError([], 'fatal: not a git repository', 128),
    );
    expect(await topOf('/made-up')).toBeNull();
    remoteUrl.mockRejectedValueOnce(new GitTimeoutError('late'));
    await expect(topOf('/made-up')).rejects.toThrow('late');
  });

  it('a git past its time limit throws in both calls', async () => {
    const client = new GitClient();
    const run = vi
      .spyOn(client, 'run')
      .mockRejectedValue(new GitTimeoutError('late'));
    const o = { timeoutMs: 50 };
    await expect(client.commonDir(data, o)).rejects.toThrow('late');
    await expect(client.remoteUrl(data, 'origin', o)).rejects.toThrow('late');
    expect(run.mock.calls.map((c) => c[2])).toEqual([o, o]);
  });
});

describe('claudeKeepsDays', () => {
  it('reads cleanupPeriodDays, null when it is not there', async () => {
    const file = path.join(data, 'settings.json');
    expect(await claudeKeepsDays(file)).toBeNull();
    await fs.writeFile(file, '{"theme":"dark"}');
    expect(await claudeKeepsDays(file)).toBeNull();
    await fs.writeFile(file, '{"cleanupPeriodDays":365}');
    expect(await claudeKeepsDays(file)).toBe(365);
  });
});
