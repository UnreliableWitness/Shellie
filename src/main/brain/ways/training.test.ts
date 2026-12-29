import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain, BrainJob } from '../../../shared/brain';
import type { Repo, Task } from '../../../shared/types';
import { whenOf, type StagedWay } from '../../../shared/ways';
import { GitClient, GitError, GitTimeoutError } from '../../services/GitClient';
import type { FoundSession } from '../../sessions/allSessions';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import {
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAYS_LEARNED_MESSAGE,
} from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import { keepLearned, keepUse, readSightings, readWays, setWay } from './store';
import { claudeKeepsDays, createWaysActions, gitTopOf } from './training';
import type { LearnedWay } from './waysAnswer';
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
const brain = (id: string, over: Partial<Brain> = {}) =>
  ({
    id,
    path: brainDir,
    options: { waysByItself: false },
    ...over,
  }) as Brain;
/** What `accept` is given to keep ways as they are. */
const as = (...ids: string[]) => ids.map((id) => ({ id }));
/** A way that waits, seen again. */
const seen = (known: string) => ({
  known,
  when: '',
  steps: [],
  ends: '',
});
const way = (title: string, known: string | null = null) => ({
  known,
  when: `When ${title}.`,
  steps: [{ do: `Do ${title}.`, needs: '', outside: false }],
  ends: '',
});

function setup(
  sessions: FoundSession[],
  actionsGit: Pick<GitClient, 'run'> = git,
) {
  const queue = new WaysQueue(path.join(data, 'ways.json'));
  const jobs: BrainJob[] = [];
  const lane = { isHeld: false };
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
      held: () => lane.isHeld,
    }),
    queue,
    turns: async () => [],
    itemText: async () => '',
    matcher: () => null,
    usesReady: () => true,
    comments: async () => ({ comments: [], repoIds: [] }),
    canReview: () => true,
    knows: () => true,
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
    git: actionsGit,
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
    event: (...e) => events.push(e),
    automatic: async () => true,
  });
  /** As the runner ends a job. */
  const fail = (job: BrainJob, reason: BrainJob['reason']) => {
    Object.assign(job, { status: 'failed', failedIn: 'agent', reason });
    hooks.afterJob(job);
  };
  return {
    queue,
    hooks,
    jobs,
    lane,
    events,
    actions,
    sessions,
    topOf,
    clock,
    fail,
  };
}
const commits = async () =>
  Number((await git.run(brainDir, ['rev-list', '--count', 'HEAD'])).trim());

