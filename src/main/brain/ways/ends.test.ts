import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { Brain } from '../../../shared/brain';
import type { PullRequestRef, Task, Workspace } from '../../../shared/types';
import { useFile, type WayEnd, type WayUse } from '../../../shared/ways';
import { GitClient } from '../../services/GitClient';
import { aBuild } from '../../test-helpers/build';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { testTask } from '../../test-helpers/task';
import type { PullEnd } from '../../trackers/Tracker';
import { withBrainGit } from '../gitMutex';
import {
  createEndsPass,
  createUseEnds,
  FIRST_PASS_MS,
  PASS_EVERY_MS,
  startEndsPass,
  type EndAnswer,
  type Watched,
} from './ends';
import { keepUse, readUses } from './store';
import { WaysQueue } from './WaysQueue';

const SINCE = '2026-12-01T12:00:00.000Z';
const USE: WayUse = {
  format: 1,
  work: 'item-7',
  title: 'Orders',
  at: SINCE,
  install: 'aaaaaaaa',
  by: 'bot',
  ways: [{ page: 'wiki/way-ask.md', steps: [1], of: 1 }],
  end: null,
  endAt: null,
};
const DAY = 24 * 3600 * 1000;
let data: string;
let queue: WaysQueue;
beforeEach(async () => {
  data = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ends-'));
  queue = new WaysQueue(path.join(data, 'ways.json'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTempRepos();
  await fs.rm(data, { recursive: true, force: true });
});

const pull = (id: number): PullRequestRef => ({
  id,
  url: `https://example.test/pr/${id}`,
  repositoryId: 'repo-1',
  project: 'Shop',
  repo: 'shop',
  status: 'active',
  isDraft: false,
});
const extra = (id: number): Workspace => ({
  id: `w${id}`,
  repoId: 'r2',
  branch: 'feature/1-x',
  worktreePath: `/w/${id}`,
  baseRef: 'origin/main',
  baseSha: null,
  source: 'manual',
  summary: null,
  pullRequest: pull(id),
  reopen: null,
  dropped: false,
});
const done = (over: Partial<Task> = {}): Task =>
  testTask({ status: 'done', finishedAt: SINCE, ...over });
const merged: PullEnd = { status: 'completed', asked: false };
const asked: PullEnd = { status: 'completed', asked: true };
const active: PullEnd = { status: 'active' };
const abandoned: PullEnd = { status: 'abandoned' };

function setup(
  o: {
    task?: Task | null;
    build?: Partial<Build>;
    pulls?: Record<number, PullEnd | Error>;
    days?: number;
    canEnd?: boolean;
    use?: Partial<WayUse> | 'gone' | 'unreadable';
  } = {},
) {
  const now = {
    task: o.task === undefined ? done({ pullRequest: pull(1) }) : o.task,
    pulls: o.pulls ?? { 1: merged },
    days: o.days ?? 1,
  };
  const build = o.build && aBuild({ id: 'b1', taskId: 't1', ...o.build });
  const ended = vi.fn(
    async (
      _t: Task,
      p: PullRequestRef,
      _o: { authorCounts: boolean },
    ): Promise<PullEnd> => {
      const e = now.pulls[p.id];
      if (e instanceof Error) throw e;
      return e;
    },
  );
  const use = vi.fn(async (_b: string, _w: string) =>
    typeof o.use === 'string' ? o.use : { ...USE, ...o.use },
  );
  const end = vi.fn(
    async (
      _b: string,
      _w: string,
      _e: WayEnd,
      _still: () => boolean,
    ): Promise<EndAnswer> => 'ended',
  );
  const pass = createEndsPass({
    queue,
    now: () => new Date(Date.parse(SINCE) + now.days * DAY),
    task: (id) => (now.task?.id === id ? now.task : undefined),
    build: (id) => (build?.id === id ? build : undefined),
    use,
    ended,
    end,
    canEnd: () => o.canEnd ?? true,
  });
  const watch = (over: Partial<Watched> = {}) => {
    const w: Watched = {
      brainId: 'brain1',
      work: 'item-7',
      taskId: 't1',
      buildId: build ? 'b1' : null,
      since: SINCE,
      ...over,
    };
    return queue.done(w.brainId, w.work, [], 'person', w);
  };
  return { now, build, use, ended, end, pass, watch };
}

/** One run over one watched work: the end written, or whether it is still watched. */
async function outcome(o: Parameters<typeof setup>[0]) {
  const t = setup(o);
  await t.watch();
  const r = await t.pass.run();
  expect(r.ended).toBe(t.end.mock.calls.length);
  expect(r.left).toBe(queue.watched().length);
  return t.end.mock.calls[0]?.[2] ?? (r.left ? 'waits' : 'stopped');
}

describe('how work ended', () => {
  const two = done({ pullRequest: pull(1), extraWorkspaces: [extra(2)] });

  it.each([
    ['all merged, none asked', [merged, merged], 'good'],
    ['all merged, one asked', [asked, merged], 'mixed'],
    ['one closed', [asked, abandoned], 'bad'],
    ['one closed, one open', [abandoned, active], 'waits'],
    ['one open, one closed', [active, abandoned], 'waits'],
    ['one closed, one asked', [abandoned, asked], 'bad'],
    ['one still open', [asked, active], 'waits'],
    ['the tracker fails', [merged, new Error('offline')], 'waits'],
  ] as const)('%s', async (_name, [a, b], expected) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await outcome({ task: two, pulls: { 1: a, 2: b } })).toBe(expected);
  });

  const none = done();
  const USED = { state: 'taken-over', usedReady: true } as const;
  it.each([
    ['taken over', { build: { state: 'taken-over' } }, 'bad'],
    [
      'taken over, its task gone',
      { build: { state: 'taken-over' }, task: null },
      'bad',
    ],
    [
      "taken over, where only the person's session followed ways, then merged",
      { build: { state: 'taken-over' }, use: { by: 'person' } },
      'good',
    ],
    [
      "taken over, where only the person's session followed ways, then closed",
      {
        build: { state: 'taken-over' },
        use: { by: 'person' },
        pulls: { 1: abandoned },
      },
      'bad',
    ],
    [
      "taken over, where only the person's session followed ways, still open",
      {
        build: { state: 'taken-over' },
        use: { by: 'person' },
        pulls: { 1: active },
      },
      'waits',
    ],
    [
      'ready when a person finished its task, then merged',
      { build: USED },
      'good',
    ],
    [
      'ready when a person finished its task, then closed',
      { build: USED, pulls: { 1: abandoned } },
      'bad',
    ],
    [
      'ready when a person finished its task, nothing opened yet',
      { build: USED, task: none, days: 6 },
      'waits',
    ],
    [
      'ready when a person finished its task, nothing opened for 7 days',
      { build: USED, task: none, days: 7 },
      'stopped',
    ],
    [
      'ready when a person finished its task, that is gone',
      { build: USED, task: null },
      'stopped',
    ],
    [
      'opened, by its own pull requests',
      { build: { state: 'opened', pulls: [pull(1)] }, task: none },
      'good',
    ],
    [
      'opened, a pull request of the task closed',
      {
        build: { state: 'opened', pulls: [pull(2)] },
        pulls: { 1: abandoned, 2: merged },
      },
      'bad',
    ],
    [
      'let go, nothing opened',
      { build: { state: 'let-go' }, task: none },
      'stopped',
    ],
    ['let go, then merged by a person', { build: { state: 'let-go' } }, 'good'],
    ['not ended yet', { build: { state: 'ready' } }, 'waits'],
    [
      'failed, then finished by a person',
      { build: { state: 'failed' } },
      'good',
    ],
  ] as [string, Parameters<typeof setup>[0], string][])(
    'a build %s',
    async (_name, o, expected) => {
      expect(await outcome(o)).toBe(expected);
    },
  );

  it('waits for the end of a build whose task was finished first', async () => {
    const t = setup({ build: { state: 'ready' } });
    await t.watch();
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.ended).not.toHaveBeenCalled();
    Object.assign(t.build!, USED);
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    expect(t.end.mock.calls[0][2]).toBe('good');
  });

  it('asks a pull request that task and build both name once', async () => {
    const t = setup({ build: { state: 'opened', pulls: [pull(1)] } });
    await t.watch();
    await t.pass.run();
    expect(t.ended).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['its task was discarded', { task: null }, 'stopped'],
    ['no pull request for 6 days', { task: none, days: 6 }, 'waits'],
    ['no pull request for 7 days', { task: none, days: 7 }, 'stopped'],
    ['open for 59 days', { pulls: { 1: active }, days: 59 }, 'waits'],
    ['open for 60 days', { pulls: { 1: active }, days: 60 }, 'stopped'],
  ] as [string, Parameters<typeof setup>[0], string][])(
    '%s',
    async (_name, o, expected) => {
      expect(await outcome(o)).toBe(expected);
    },
  );

  it.each([
    ['bot', true],
    ['person', false],
  ] as const)(
    "on a %s's pull request the words of its author count: %s",
    async (by, authorCounts) => {
      const t = setup({ use: { by } });
      await t.watch();
      await t.pass.run();
      expect(t.use).toHaveBeenCalledWith('brain1', 'item-7');
      expect(t.ended.mock.calls.map((c) => c[2])).toEqual([{ authorCounts }]);
    },
  );

  it.each([
    ['is gone', 'gone', 'stopped'],
    ['cannot be read now', 'unreadable', 'waits'],
    ['has its end', { end: 'good', endAt: SINCE }, 'stopped'],
  ] as const)(
    'asks no tracker for a use that %s',
    async (_name, use, expected) => {
      const t = setup({ use });
      await t.watch();
      const { left } = await t.pass.run();
      expect(left ? 'waits' : 'stopped').toBe(expected);
      expect(t.ended).not.toHaveBeenCalled();
      expect(t.end).not.toHaveBeenCalled();
    },
  );

  it('sees a pull request that was opened after Finish', async () => {
    const t = setup({ task: none });
    await t.watch();
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    t.now.task = done({ pullRequest: pull(1) });
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
  });

  it('asks nothing while the brain cannot be written, and still stops after 60 days', async () => {
    const t = setup({ canEnd: false });
    await t.watch();
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.ended).not.toHaveBeenCalled();
    t.now.days = 60;
    expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
  });

  it('never writes an end twice', async () => {
    const t = setup();
    await t.watch();
    const [a, b] = await Promise.all([t.pass.run(), t.pass.run()]);
    expect(a).toEqual({ ended: 1, left: 0 });
    expect(b).toEqual(a);
    await t.pass.run();
    expect(t.end).toHaveBeenCalledTimes(1);
  });

  it('goes on with the other work when one fails, and tries that again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup();
    await t.watch();
    await t.watch({ work: 'item-8' });
    t.end.mockRejectedValueOnce(new Error('git is busy'));
    expect(await t.pass.run()).toEqual({ ended: 1, left: 1 });
    expect(queue.watched()[0].work).toBe('item-7');
    expect(log).toHaveBeenCalledOnce();
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
  });

  it.each([
    ['done-already', 0],
    ['gone', 0],
    ['later', 1],
  ] as const)('counts no end for %s', async (answer, left) => {
    const t = setup();
    await t.watch();
    t.end.mockResolvedValueOnce(answer);
    expect(await t.pass.run()).toEqual({ ended: 0, left });
  });

  it('waits when the build cannot be found, whatever the task says, until day 60', async () => {
    const t = setup();
    await t.watch({ buildId: 'b9' });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    t.now.task = null;
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.ended).not.toHaveBeenCalled();
    t.now.days = 60;
    expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
    expect(t.end).not.toHaveBeenCalled();
  });

  it('tells the writer when the work is finished again or Shellie quits', async () => {
    const t = setup();
    await t.watch();
    const stop = new AbortController();
    const seen: boolean[] = [];
    t.end.mockImplementation(async (_b, _w, _e, still) => {
      seen.push(still());
      if (seen.length === 1)
        await t.watch({ since: '2026-12-02T08:00:00.000Z' });
      else stop.abort();
      seen.push(still());
      return 'later';
    });
    await t.pass.run();
    await t.pass.run(stop.signal);
    expect(seen).toEqual([true, false, true, false]);
    expect(queue.watched()).toHaveLength(1);
  });

  it('writes nothing for work finished again meanwhile, nor after a stop', async () => {
    const t = setup();
    await t.watch();
    t.ended.mockImplementationOnce(async () => {
      await t.watch({ since: '2026-12-02T08:00:00.000Z' });
      return merged;
    });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    const stop = new AbortController();
    t.ended.mockImplementationOnce(async () => {
      stop.abort();
      return merged;
    });
    expect(await t.pass.run(stop.signal)).toEqual({ ended: 0, left: 1 });
    expect(t.end).not.toHaveBeenCalled();
  });
});