describe('the view', () => {
  it('says what changed this week', async () => {
    await scaffoldBrain(git, brainDir, 'b');
    const learned = (work: string, on: number, from: 'finish' | 'review') =>
      keepLearned(git, brainDir, {
        work,
        title: work,
        from,
        install: 'aaaaaaaa-1111',
        today: '2026-12-01',
        at: new Date(NOW - on * DAY).toISOString(),
        ways: [way('one', from === 'review' ? 'wiki/way-one.md' : null)],
      });
    await learned('item-1', 10, 'finish');
    await learned('item-2', 1, 'review');
    const t = setup([]);
    expect((await t.actions.view(brain('b1'))).week).toEqual({
      proven: [],
      doubtful: [],
      cameBack: [{ page: 'wiki/way-one.md', times: 1 }],
    });
  });
});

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
      [
        'brain.ways',
        {
          action: 'survey',
          work: 2,
          ways: 0,
          changes: 0,
          dropped: 0,
          fromReviews: 0,
        },
      ],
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
      { work: 'w', title: 'w', from: 'training', ways: [way('a')] },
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
      { work: 'branch-a', title: 'a', from: 'training', ways: [way('one')] },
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
      { work: 'branch-a', title: 'a', from: 'training', ways: [way('one')] },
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
      training: { state: 'idle', done: 1, of: 1 },
      staged: [{ work: 'branch-a' }],
    });
    // Stopped is not read: a new start takes it up again.
    expect(await next.actions.train(brain('b1'))).toEqual({ work: 2 });
  });

  it('waits for the launch to settle before it goes on, and is not paused meanwhile', async () => {
    const all = ['a', 'b'].map((branch, i) =>
      session({ id: branch, branch, last: NOW - i * DAY }),
    );
    await setup(all).actions.train(brain('b1'));
    const next = setup(all);
    await next.queue.load();
    let settle: () => void = () => undefined;
    const going = next.hooks.resume(new Promise<void>((r) => (settle = r)));
    const state = async () =>
      (await next.actions.view(brain('b1'))).training.state;
    expect(next.jobs).toEqual([]);
    expect(await state()).toBe('running');
    // Started by a person meanwhile: no second job for the same work, though one runs.
    await next.actions.train(brain('b1'));
    expect(next.jobs).toHaveLength(2);
    next.jobs[0].status = 'running';
    settle();
    await going;
    expect(next.jobs).toHaveLength(2);
    expect(await state()).toBe('running');
  });

  it('adds the kept ways only, in one commit; a way that says the same as another is one page', async () => {
    const t = setup([]);
    const stage = async (work: string, ways: LearnedWay[]) => {
      await t.queue.stageDone(
        'b1',
        { work, title: work, from: 'training', ways },
        [],
      );
      return t.queue
        .staged('b1')
        .at(-1)!
        .ways.map((w) => w.id);
    };
    const [a, b] = await stage('w1', [way('a'), way('b')]);
    const [againA, againB] = await stage('w2', [
      seen(stagedKey(a)),
      seen(stagedKey(b)),
    ]);
    const [c] = await stage('w3', [way('c')]);
    const [later] = await stage('w4', [seen(stagedKey(a))]);
    const before = await commits();
    expect(
      await t.actions.accept(brain('b1'), as(a, againA, againB), [b, c]),
    ).toEqual({ ways: 1, changes: 0, left: 0 });
    expect(await commits()).toBe(before + 1);
    expect(
      (await readWays(brainDir)).map((w) => [
        w.page,
        w.seenIn.map((s) => s.work).sort(),
      ]),
    ).toEqual([['wiki/way-a.md', ['w1', 'w2']]]);
    expect((await readSightings(brainDir)).map((s) => s.from)).toEqual([
      'training',
      'training',
    ]);
    expect(t.events.at(-1)).toEqual([
      'brain.ways',
      {
        action: 'accepted',
        work: 2,
        ways: 1,
        changes: 0,
        dropped: 2,
        fromReviews: 0,
      },
    ]);
    // What still waits names the page now.
    expect(t.queue.staged('b1')).toMatchObject([
      { work: 'w4', ways: [{ id: later, known: 'wiki/way-a.md' }] },
    ]);
    await t.actions.accept(brain('b1'), as(later), []);
    expect((await readWays(brainDir))[0].seenIn).toHaveLength(3);
    expect(await readWays(brainDir)).toHaveLength(1);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('makes no double of a page with the same words, and no commit when nothing is kept', async () => {
    const t = setup([]);
    const s = { title: 'w', from: 'training' as const, ways: [way('a')] };
    await t.queue.stageDone('b1', { work: 'w1', ...s }, []);
    await t.queue.stageDone('b1', { work: 'w2', ...s }, []);
    const ids = t.queue.staged('b1').flatMap((x) => x.ways.map((w) => w.id));
    expect(await t.actions.accept(brain('b1'), as(...ids), [])).toEqual({
      ways: 1,
      changes: 0,
      left: 0,
    });
    await t.queue.stageDone('b1', { work: 'w3', ...s }, []);
    const [third] = t.queue.staged('b1')[0].ways;
    await t.actions.accept(brain('b1'), as(third.id), []);
    expect(await readWays(brainDir)).toMatchObject([
      { page: 'wiki/way-a.md', seenIn: [{}, {}, {}] },
    ]);
    await t.queue.stageDone('b1', { work: 'w4', ...s }, []);
    const before = await commits();
    const [fourth] = t.queue.staged('b1')[0].ways;
    expect(await t.actions.accept(brain('b1'), [], [fourth.id])).toEqual({
      ways: 0,
      changes: 0,
      left: 0,
    });
    expect(await commits()).toBe(before);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('a way that says the same as one a person removed stays out', async () => {
    const t = setup([]);
    await t.queue.stageDone(
      'b1',
      { work: 'w1', title: 'w', from: 'training', ways: [way('a')] },
      [],
    );
    await t.actions.accept(
      brain('b1'),
      as(t.queue.staged('b1')[0].ways[0].id),
      [],
    );
    await t.queue.stageDone(
      'b1',
      {
        work: 'w2',
        title: 'w',
        from: 'training',
        ways: [seen('wiki/way-a.md')],
      },
      [],
    );
    await setWay(git, brainDir, 'wiki/way-a.md', 'removed');
    const [x] = t.queue.staged('b1')[0].ways;
    expect(await t.actions.accept(brain('b1'), as(x.id), [])).toEqual({
      ways: 0,
      changes: 0,
      left: 0,
    });
    expect(await readWays(brainDir)).toHaveLength(1);
  });

  it('pins and rewrites a way in one line each, clipped, and touches no other page', async () => {
    const t = setup([]);
    await t.queue.stageDone(
      'b1',
      { work: 'w1', title: 'w', from: 'training', ways: [way('a')] },
      [],
    );
    await t.actions.accept(
      brain('b1'),
      as(t.queue.staged('b1')[0].ways[0].id),
      [],
    );
    await t.actions.set(brain('b1'), 'wiki/way-a.md', 'pinned');
    await t.actions.save(brain('b1'), 'wiki/way-a.md', {
      when: 'One\ntwo',
      steps: [
        { do: 'x'.repeat(900), needs: 'A key', outside: true },
        { do: 'Then y', needs: '', outside: false },
      ],
      ends: 'It works',
    });
    const [row] = await readWays(brainDir);
    expect(row).toMatchObject({
      state: 'pinned',
      when: 'One two',
      setByPerson: true,
    });
    expect(row.ends).toBe('It works');
    expect(row.steps).toMatchObject([
      { needs: 'A key', outside: true },
      { do: 'Then y' },
    ]);
    expect(row.steps[0].do).toHaveLength(200);
    await expect(
      t.actions.save(brain('b1'), 'wiki/way-a.md', {
        when: 'x',
        do: 'y',
      } as never),
    ).rejects.toThrow('could not be read');
    await expect(
      t.actions.set(brain('b1'), 'wiki/orders.md', 'removed'),
    ).rejects.toThrow();
    await expect(
      t.actions.set(brain('b1'), 'wiki/way-a.md', 'gone' as never),
    ).rejects.toThrow();
  });
});

describe('the look', () => {
  const PAGE = 'wiki/way-a.md';
  const one = () => brain('b1');
  const words = (what: string) => ({
    when: `it is ${what}`,
    steps: [{ do: what, needs: 'A `key`', outside: true }],
    ends: `${what} works`,
  });
  type T = ReturnType<typeof setup>;
  const stage = async (
    t: T,
    work: string,
    ways: Omit<StagedWay, 'id'>[],
    from: 'finish' | 'training' = 'finish',
  ) => {
    await t.queue.stageDone('b1', { work, title: work, from, ways }, []);
    return t.queue
      .staged('b1')
      .at(-1)!
      .ways.map((w) => w.id);
  };
  /** A brain with the way `a`, seen in w0. */
  const withA = async (actionsGit: Pick<GitClient, 'run'> = git) => {
    const t = setup([], actionsGit);
    const ids = await stage(t, 'w0', [way('a')]);
    await t.actions.accept(one(), as(...ids), []);
    return t;
  };
  const subjects = async (count: number) =>
    (await git.run(brainDir, ['log', `-${count}`, '--format=%s']))
      .trim()
      .split('\n');

  it('takes the ways given while a training runs or is paused, and no others', async () => {
    const t = setup([
      session({ id: 'x', branch: 'x' }),
      session({ id: 'y', branch: 'y' }),
    ]);
    const [a, b] = await stage(t, 'w1', [way('a'), way('b')]);
    await t.actions.train(one());
    expect((await t.actions.view(one())).training.state).toBe('running');
    expect(await t.actions.accept(one(), as(a), [])).toEqual({
      ways: 1,
      changes: 0,
      left: 0,
    });
    expect((await readSightings(brainDir)).map((s) => s.from)).toEqual([
      'finish',
    ]);
    for (const j of t.jobs) t.fail(j, 'out-of-usage');
    const v = await t.actions.view(one());
    expect(v.training.state).toBe('paused');
    expect(v.staged.flatMap((s) => s.ways.map((w) => w.id))).toEqual([b]);
    await t.actions.accept(one(), as(b), []);
    expect(await readWays(brainDir)).toHaveLength(2);
  });

  it('writes a new way in the words a person made of it', async () => {
    const t = setup([]);
    const [a] = await stage(t, 'w1', [way('a')]);
    await t.actions.accept(one(), [{ id: a, way: words('Mine') }], []);
    expect(await readWays(brainDir)).toMatchObject([
      {
        page: 'wiki/way-it-is-mine.md',
        ...words('Mine'),
        setByPerson: true,
        seenIn: [{}],
      },
    ]);
    // Not as Shellie's own: a clash with a colleague's page would lose it.
    expect(await subjects(1)).toEqual([WAY_ADDED_MESSAGE]);
  });

  it('refuses a when without a word, a person’s or one that waits, before anything is written', async () => {
    const t = setup([]);
    const [a, b] = await stage(t, 'w1', [
      way('a'),
      { ...way('b'), when: '“…”' },
    ]);
    const before = await subjects(1);
    for (const keep of [
      [{ id: a, way: { ...words('Mine'), when: '?!' } }],
      [{ id: a }, { id: b }],
    ])
      await expect(t.actions.accept(one(), keep, [])).rejects.toThrow(
        'when it applies and what to do',
      );
    expect(await subjects(1)).toEqual(before);
    expect(t.queue.staged('b1')[0].ways).toHaveLength(2);
    // In a person's words it can go in.
    await t.actions.accept(one(), [{ id: b, way: words('Mine') }], []);
    expect(await readWays(brainDir)).toHaveLength(1);
  });

  it('leaves a change that says too little waiting, and does the rest', async () => {
    const t = await withA();
    const [bad, b, change] = await stage(t, 'w1', [
      { ...way('c', PAGE), when: '' },
      way('b'),
      way('d', PAGE),
    ]);
    const [repeat] = await stage(t, 'w2', [seen(stagedKey(bad))]);
    expect(
      await t.actions.accept(one(), as(bad, b, change, repeat), []),
    ).toEqual({ ways: 1, changes: 1, left: 2 });
    expect(await readWays(brainDir)).toMatchObject([
      { page: PAGE, when: 'When d.', seenIn: [{ work: 'w0' }, { work: 'w1' }] },
      { page: 'wiki/way-b.md' },
    ]);
    expect(
      t.queue.staged('b1').flatMap((s) => s.ways.map((w) => w.id)),
    ).toEqual([bad, repeat]);
  });

  it('puts a proposed change on its page, over what a person made of it meanwhile, and counts its work', async () => {
    const t = await withA();
    const change = { ...way('b', PAGE), ends: 'New end' };
    const [plain] = await stage(t, 'w1', [change]);
    await t.actions.save(one(), PAGE, words('Meanwhile'));
    expect(await t.actions.accept(one(), as(plain), [])).toEqual({
      ways: 0,
      changes: 1,
      left: 0,
    });
    expect(await subjects(2)).toEqual([
      WAYS_LEARNED_MESSAGE,
      WAY_CHANGED_MESSAGE,
    ]);
    const [row] = await readWays(brainDir);
    expect(row).toMatchObject({
      page: PAGE,
      title: 'B',
      when: change.when,
      steps: change.steps,
      ends: 'New end',
    });
    expect(row.seenIn.map((s) => s.work)).toEqual(['w0', 'w1']);
    expect(t.events.at(-1)).toEqual([
      'brain.ways',
      {
        action: 'accepted',
        work: 1,
        ways: 0,
        changes: 1,
        dropped: 0,
        fromReviews: 0,
      },
    ]);
  });

  it('tells per source what was ticked, left out and reworded, from skills 26 on', async () => {
    const t = await withA();
    const at26 = { ...one(), templatesVersion: 26 };
    const [b, c, d] = await stage(t, 'w1', [way('b'), way('c'), way('d')]);
    const [e] = await stage(t, 'w2', [way('e')]);
    const [f] = await stage(t, 'w3', [way('f')], 'training');
    await t.queue.reviewDone('b1', 'w1', { title: 'w1', ways: [way('g')] });
    const g = t.queue.staged('b1').at(-1)!.ways[0].id;
    await t.queue.stageReflect('b1', {
      work: 'reflect-2026-w52',
      title: 'The weekly look at the ways',
      ways: [{ ...way('a', PAGE), when: 'a sharper a' }],
    });
    const [w] = t.queue.staged('b1').at(-1)!.ways;
    const { known: _known, ...same } = way('c');
    const before = t.events.length;
    await t.actions.accept(
      at26,
      [{ id: b, way: words('mine') }, { id: c, way: same }, { id: w.id }],
      [d, e, f],
    );
    const [accepted, ...looks] = t.events.slice(before);
    expect(accepted).toEqual([
      'brain.ways',
      {
        action: 'accepted',
        work: 1,
        ways: 2,
        changes: 1,
        dropped: 3,
        fromReviews: 0,
      },
    ]);
    // The review's way was neither ticked nor left out: its source is not present.
    expect(looks).toEqual([
      [
        'brain.ways.look',
        { source: 'finish' },
        { ticked: 2, leftOut: 2, reworded: 1 },
      ],
      [
        'brain.ways.look',
        { source: 'training' },
        { ticked: 0, leftOut: 1, reworded: 0 },
      ],
      [
        'brain.ways.look',
        { source: 'weekly' },
        { ticked: 1, leftOut: 0, reworded: 0 },
      ],
    ]);
    await t.actions.accept(at26, as(g), []);
    expect(t.events.at(-1)).toEqual([
      'brain.ways.look',
      { source: 'review' },
      { ticked: 1, leftOut: 0, reworded: 0 },
    ]);
  });

  it("tells an agent's own route as a source of its own, and keeps it as any other", async () => {
    const t = await withA();
    const at27 = { ...one(), templatesVersion: 27 };
    const own = (name: string) => ({ ...way(name), own: true as const });
    const [b, c, d] = await stage(t, 'w1', [way('b'), own('c'), own('d')]);
    const before = t.events.length;
    await t.actions.accept(
      at27,
      [{ id: b }, { id: c, way: words('mine') }],
      [d],
    );
    expect(t.events.slice(before + 1)).toEqual([
      [
        'brain.ways.look',
        { source: 'finish' },
        { ticked: 1, leftOut: 0, reworded: 0 },
      ],
      [
        'brain.ways.look',
        { source: 'own' },
        { ticked: 1, leftOut: 1, reworded: 1 },
      ],
    ]);
    expect(await readWays(brainDir)).toHaveLength(3);
    // The one left out is not proposed again, whoever takes it.
    expect(t.queue.notWanted('b1')).toEqual([way('d').when]);
  });

  it("does not call an agent's own words a person's, unless the person changed them", async () => {
    const t = await withA();
    const own = (name: string, known: string | null = null) => ({
      ...way(name, known),
      own: true as const,
    });
    const setBy = async () =>
      Object.fromEntries(
        (await readWays(brainDir)).map((w) => [w.when, w.setByPerson]),
      );
    const asIs = ({ when, steps, ends }: ReturnType<typeof own>) => ({
      when,
      steps,
      ends,
    });
    const [b, c, d] = await stage(t, 'w1', [own('b'), own('c'), own('d')]);
    await t.actions.accept(
      one(),
      [
        { id: b },
        { id: c, way: asIs(own('c')) },
        { id: d, way: words('mine') },
      ],
      [],
    );
    expect(await setBy()).toEqual({
      [way('a').when]: false,
      [way('b').when]: false,
      [way('c').when]: false,
      [words('mine').when]: true,
    });
    const change = { ...own('a2', PAGE) };
    const [e] = await stage(t, 'w2', [change]);
    await t.actions.accept(one(), as(e), []);
    expect(await setBy()).toMatchObject({ [change.when]: false });
    // One the person asked for is theirs, as before.
    const [f] = await stage(t, 'w3', [way('a3', PAGE)]);
    await t.actions.accept(one(), as(f), []);
    expect(await setBy()).toMatchObject({ [way('a3').when]: true });
  });

  it("does not let an agent's own route change a way that was pinned since", async () => {
    const t = await withA();
    const [b, c] = await stage(t, 'w1', [
      { ...way('a2', PAGE), own: true as const },
      { ...way('a'), own: true as const },
    ]);
    await t.actions.set(one(), PAGE, 'pinned');
    const before = await readWays(brainDir);
    const other = { ...way('a'), ends: 'It is otherwise.' };
    expect(
      await t.actions.accept(one(), [{ id: b }, { id: c, way: other }], []),
    ).toEqual({ ways: 0, changes: 0, left: 2 });
    expect(await readWays(brainDir)).toEqual(before);
    // What a person asked for still may.
    const [d] = await stage(t, 'w2', [way('a3', PAGE)]);
    expect(await t.actions.accept(one(), as(d), [])).toMatchObject({
      changes: 1,
    });
  });

  it('tells no look below skills 26', async () => {
    const t = await withA();
    const [b] = await stage(t, 'w1', [way('b')]);
    const before = t.events.length;
    await t.actions.accept({ ...one(), templatesVersion: 25 }, as(b), []);
    expect(t.events.slice(before)).toMatchObject([['brain.ways', {}]]);
  });

  it('a sharper when of the weekly look changes the when alone, whatever became of the page since', async () => {
    const t = await withA();
    const proposed = { ...way('a', PAGE), when: 'a sharper a' };
    const propose = async (when: string) => {
      await t.queue.stageReflect('b1', {
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        ways: [{ ...proposed, when }],
      });
      return t.queue.staged('b1')[0].ways[0].id;
    };
    const id = await propose('a sharper a');
    const now = { ...words('newer'), when: 'When a.', ends: 'It is newer' };
    await t.actions.save(one(), PAGE, now);
    const { steps, ends } = now;
    expect((await t.actions.view(one())).staged[0].ways).toEqual([
      { id, known: PAGE, when: 'a sharper a', steps, ends },
    ]);
    await t.actions.accept(one(), as(id), []);
    expect((await readWays(brainDir))[0]).toMatchObject({
      when: 'a sharper a',
      steps,
      ends,
    });
    // The words a person sends win.
    const next = await propose('an even sharper a');
    await t.actions.accept(one(), [{ id: next, way: words('mine') }], []);
    expect((await readWays(brainDir))[0]).toMatchObject(words('mine'));
  });

  it('puts the moments of the weekly look on their pages, and never asks again about one left out', async () => {
    const t = await withA();
    const [b] = await stage(t, 'w1', [{ ...way('b'), moment: 'code' }]);
    await t.actions.accept(one(), as(b), []);
    const [c] = await stage(t, 'w2', [way('c')]);
    await t.actions.accept(one(), as(c), []);
    const B = 'wiki/way-b.md';
    const C = 'wiki/way-c.md';
    const propose = (...pages: string[]) =>
      t.queue.stageReflect('b1', {
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        ways: pages.map((known) => ({
          known,
          when: '',
          steps: [],
          ends: '',
          moment: 'tests' as const,
        })),
      });
    expect(await propose(PAGE, B, C)).toBe(3);
    // One that says its moment is nothing to look at.
    const { staged } = await t.actions.view(one());
    expect(staged[0].ways.map((w) => w.known)).toEqual([PAGE, C]);
    const [a, , left] = t.queue.staged('b1')[0].ways.map((w) => w.id);
    expect(await t.actions.accept(one(), as(a), [left])).toMatchObject({
      changes: 1,
    });
    const now = new Map((await readWays(brainDir)).map((w) => [w.page, w]));
    expect(now.get(PAGE)).toMatchObject({ moment: 'tests', changed: null });
    expect(now.get(B)).toMatchObject({ moment: 'code' });
    expect(now.get(C)).not.toHaveProperty('moment');
    expect(await propose(C)).toBe(0);
  });

  it('counts what is kept from a review, its sighting beside the work’s own', async () => {
    const t = await withA();
    await t.queue.reviewDone('b1', 'w0', {
      title: 'w0',
      ways: [way('r'), way('s'), way('t')],
    });
    const [r, s, no] = t.queue
      .staged('b1')
      .at(-1)!
      .ways.map((w) => w.id);
    await t.actions.accept(one(), as(r, s), [no]);
    expect(t.events.at(-1)).toEqual([
      'brain.ways',
      {
        action: 'accepted',
        work: 1,
        ways: 2,
        changes: 0,
        dropped: 1,
        fromReviews: 2,
      },
    ]);
    expect(
      (await readSightings(brainDir)).map((x) => [x.work, x.from, x.ways]),
    ).toEqual([
      ['w0', 'finish', [PAGE]],
      ['w0', 'review', ['wiki/way-r.md', 'wiki/way-s.md']],
    ]);
  });

  it('puts one change on a page at a time: the first one given, the others wait on', async () => {
    const t = await withA();
    const [first] = await stage(t, 'w2', [way('c', PAGE)]);
    const [second] = await stage(t, 'w3', [way('d', PAGE)]);
    expect(
      await t.actions.accept(
        one(),
        [{ id: second, way: words('Mine') }, { id: first }],
        [],
      ),
    ).toEqual({ ways: 0, changes: 1, left: 1 });
    expect(await readWays(brainDir)).toMatchObject([
      { ...words('Mine'), seenIn: [{ work: 'w0' }, { work: 'w3' }] },
    ]);
    expect(t.queue.staged('b1').map((s) => s.ways[0].id)).toEqual([first]);
  });

  it('writes the title from the when as it is kept: nothing a person took out of it is in the brain', async () => {
    const t = setup([]);
    const [a] = await stage(t, 'w1', [{ ...way('x'), when: 'Zorgcorp calls' }]);
    await t.actions.accept(
      one(),
      [{ id: a, way: { ...words('x'), when: 'when a customer calls.' } }],
      [],
    );
    const [row] = await readWays(brainDir);
    expect(row).toMatchObject({
      page: 'wiki/way-a-customer-calls.md',
      title: 'A customer calls',
    });
    // Nor by a change, whose page keeps its name.
    const [b] = await stage(t, 'w2', [way('y', row.page)]);
    await t.actions.accept(one(), as(b), []);
    expect(await readWays(brainDir)).toMatchObject([
      { page: row.page, title: 'Y' },
    ]);
    await t.actions.save(one(), row.page, words('new'));
    expect(await readWays(brainDir)).toMatchObject([{ title: 'It is new' }]);
    expect(
      await git.run(brainDir, ['log', '-p', '--all', '--stat']),
    ).not.toMatch(/zorgcorp/i);
    const names = await fs.readdir(brainDir, {
      recursive: true,
      withFileTypes: true,
    });
    for (const e of names.filter(
      (x) => x.isFile() && !x.parentPath.includes('.git'),
    )) {
      expect(e.name).not.toMatch(/zorgcorp/i);
      expect(
        await fs.readFile(path.join(e.parentPath, e.name), 'utf8'),
      ).not.toMatch(/zorgcorp/i);
    }
  });

  it('puts another end on the page that has the same words, when a person wrote it', async () => {
    const t = await withA();
    const same = { when: way('a').when, steps: way('a').steps };
    const [x, y] = await stage(t, 'w1', [way('a'), way('a')]);
    expect(
      await t.actions.accept(
        one(),
        [{ id: x, way: { ...same, ends: 'It all works' } }],
        [],
      ),
    ).toEqual({ ways: 0, changes: 1, left: 0 });
    // No end given takes none away.
    await t.actions.accept(one(), [{ id: y, way: { ...same, ends: '' } }], []);
    expect(await readWays(brainDir)).toMatchObject([
      {
        page: PAGE,
        ends: 'It all works',
        setByPerson: true,
        seenIn: [{ work: 'w0' }, { work: 'w1' }],
      },
    ]);
  });

  it('leaves a repeat waiting while the way it repeats does', async () => {
    const t = await withA();
    const [a, change] = await stage(t, 'w1', [way('b'), way('c', PAGE)]);
    const repeats = await stage(t, 'w2', [
      seen(stagedKey(a)),
      seen(stagedKey(change)),
    ]);
    const before = await commits();
    expect(await t.actions.accept(one(), as(...repeats), [])).toEqual({
      ways: 0,
      changes: 0,
      left: 2,
    });
    expect(await commits()).toBe(before);
    expect(
      t.queue.staged('b1').flatMap((s) => s.ways.map((w) => w.id)),
    ).toEqual([a, change, ...repeats]);
    await t.actions.accept(one(), as(a, change, ...repeats), []);
    expect((await readWays(brainDir)).map((w) => w.seenIn.length)).toEqual([
      3, 2,
    ]);
  });

  it('leaves a change waiting whose page cannot be read now, and does the rest', async () => {
    const t = await withA();
    const file = path.join(brainDir, PAGE);
    const text = await fs.readFile(file, 'utf8');
    const [x, b] = await stage(t, 'w1', [way('c', PAGE), way('b')]);
    await fs.writeFile(file, '---\ntitle: [oops\n---\nText.\n');
    expect(await t.actions.accept(one(), as(x, b), [])).toEqual({
      ways: 1,
      changes: 0,
      left: 1,
    });
    expect(t.queue.staged('b1').flatMap((s) => s.ways)).toMatchObject([
      { id: x },
    ]);
    await fs.writeFile(file, text);
    expect(await t.actions.accept(one(), as(x), [])).toEqual({
      ways: 0,
      changes: 1,
      left: 0,
    });
  });

  it('joins an accepted way to what the same work was seen in before', async () => {
    const t = await withA();
    await keepLearned(git, brainDir, {
      work: 'w1',
      title: 'w1',
      from: 'finish',
      install: 'aaaaaaaa-1111',
      today: '2026-12-24',
      at: '2026-12-24T09:00:00.000Z',
      ways: [seen(PAGE)],
    });
    const [b] = await stage(t, 'w1', [way('b')]);
    await t.actions.accept(one(), as(b), []);
    expect(
      (await readSightings(brainDir)).find((s) => s.work === 'w1')?.ways,
    ).toEqual([PAGE, 'wiki/way-b.md']);
  });

  it('cleans and shortens the words a person sent', async () => {
    const t = setup([]);
    const long = 'w\u200B'.repeat(900);
    const [a] = await stage(t, 'w1', [way('a')]);
    await t.actions.accept(
      one(),
      [
        {
          id: a,
          way: {
            when: long,
            steps: [{ do: long, needs: long, outside: false }],
            ends: `It\n${long}`,
          },
        },
      ],
      [],
    );
    const [row] = await readWays(brainDir);
    expect(
      await fs.readFile(path.join(brainDir, row.page), 'utf8'),
    ).not.toMatch(/\u200B/);
    expect([
      row.title.length,
      row.when.length,
      row.steps[0].do.length,
      row.steps[0].needs.length,
      row.ends.length,
    ]).toEqual([80, 200, 200, 300, 200]);
  });

  it('drops a proposed change of a page that is removed or gone, and shows none of a page that is gone', async () => {
    const t = await withA();
    const [x] = await stage(t, 'w1', [way('b', PAGE)]);
    await setWay(git, brainDir, PAGE, 'removed');
    const before = await commits();
    expect(await t.actions.accept(one(), as(x), [])).toEqual({
      ways: 0,
      changes: 0,
      left: 0,
    });
    expect(t.queue.staged('b1')).toEqual([]);
    const [y] = await stage(t, 'w2', [way('b', PAGE)]);
    await stage(t, 'w3', [seen(stagedKey(y))]);
    expect((await t.actions.view(one())).staged).toHaveLength(2);
    await fs.rm(path.join(brainDir, PAGE));
    expect((await t.actions.view(one())).staged).toEqual([]);
    expect(await t.actions.accept(one(), as(y), [])).toEqual({
      ways: 0,
      changes: 0,
      left: 0,
    });
    expect(await commits()).toBe(before);
    expect(await readWays(brainDir)).toEqual([]);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('remembers the new ways a person left out, whatever showed them, on this computer only', async () => {
    const t = await withA();
    const finish = await stage(t, 'w1', [way('b'), way('c'), way('d', PAGE)]);
    const trained = await stage(t, 'w2', [way('e')], 'training');
    await t.queue.reviewDone('b1', 'w3', { title: 'w3', ways: [way('f')] });
    const review = t.queue.staged('b1').at(-1)!.ways[0].id;
    const [b, c, d] = finish;
    await t.actions.accept(one(), as(b), [c, d, ...trained, review]);
    const left = ['When c.', 'When e.', 'When f.'];
    expect(t.queue.notWanted('b1')).toEqual(left);
    expect(JSON.stringify(t.events)).not.toContain('When');
    const said = await git.run(brainDir, ['log', '-p', '--format=%B']);
    for (const when of ['c happens', ...left]) expect(said).not.toContain(when);
    // One that says the same and waits all the same can still be ticked; its situation is wanted again then.
    const [again] = await stage(t, 'w4', [way('c')]);
    expect(await t.actions.accept(one(), as(again), [])).toMatchObject({
      ways: 1,
    });
    expect(t.queue.notWanted('b1')).toEqual(left.slice(1));
  });

  it('wants a situation again when a way for it is put in, in the same look or with words a person gave', async () => {
    const t = setup([]);
    const [a] = await stage(t, 'w1', [way('a')]);
    const [twin, b, c] = await stage(t, 'w2', [way('A'), way('b'), way('c')]);
    await t.actions.accept(one(), as(twin), [a, b]);
    expect(t.queue.notWanted('b1')).toEqual(['When b.']);
    const { known: _, ...words } = way('b');
    await t.actions.accept(one(), [{ id: c, way: words }], []);
    expect(t.queue.notWanted('b1')).toEqual([]);
  });

  it('counts what was left out for the window, and forgets it when asked', async () => {
    const t = setup([]);
    const now = { ...one(), templatesVersion: 26 };
    const count = async (b = now) => (await t.actions.view(b)).notWanted;
    expect(await count()).toBe(0);
    const ids = await stage(t, 'w1', [way('a'), way('b')]);
    await t.actions.accept(now, [], ids);
    expect(await count()).toBe(2);
    expect(JSON.stringify(await t.actions.view(now))).not.toContain('When a');
    // Its jobs are not told.
    expect(await count({ ...now, templatesVersion: 25 })).toBe(0);
    await t.actions.forget(now);
    expect(await count()).toBe(0);
    expect(t.events.at(-1)).toEqual([
      'brain.ways',
      {
        action: 'forget',
        work: 0,
        ways: 0,
        changes: 0,
        dropped: 0,
        fromReviews: 0,
      },
    ]);
  });

  it('does nothing the second time', async () => {
    const t = setup([]);
    const [a, b] = await stage(t, 'w1', [way('a'), way('b')]);
    await t.actions.accept(one(), as(a), [b]);
    const [before, events] = [await commits(), t.events.length];
    expect(await t.actions.accept(one(), as(a, b), [b])).toEqual({
      ways: 0,
      changes: 0,
      left: 0,
    });
    expect(await commits()).toBe(before);
    expect(t.events).toHaveLength(events);
  });

  it('keeps everything on the list when a commit fails, and accepting again makes no double', async () => {
    let fails = false;
    // The change is committed, the new page is not.
    let tries = 0;
    const t = await withA({
      run: ((cwd: string, args: string[], o?: never) =>
        fails && args.includes('commit') && ++tries === 2
          ? Promise.reject(new Error('no commit'))
          : git.run(cwd, args, o)) as GitClient['run'],
    });
    const ids = await stage(t, 'w1', [way('b', PAGE), way('c')]);
    fails = true;
    await expect(t.actions.accept(one(), as(...ids), [])).rejects.toThrow(
      'no commit',
    );
    expect(t.queue.staged('b1')[0].ways.map((w) => w.id)).toEqual(ids);
    fails = false;
    // Written, but the list could not be: the page is found by its words.
    const clear = vi
      .spyOn(t.queue, 'clearStaged')
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(t.actions.accept(one(), as(...ids), [])).rejects.toThrow(
      'disk full',
    );
    clear.mockRestore();
    expect(await t.actions.accept(one(), as(...ids), [])).toEqual({
      ways: 1,
      changes: 1,
      left: 0,
    });
    expect(await readWays(brainDir)).toHaveLength(2);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('refuses words that say too little before it writes anything', async () => {
    const t = setup([]);
    const [a, b] = await stage(t, 'w1', [way('a'), way('b')]);
    const before = await commits();
    for (const [mine, why] of [
      [{ ...words('x'), steps: [] }, 'what to do'],
      [{ when: 'x' }, 'could not be read'],
    ] as const)
      await expect(
        t.actions.accept(one(), [{ id: a }, { id: b, way: mine as never }], []),
      ).rejects.toThrow(why);
    await expect(t.actions.accept(one(), [a] as never, [])).rejects.toThrow(
      'could not be read',
    );
    expect(await commits()).toBe(before);
    expect(t.queue.staged('b1')[0].ways).toHaveLength(2);
  });

  describe('a merge', () => {
    const B = 'wiki/way-b.md';
    const C = 'wiki/way-c.md';
    /** A brain with the ways a, b and c, each seen in a work of its own. */
    const withThree = async (actionsGit: Pick<GitClient, 'run'> = git) => {
      const t = setup([], actionsGit);
      for (const x of ['a', 'b', 'c'])
        await t.actions.accept(one(), as(...(await stage(t, x, [way(x)]))), []);
      return t;
    };
    const merge = (keep: string, ...drop: string[]): Omit<StagedWay, 'id'> => ({
      ...seen(keep),
      when: 'When kept.',
      merge: { keep, drop },
    });
    const worksOf = async (page: string) =>
      (await readWays(brainDir))
        .find((w) => w.page === page)
        ?.seenIn.map((s) => s.work);
    const waiting = (t: T) =>
      t.queue.staged('b1').flatMap((s) => s.ways.map((w) => w.id));

    it('makes one way of them, and is no work a way was seen in', async () => {
      const t = await withThree();
      const [m] = await stage(t, 'merges', [merge(PAGE, B, C)]);
      // A quit between loses nothing of it.
      const again = setup([]);
      expect((await again.actions.view(one())).staged[0].ways).toEqual([
        { id: m, ...merge(PAGE, B, C) },
      ]);
      const before = await commits();
      expect(await again.actions.accept(one(), as(m), [])).toEqual({
        ways: 0,
        changes: 1,
        left: 0,
      });
      expect(await commits()).toBe(before + 1);
      expect(await subjects(1)).toEqual([WAY_CHANGED_MESSAGE]);
      expect(await worksOf(PAGE)).toEqual(['a', 'b', 'c']);
      expect(waiting(again)).toEqual([]);
      expect(again.events.at(-1)).toEqual([
        'brain.ways',
        {
          action: 'accepted',
          work: 0,
          ways: 0,
          changes: 1,
          dropped: 0,
          fromReviews: 0,
        },
      ]);
    });

    it('waits on when its pages changed meanwhile, and the rest is done', async () => {
      const t = await withThree();
      const [m, n] = await stage(t, 'merges', [merge(PAGE, B), way('n')]);
      await t.actions.set(one(), B, 'pinned');
      expect(await t.actions.accept(one(), as(m, n), [])).toEqual({
        ways: 1,
        changes: 0,
        left: 1,
      });
      expect(waiting(t)).toEqual([m]);
      expect(await t.actions.accept(one(), as(m), [])).toEqual({
        ways: 0,
        changes: 0,
        left: 1,
      });
      await t.actions.set(one(), B, null);
      expect(await t.actions.accept(one(), as(m), [])).toMatchObject({
        changes: 1,
        left: 0,
      });
    });

    it('comes after what else was ticked, so a sighting of the way that goes counts', async () => {
      const t = await withThree();
      const [m, back] = await stage(t, 'merges', [
        merge(PAGE, B),
        merge(B, PAGE),
      ]);
      const [s] = await stage(t, 'w9', [seen(B)]);
      // Of two that undo each other the first one is done.
      expect(await t.actions.accept(one(), as(m, back, s), [])).toMatchObject({
        changes: 1,
        left: 1,
      });
      expect(waiting(t)).toEqual([back]);
      expect(await worksOf(PAGE)).toEqual(['a', 'b', 'w9']);
    });

    it('of the weekly look goes with its sharper when, which is no work a way was seen in either', async () => {
      const t = await withThree();
      const { when: _when, ...page } = way('a', PAGE);
      await t.queue.stageReflect('b1', {
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        ways: [merge(PAGE, B), { ...page, when: 'a or b happens' }],
      });
      const before = await commits();
      expect(await t.actions.accept(one(), as(...waiting(t)), [])).toEqual({
        ways: 0,
        changes: 1,
        left: 0,
      });
      expect(await commits()).toBe(before + 2);
      expect(await worksOf(PAGE)).toEqual(['a', 'b']);
      expect(
        (await readWays(brainDir)).find((w) => w.page === PAGE),
      ).toMatchObject({ when: 'a or b happens', steps: page.steps });
      expect(waiting(t)).toEqual([]);
      expect(t.events.at(-1)).toMatchObject([
        'brain.ways',
        { action: 'accepted', work: 0, ways: 0, changes: 1 },
      ]);
    });

    it('is refused beside a change of the way that goes: a person took those words', async () => {
      const t = await withThree();
      const [c, m] = await stage(t, 'both', [
        { ...way('b better', B), when: 'b happens' },
        merge(PAGE, B),
      ]);
      expect(await t.actions.accept(one(), as(c, m), [])).toMatchObject({
        changes: 1,
        left: 1,
      });
      expect(waiting(t)).toEqual([m]);
      expect(
        (await readWays(brainDir)).find((w) => w.page === B),
      ).toMatchObject({
        when: 'b happens',
        steps: way('b better').steps,
        state: 'trying',
        into: null,
      });
    });

    it('of the weekly look, left out, is not proposed again; one whose page was removed may be', async () => {
      const t = await withThree();
      const week = {
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        ways: [
          merge(PAGE, B),
          { ...way('a', PAGE), when: 'a happens' },
          { ...way('c', C), when: 'c happens' },
        ],
      };
      await t.queue.stageReflect('b1', week);
      // The look drops what is about a removed page by itself: nobody said no to it.
      await t.actions.set(one(), C, 'removed');
      await t.actions.accept(one(), [], waiting(t));
      expect(waiting(t)).toEqual([]);
      expect(await t.queue.stageReflect('b1', week)).toBe(1);
      expect(t.queue.staged('b1')[0].ways).toMatchObject([{ known: C }]);
    });

    it('of the weekly look, left out when it was no longer possible, may be proposed again', async () => {
      const t = await withThree();
      const week = {
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        ways: [merge(PAGE, B), merge(PAGE, C)],
      };
      await t.queue.stageReflect('b1', week);
      await t.actions.set(one(), B, 'pinned');
      await t.actions.accept(one(), [], waiting(t));
      expect(waiting(t)).toEqual([]);
      await t.actions.set(one(), B, null);
      expect(await t.queue.stageReflect('b1', week)).toBe(1);
      expect(t.queue.staged('b1')[0].ways).toMatchObject([
        { merge: { keep: PAGE, drop: [B] } },
      ]);
    });

    it('left out, it changes nothing', async () => {
      const t = await withThree();
      const [m] = await stage(t, 'merges', [merge(PAGE, B)]);
      const before = await commits();
      expect(await t.actions.accept(one(), [], [m])).toMatchObject({ left: 0 });
      expect(await commits()).toBe(before);
      expect(waiting(t)).toEqual([]);
    });
  });
});

describe('without a yes', () => {
  const own = (over: Partial<Brain> = {}) =>
    brain('b1', {
      options: { waysByItself: true } as Brain['options'],
      sharing: null,
      ...over,
    });
  const shared = () => own({ sharing: {} as Brain['sharing'] });
  const stage = (
    t: ReturnType<typeof setup>,
    work: string,
    ways: ReturnType<typeof way>[],
    from: 'finish' | 'review' = 'finish',
  ) =>
    t.queue.stageDone('b1', { work, title: work, from, ways }, [`s-${work}`]);
  const rows = () => readWays(brainDir);
  const live = async () =>
    (await rows())
      .filter((w) => w.state !== 'removed')
      .map((w) => whenOf(w.when));
  const looksOf = (t: ReturnType<typeof setup>) =>
    t.jobs.filter((j) => j.input?.includes('reflect')).length;
  beforeEach(() => scaffoldBrain(git, brainDir, 'b'));

  it('asks about nothing of a pile of 70, and has them looked at together once', async () => {
    const t = setup([]);
    for (let i = 0; i < 70; i += 1)
      await stage(t, `item-${i}`, [way(`case ${i} comes up`)]);
    expect(await t.actions.settle(own())).toBe(70);
    const v = await t.actions.view(own());
    expect(v.staged).toEqual([]);
    expect(v.byItself).toHaveLength(70);
    expect(await live()).toHaveLength(70);
    expect((await rows()).every((w) => !w.setByPerson)).toBe(true);
    expect(looksOf(t)).toBe(1);
    expect(await t.actions.settle(own())).toBe(0);
    expect(looksOf(t)).toBe(1);
  });

  it('does nothing when it is switched off', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('it is off')]);
    expect(await t.actions.settle(brain('b1'))).toBe(0);
    const v = await t.actions.view(brain('b1'));
    expect([v.staged.length, v.byItself]).toEqual([1, null]);
  });

  it('asks about a change of a page with a person’s words or a rule, and about another system', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('one'), way('two'), way('three')]);
    await t.actions.settle(own());
    const page = (n: string) => `wiki/way-${n}.md`;
    await setWay(git, brainDir, page('one'), 'pinned');
    await t.actions.save(own(), page('two'), way('two in my words'));
    const outside = way('four');
    outside.steps[0].outside = true;
    await stage(t, 'item-2', [
      way('one is other', page('one')),
      way('two is other', page('two')),
      way('three is other', page('three')),
      outside,
    ]);
    expect(await t.actions.settle(own())).toBe(1);
    const v = await t.actions.view(own());
    expect(v.staged.flatMap((s) => s.ways.map((w) => w.when))).toEqual([
      'When one is other.',
      'When two is other.',
      'When four.',
    ]);
    expect((await live()).sort()).toEqual([
      'one',
      'three is other',
      'two in my words',
    ]);
  });

  it('takes back a new way, a change and a merge, and proposes none again', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('one'), way('two'), way('three')]);
    await t.actions.settle(own());
    t.clock.now += 1000;
    const merge = {
      ...seen('wiki/way-one.md'),
      merge: { keep: 'wiki/way-one.md', drop: ['wiki/way-two.md'] },
    };
    await t.queue.stageReflect('b1', {
      work: 'reflect-1',
      title: 'w',
      ways: [
        merge,
        {
          ...way('three sharper', 'wiki/way-three.md'),
          steps: way('three').steps,
        },
      ],
    });
    await t.actions.settle(own());
    expect((await live()).sort()).toEqual(['one', 'three sharper']);
    const done = (await t.actions.view(own())).byItself ?? [];
    expect(done.map((d) => d.kind).sort()).toEqual([
      'change',
      'merge',
      'new',
      'new',
      'new',
    ]);
    const undo = (kind: string, when: string) =>
      t.actions.undo(
        own(),
        done.find((d) => d.kind === kind && d.when.includes(when))?.id ?? '',
      );
    await undo('merge', 'one');
    await undo('change', 'three');
    expect((await live()).sort()).toEqual(['one', 'three', 'two']);
    await undo('new', 'one');
    expect((await live()).sort()).toEqual(['three', 'two']);
    expect(t.queue.notWanted('b1')).toEqual(['When one.']);
    await expect(undo('new', 'one')).rejects.toThrow('taken back already');
    expect(
      await t.queue.stageReflect('b1', {
        work: 'reflect-2',
        title: 'w',
        ways: [merge],
      }),
    ).toBe(0);
  });

  it('does not take back what a person changed since', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('one')]);
    await t.actions.settle(own());
    await t.actions.save(own(), 'wiki/way-one.md', way('one in my words'));
    const [d] = (await t.actions.view(own())).byItself ?? [];
    await expect(t.actions.undo(own(), d.id)).rejects.toThrow('changed since');
    expect(await live()).toEqual(['one in my words']);
  });

  it('on a shared brain a new way waits until its work was accepted, or another task shows it', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('one')]);
    await stage(t, 'item-2', [way('two')]);
    await stage(t, 'item-3', [way('three')]);
    expect(await t.actions.settle(shared())).toBe(0);
    const v = await t.actions.view(shared());
    expect([v.staged.length, v.waits.length]).toEqual([0, 3]);
    const three = t.queue.staged('b1')[2].ways[0].id;
    await stage(t, 'item-4', [seen(stagedKey(three))]);
    await keepUse(git, brainDir, {
      format: 1,
      work: 'item-1',
      title: 'item-1',
      at: new Date(NOW).toISOString(),
      install: 'aaaaaaaa-1111',
      by: 'bot',
      ways: [],
      end: 'good',
      endAt: new Date(NOW).toISOString(),
    });
    await t.actions.settle(shared());
    expect((await live()).sort()).toEqual(['one', 'three']);
    expect((await t.actions.view(shared())).waits).toHaveLength(1);
  });

  it('takes two changes of one page in turn, the newest last', async () => {
    const t = setup([]);
    await stage(t, 'item-1', [way('one')]);
    await t.actions.settle(own());
    await stage(t, 'item-2', [way('one b', 'wiki/way-one.md')]);
    await stage(t, 'item-3', [way('one c', 'wiki/way-one.md')]);
    await t.actions.settle(own());
    expect(await live()).toEqual(['one c']);
    expect((await t.actions.view(own())).staged).toEqual([]);
  });
});

describe('a clash with a rule of a repository', () => {
  const RULE = {
    repoId: 'r1',
    repo: 'shop',
    // Nothing of it is on this computer any more.
    file: '.apm/instructions/gone.md',
    quote: 'Mock every call.',
    rule: 'f00d',
  };
  const one = () => brain('b1');
  const stage = async (
    t: ReturnType<typeof setup>,
    work: string,
    w: Omit<StagedWay, 'id'>,
  ) => {
    await t.queue.stageDone(
      'b1',
      { work, title: work, from: 'finish', ways: [w] },
      [],
    );
    return t.queue.staged('b1').at(-1)!.ways[0].id;
  };
  const pair = (page: string, answer: string) => ({
    page,
    repoId: 'r1',
    file: RULE.file,
    rule: RULE.rule,
    answer,
  });

  it('is asked, also of a shared brain and of a change, and never goes in by itself', async () => {
    const t = setup([]);
    const own = (over: Partial<Brain> = {}) =>
      brain('b1', {
        options: { waysByItself: true } as Brain['options'],
        sharing: null,
        ...over,
      });
    await stage(t, 'item-1', way('one'));
    await t.actions.settle(own());
    await stage(t, 'item-2', { ...way('two'), against: [RULE] });
    await stage(t, 'item-3', {
      ...way('one is other', 'wiki/way-one.md'),
      against: [RULE],
    });
    for (const sharing of [null, {} as Brain['sharing']]) {
      expect(await t.actions.settle(own({ sharing }))).toBe(0);
      const v = await t.actions.view(own({ sharing }));
      expect(v.staged).toHaveLength(2);
      expect(v.waits).toEqual([]);
    }
  });

  it('puts the way in as a rule on this project, in one commit', async () => {
    const t = setup([]);
    const id = await stage(t, 'w1', { ...way('a'), against: [RULE] });
    const before = await commits();
    await t.actions.accept(one(), [{ id, pin: true }], []);
    expect(await commits()).toBe(before + 1);
    expect(await readWays(brainDir)).toMatchObject([
      { page: 'wiki/way-a.md', state: 'pinned', setByPerson: false },
    ]);
    expect(t.queue.settledPairs('b1')).toEqual([pair('wiki/way-a.md', 'way')]);
  });

  it('pins the page of a change, or of words the brain has', async () => {
    const t = setup([]);
    await t.actions.accept(one(), as(await stage(t, 'w0', way('a'))), []);
    const page = 'wiki/way-a.md';
    const id = await stage(t, 'w1', { ...way('b', page), against: [RULE] });
    const before = await commits();
    await t.actions.accept(one(), [{ id, pin: true }], []);
    // The change, and that it was seen.
    expect(await commits()).toBe(before + 2);
    expect(await readWays(brainDir)).toMatchObject([
      { page, state: 'pinned', when: 'When b.' },
    ]);
    await setWay(git, brainDir, page, null);
    const same = await stage(t, 'w2', { ...way('b'), against: [RULE] });
    await t.actions.accept(one(), [{ id: same, pin: true }], []);
    expect(await readWays(brainDir)).toMatchObject([{ page, state: 'pinned' }]);
  });

  describe('of a way the brain has', () => {
    const PAGE = 'wiki/way-a.md';
    const waiting = async () => {
      const t = setup([]);
      await t.actions.accept(one(), as(await stage(t, 'w0', way('a'))), []);
      await t.queue.stageReflect('b1', {
        work: 'reflect-2026-w52',
        title: 'The weekly look',
        ways: [{ ...seen(PAGE), when: 'When a.', against: [RULE] }],
      });
      return { t, id: t.queue.staged('b1')[0].ways[0].id };
    };
    const state = async () =>
      (await readWays(brainDir)).map((w) => [w.page, w.state, whenOf(w.when)]);

    it('takes it out when the rule stays', async () => {
      const { t, id } = await waiting();
      expect(await t.actions.accept(one(), [], [id])).toMatchObject({
        left: 0,
      });
      expect(await state()).toEqual([[PAGE, 'removed', 'a']]);
      expect(t.queue.settledPairs('b1')).toEqual([pair(PAGE, 'rule')]);
      expect(t.queue.staged('b1')).toEqual([]);
    });

    it('makes it a rule on this project when it is right', async () => {
      const { t, id } = await waiting();
      expect(
        await t.actions.accept(one(), [{ id, pin: true }], []),
      ).toMatchObject({ changes: 1 });
      expect(await state()).toEqual([[PAGE, 'pinned', 'a']]);
      expect(t.queue.settledPairs('b1')).toEqual([pair(PAGE, 'way')]);
    });

    it('gives it the words of a person for both', async () => {
      const { t, id } = await waiting();
      const words = { ...way('a'), when: 'it is a in the evening' };
      await t.actions.accept(one(), [{ id, way: words }], []);
      expect(await state()).toEqual([
        [PAGE, 'trying', 'it is a in the evening'],
      ]);
      expect(t.queue.settledPairs('b1')).toEqual([pair(PAGE, 'both')]);
    });

    it('records no answer for a page a person took out meanwhile, and does not bring it back', async () => {
      const own = brain('b1', {
        options: { waysByItself: true } as Brain['options'],
        sharing: null,
      });
      const { t } = await waiting();
      await setWay(git, brainDir, PAGE, 'removed');
      await t.actions.settle(own);
      expect(t.queue.staged('b1')).toEqual([]);
      expect(t.queue.settledPairs('b1')).toEqual([]);
    });

    it('does not bring back a page that was taken out when it is said to be right', async () => {
      const { t, id } = await waiting();
      await setWay(git, brainDir, PAGE, 'removed');
      await t.actions.accept(one(), [{ id, pin: true }], []);
      expect((await state())[0][1]).toBe('removed');
      expect(t.queue.settledPairs('b1')).toEqual([]);
    });

    it('never takes it out by itself', async () => {
      const { t } = await waiting();
      const own = brain('b1', {
        options: { waysByItself: true } as Brain['options'],
        sharing: null,
      });
      await t.actions.settle(own);
      expect(await state()).toEqual([[PAGE, 'trying', 'a']]);
      expect((await t.actions.view(own)).staged).toHaveLength(1);
    });
  });

  it('remembers the rule that a repeat of the way brought', async () => {
    const t = setup([]);
    const id = await stage(t, 'w1', way('a'));
    const again = await stage(t, 'w2', {
      ...seen(stagedKey(id)),
      against: [RULE],
    });
    await t.actions.accept(one(), [{ id, pin: true }, { id: again }], []);
    expect(t.queue.settledPairs('b1')).toEqual([pair('wiki/way-a.md', 'way')]);
  });

  it('remembers both, and that a changed way gave in to the rule', async () => {
    const t = setup([]);
    const id = await stage(t, 'w1', { ...way('a'), against: [RULE] });
    const words = { ...way('a'), when: 'it is a in the evening' };
    await t.actions.accept(one(), [{ id, way: words }], []);
    const [{ page, state }] = await readWays(brainDir);
    expect(state).toBe('trying');
    const other = await stage(t, 'w2', { ...way('b', page), against: [RULE] });
    expect(t.queue.settledPairs('b1')).toEqual([pair(page, 'both')]);
    await t.actions.accept(one(), [], [other]);
    // One answer for a pair: the last.
    expect(t.queue.settledPairs('b1')).toEqual([pair(page, 'rule')]);
  });
});