describe('when the ends are asked', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('after three minutes, then every hour, until it is stopped', async () => {
    const run = vi.fn(async (_s?: AbortSignal) => ({ ended: 0, left: 0 }));
    const stop = startEndsPass({ run });
    await vi.advanceTimersByTimeAsync(FIRST_PASS_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PASS_EVERY_MS);
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    expect(run.mock.calls[0][0]?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(2 * PASS_EVERY_MS);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('writing an end into the brain', { timeout: 60_000 }, () => {
  const git = new GitClient();
  const INSTALL = 'aaaaaaaa-1111';
  const at = '2026-12-05T09:00:00.000Z';

  function ends(brain: Partial<Brain> | null) {
    const event = vi.fn();
    const changed = vi.fn();
    const e = createUseEnds({
      git,
      brain: () =>
        brain ? ({ templatesVersion: 24, ...brain } as Brain) : undefined,
      installId: async () => INSTALL,
      now: () => new Date(at),
      changed,
      event,
    });
    return { ...e, event, changed };
  }

  it('waits for the brain, writes once, and tells only the end and who', async () => {
    const dir = await makeRepo();
    await keepUse(git, dir, USE);
    const t = ends({ path: dir });
    let free = () => {};
    const held = withBrainGit(dir, () => new Promise<void>((r) => (free = r)));
    const wrote = t.end('b1', 'item-7', 'mixed', () => true);
    await new Promise((r) => setTimeout(r, 50));
    expect(await readUses(dir)).toEqual([USE]);
    free();
    await held;
    expect(await wrote).toBe('ended');
    expect(await readUses(dir)).toEqual([{ ...USE, end: 'mixed', endAt: at }]);
    // The pull request changed state since: the end stays.
    for (const end of ['mixed', 'bad'] as const)
      expect(await t.end('b1', 'item-7', end, () => true)).toBe('done-already');
    expect(await readUses(dir)).toEqual([{ ...USE, end: 'mixed', endAt: at }]);
    expect(await t.end('b1', 'item-9', 'good', () => true)).toBe('gone');
    expect(t.event.mock.calls).toEqual([
      ['brain.ways.end', { end: 'mixed', by: 'bot' }],
    ]);
    expect(t.changed.mock.calls).toEqual([['b1']]);
  });

  it('writes no old end into work that was finished again while it waited for the brain', async () => {
    const dir = await makeRepo();
    await keepUse(git, dir, USE);
    const t = ends({ path: dir });
    let isWatched = true;
    let free = () => {};
    const held = withBrainGit(dir, () => new Promise<void>((r) => (free = r)));
    const wrote = t.end('b1', 'item-7', 'bad', () => isWatched);
    await new Promise((r) => setTimeout(r, 50));
    isWatched = false;
    free();
    await held;
    expect(await wrote).toBe('later');
    expect(await readUses(dir)).toEqual([USE]);
    expect(t.event).not.toHaveBeenCalled();
  });

  it('reads the use of the work, when it is the brain’s turn', async () => {
    const dir = await makeRepo();
    await keepUse(git, dir, USE);
    const t = ends({ path: dir });
    let free = () => {};
    const held = withBrainGit(dir, () => new Promise<void>((r) => (free = r)));
    const seen = vi.fn();
    const read = t.use('b1', 'item-7').then(seen);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).not.toHaveBeenCalled();
    free();
    await held;
    await read;
    expect(seen).toHaveBeenCalledWith(USE);
    expect(await t.use('b1', 'item-9')).toBe('gone');
    expect(await ends(null).use('b1', 'item-7')).toBe('gone');
  });

  it('comes back later for a brain whose folder is away, or a use it cannot read', async () => {
    const dir = await makeRepo();
    const away = ends({ path: path.join(dir, 'away') });
    expect(await away.use('b1', 'item-7')).toBe('unreadable');
    expect(await away.end('b1', 'item-7', 'good', () => true)).toBe('later');
    await keepUse(git, dir, USE);
    const file = path.join(dir, useFile('item-7', INSTALL));
    await fs.writeFile(file, '{"format":');
    const t = ends({ path: dir });
    expect(await t.end('b1', 'item-7', 'good', () => true)).toBe('later');
    expect(await fs.readFile(file, 'utf8')).toBe('{"format":');
    expect(t.event).not.toHaveBeenCalled();
  });

  it('lets go of a brain that is gone, and waits for one that is archived or of another Shellie', async () => {
    const gone = ends(null);
    expect(gone.canEnd('b1')).toBe(true);
    expect(await gone.end('b1', 'item-7', 'good', () => true)).toBe('gone');
    expect(ends({}).canEnd('b1')).toBe(true);
    expect(ends({ archived: true }).canEnd('b1')).toBe(false);
    expect(ends({ templatesVersion: 23 }).canEnd('b1')).toBe(false);
    expect(ends({ templatesVersion: 999 }).canEnd('b1')).toBe(false);
  });
});