describe('what a task taught', () => {
  const T = {
    brainId: 'b1',
    work: 'item-7',
    title: 'Fix the import',
    from: 'finish' as const,
    sessions: [{ agent: 'claude' as const, id: 's1' }],
    repoIds: [],
    taskId: 't1',
  };
  const found = (ways: ReturnType<typeof way>[]) => ({
    work: T.work,
    title: T.title,
    from: T.from,
    ways,
  });
  const start = async () => {
    await scaffoldBrain(git, brainDir, 'b');
    return setup([]);
  };
  const itself = (over: Partial<Brain> = {}) =>
    brain('b1', {
      options: { waysByItself: true } as Brain['options'],
      ...over,
    });

  it('is nothing for a task that was not looked back at', async () => {
    const t = await start();
    expect(await t.actions.taught(brain('b1'), 't1')).toBeNull();
  });

  it('says that it is looking, what holds it, and that it could not', async () => {
    const t = await start();
    await t.hooks.learn(T);
    const now = () => t.actions.taught(brain('b1'), 't1');
    expect(await now()).toEqual({ brainId: 'b1', state: 'looking' });
    const [job] = t.jobs;
    const stopped = (why: string | null) => ({
      brainId: 'b1',
      state: 'stopped',
      why,
      agent: 'claude',
    });
    job.agent = 'claude';
    job.waitsFor = 'budget';
    expect(await now()).toEqual(stopped('budget'));
    delete job.waitsFor;
    // The day's limit paused another job of the brain: this one waits behind it.
    t.jobs.push({ ...job, id: 'other', status: 'paused', input: '{}' });
    expect(await now()).toEqual(stopped('limit'));
    t.jobs.pop();
    // The brain's skills are too old or too new here: nothing of it starts.
    t.lane.isHeld = true;
    expect(await now()).toEqual(stopped('held'));
    t.lane.isHeld = false;
    t.fail(job, 'not-signed-in');
    expect(await now()).toEqual(stopped('not-signed-in'));
    job.status = 'stopped';
    expect(await now()).toEqual(stopped(null));
    for (let i = 0; i < 2; i++) await t.queue.failed('b1', T.work);
    expect(await now()).toEqual({ brainId: 'b1', state: 'failed' });
    // Another task on the same item was not looked at.
    expect(await t.actions.taught(brain('b1'), 't2')).toBeNull();
  });

  it('counts what went in by itself, also after it was taken back', async () => {
    const t = await start();
    await t.queue.add(T);
    await t.queue.stageDone('b1', found([way('one'), way('two')]), ['s1']);
    const b = itself();
    // Shellie is about to put them in: that is no answer to wait for.
    expect(await t.actions.taught(b, 't1')).toEqual({
      brainId: 'b1',
      state: 'looking',
    });
    await t.actions.settle(b);
    const went = {
      brainId: 'b1',
      state: 'done',
      ways: 2,
      facts: 0,
      asks: 0,
      held: 0,
      waits: 0,
    };
    expect(await t.actions.taught(b, 't1')).toEqual(went);
    await t.actions.undo(b, t.queue.byItself('b1')[0].id);
    expect(await t.actions.taught(b, 't1')).toEqual(went);
  });

  it('keeps what it had when a later look could not be done', async () => {
    const t = await start();
    await t.queue.add(T);
    await t.queue.stageDone('b1', found([way('one')]), ['s1']);
    await t.actions.settle(itself());
    // Opened again and finished again.
    await t.hooks.learn({ ...T, sessions: [{ agent: 'claude', id: 's2' }] });
    const now = () => t.actions.taught(itself(), 't1');
    expect(await now()).toMatchObject({ state: 'looking' });
    t.fail(t.jobs[0], 'not-signed-in');
    expect(await now()).toMatchObject({ state: 'done', ways: 1 });
    for (let i = 0; i < 2; i++) await t.queue.failed('b1', T.work);
    expect(await now()).toMatchObject({ state: 'done', ways: 1 });
  });

  it('does not count a change of a page that is gone', async () => {
    const t = await start();
    await t.queue.add(T);
    const change = { ...way('one'), known: 'wiki/way-gone.md' };
    await t.queue.stageDone('b1', found([change]), ['s1']);
    const [{ id }] = t.queue.staged('b1')[0].ways;
    await t.actions.accept(itself(), [{ id }], [], true);
    expect(t.queue.staged('b1')).toEqual([]);
    expect(await t.actions.taught(itself(), 't1')).toMatchObject({
      state: 'done',
      ways: 0,
    });
  });

  it('does not wait for what is no longer there', async () => {
    const t = await start();
    await t.queue.add(T);
    await t.queue.stageDone('b1', found([way('one')]), ['s1']);
    // As when a newer Shellie wrote what waits in a way this one cannot read.
    const file = path.join(data, 'ways.json');
    const kept = JSON.parse(await fs.readFile(file, 'utf8')) as object;
    await fs.writeFile(file, JSON.stringify({ ...kept, staged: {} }));
    expect(await setup([]).actions.taught(itself(), 't1')).toMatchObject({
      state: 'done',
      ways: 0,
      asks: 0,
    });
  });

  it('tells what waits for an answer from what waits for the work, and forgets what was left out', async () => {
    const t = await start();
    await t.queue.add(T);
    const outside = {
      ...way('three'),
      steps: [{ do: 'Ask the API.', needs: '', outside: true }],
    };
    await t.queue.stageDone('b1', found([way('one'), outside]), ['s1']);
    await t.queue.foundFacts('b1', 't1', ['f1']);
    const shared = itself({ sharing: {} as Brain['sharing'] });
    const done = { brainId: 'b1', state: 'done', ways: 0, facts: 0 };
    expect(await t.actions.taught(shared, 't1')).toEqual({
      ...done,
      asks: 2,
      held: 0,
      waits: 1,
    });
    const [, asked] = t.queue.staged('b1')[0].ways;
    await t.actions.accept(shared, [], [asked.id]);
    await t.queue.settled('b1', ['f1'], true);
    expect(await t.actions.taught(shared, 't1')).toEqual({
      ...done,
      facts: 1,
      asks: 0,
      held: 0,
      waits: 1,
    });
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

  it('asks the remote of a repository once for all its worktrees, and anew for the next look', async () => {
    const repo = makeRepo('main');
    const git = new GitClient();
    await git.run(repo, ['remote', 'add', 'origin', 'https://example.test/x']);
    const trees = ['w1', 'w2', 'w3'].map((w) => path.join(data, w));
    for (const [i, tree] of trees.entries())
      await git.run(repo, ['worktree', 'add', '-q', '-b', `b${i}`, tree]);
    const commonDir = vi.spyOn(git, 'commonDir');
    const remoteUrl = vi.spyOn(git, 'remoteUrl');
    const topOf = gitTopOf(git);
    const look = () => {
      const remotes = new Map();
      return Promise.all([repo, ...trees].map((f) => topOf(f, remotes)));
    };
    const tops = await look();
    expect(tops).toEqual(
      Array(4).fill({
        commonDir: path.join(await fs.realpath(repo), '.git'),
        remote: 'https://example.test/x',
      }),
    );
    expect(commonDir).not.toHaveBeenCalled();
    expect(remoteUrl).toHaveBeenCalledTimes(1);
    await git.run(repo, ['remote', 'set-url', 'origin', 'https://y.test/y']);
    expect((await look()).map((t) => t?.remote)).toEqual(
      Array(4).fill('https://y.test/y'),
    );
    expect(remoteUrl).toHaveBeenCalledTimes(2);
    // A failure is not kept for the others.
    remoteUrl.mockRejectedValueOnce(new GitTimeoutError('late'));
    const remotes = new Map();
    await expect(topOf(repo, remotes)).rejects.toThrow('late');
    expect((await topOf(trees[0], remotes))?.remote).toBe('https://y.test/y');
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
