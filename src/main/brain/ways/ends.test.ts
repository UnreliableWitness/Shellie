import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { Brain } from '../../../shared/brain';
import type { PullRequestRef, Task, Workspace } from '../../../shared/types';
import {
  useFile,
  type WayEnd,
  type WayUse,
  type WorkFigures,
} from '../../../shared/ways';
import { GitClient } from '../../services/GitClient';
import { kindRecords } from '../../../shared/botRecord';
import { aBuild, aSteer } from '../../test-helpers/build';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { testTask } from '../../test-helpers/task';
import type { PullEnd } from '../../trackers/Tracker';
import { TrackerError } from '../../trackers/TrackerError';
import { withBrainGit } from '../gitMutex';
import {
  createEndsPass,
  createGivenWatch,
  createUseEnds,
  endProps,
  FIRST_PASS_MS,
  PASS_EVERY_MS,
  startEndsPass,
  workComments,
  type EndAnswer,
  type EndMore,
  type Watched,
} from './ends';
import type { HowMerged } from './figures';
import { keepUse, readUses, readWayFiles, wayPageText } from './store';
import { WaysQueue } from './WaysQueue';

// The real ones, whose calls can be counted.
vi.mock('./store', { spy: true });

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
const mergedOn = (
  day: string,
  rounds = 0,
): Extract<PullEnd, { status: 'completed' }> => ({
  status: 'completed',
  asked: rounds > 0,
  rounds,
  mergedAt: `${day}T12:00:00.000Z`,
  byPerson: true,
});
const merged = mergedOn('2026-12-02');
const asked = mergedOn('2026-12-02', 1);
const active: PullEnd = { status: 'active' };
const abandoned: PullEnd = { status: 'abandoned' };

function setup(
  o: {
    task?: Task | null;
    build?: Partial<Build>;
    pulls?: Record<number, PullEnd | Error>;
    days?: number;
    canEnd?: boolean;
    canReview?: boolean;
    use?: Partial<WayUse> | 'gone' | 'unreadable';
    signals?: boolean;
    /** More tasks in the store than the watched one. */
    others?: Task[];
  } & Pick<Parameters<typeof createEndsPass>[0], 'kept' | 'connection'> = {},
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
      _o?: EndMore,
    ): Promise<EndAnswer> => 'ended',
  );
  const startReviews = vi.fn();
  const staged = vi.fn();
  const figures = vi.fn(
    async (_t: Task | undefined, how: HowMerged): Promise<WorkFigures> => ({
      size: 's',
      cost: { tokens: 9, eur: 0.1 },
      days: how.mergedAt === null ? null : 1,
      rounds: how.rounds,
    }),
  );
  const tasks = () => [...(now.task ? [now.task] : []), ...(o.others ?? [])];
  const pinned = vi.fn(async () => new Set<string>());
  const pass = createEndsPass({
    queue,
    pinned,
    now: () => new Date(Date.parse(SINCE) + now.days * DAY),
    task: (id) => tasks().find((t) => t.id === id),
    build: (id) => (build?.id === id ? build : undefined),
    use,
    ended,
    end,
    canEnd: () => o.canEnd ?? true,
    canReview: () => o.canReview ?? true,
    startReviews,
    staged,
    kept: o.kept,
    connection: o.connection,
    ...(o.signals
      ? {
          signals: {
            ready: () => true,
            tasks,
            title: (t: Task) => `masked ${t.name}`,
            figures: () => figures,
          },
        }
      : {}),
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
  return {
    now,
    build,
    use,
    ended,
    end,
    pass,
    watch,
    startReviews,
    staged,
    pinned,
    figures,
  };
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

describe('the record of a bot', () => {
  const built = {
    state: 'opened' as const,
    endedAt: SINCE,
    itemTags: ['size-m'],
    pulls: [pull(1)],
  };
  const mine = done({ botBuild: 'b1', pullRequest: pull(1), ways: undefined });

  it('is written of a build that was given no ways, with the type of its item', async () => {
    const t = setup({ task: mine, build: built, use: 'gone', signals: true });
    await t.watch();
    await t.pass.run();
    expect(t.end.mock.calls[0]?.[2]).toBe('good');
    const more = t.end.mock.calls[0]?.[4];
    expect(more?.fresh).toMatchObject({ by: 'bot', ways: [] });
    expect(more?.fresh).not.toHaveProperty('given');
    // The item's own size goes before the one of when the bot began.
    expect(more?.figures).toMatchObject({
      type: t.build?.item.type,
      size: 's',
    });
  });

  it('takes the size of when it began when the item says none now', async () => {
    const t = setup({ task: mine, build: built, use: 'gone', signals: true });
    t.figures.mockResolvedValueOnce({
      size: null,
      cost: null,
      days: null,
      rounds: 0,
    });
    await t.watch();
    await t.pass.run();
    expect(t.end.mock.calls[0]?.[4]?.figures.size).toBe('m');
  });

  it('says bad when a person took the work over', async () => {
    const t = setup({
      task: mine,
      build: { ...built, state: 'taken-over' },
      use: 'gone',
      signals: true,
    });
    await t.watch();
    await t.pass.run();
    expect(t.end.mock.calls[0]?.[2]).toBe('bad');
  });

  const steered = aSteer({ until: SINCE, told: true, direction: 'The old.' });
  const asWas = aSteer({ until: SINCE, told: true });
  const endOf = (
    over: Partial<Build>,
    pulls: Record<number, PullEnd> = { 1: merged },
  ) =>
    outcome({
      task: mine,
      build: { ...built, ...over },
      pulls,
      use: 'gone',
      signals: true,
    });

  it.each<[string, Partial<Build>, PullEnd, WayEnd]>([
    ['steered and merged', { steers: [steered] }, merged, 'mixed'],
    ['steered and closed', { steers: [steered] }, abandoned, 'bad'],
    ['handed back as it was', { steers: [asWas] }, merged, 'good'],
    [
      'steered, and finished by a person when it was ready',
      { steers: [steered], state: 'taken-over', usedReady: true },
      merged,
      'mixed',
    ],
    ['kept', { steers: [asWas], state: 'taken-over' }, merged, 'bad'],
    [
      'kept while it changed its open pull request',
      { steers: [asWas] },
      merged,
      'good',
    ],
  ])('says how a build ended that was %s', async (_, over, pullEnd, end) => {
    expect(await endOf(over, { 1: pullEnd })).toBe(end);
  });

  it.each([
    [1, 'ready'],
    [2, 'building'],
  ])(
    'with %i of the last five steered the kind of work is %s',
    async (n, state) => {
      const uses: WayUse[] = [];
      for (let i = 0; i < 5; i += 1)
        uses.push({
          ...USE,
          work: `item-${i}`,
          type: 'Bug',
          size: 's',
          end: (await endOf({ steers: i < n ? [steered] : [] })) as WayEnd,
        });
      expect(kindRecords(uses, [])).toMatchObject([{ state }]);
    },
  );

  it('is not made of a person’s work without ways', async () => {
    expect(
      await outcome({
        task: done({ pullRequest: pull(1) }),
        use: 'gone',
        signals: true,
      }),
    ).toBe('stopped');
  });
});

describe('what a pass asks', () => {
  const two = done({ pullRequest: pull(1), extraWorkspaces: [extra(2)] });
  const offline = new TrackerError('unreachable', 'It did not answer');

  it('asks no more how a pull request ended that did, while another is open', async () => {
    const t = setup({
      task: two,
      pulls: { 1: asked, 2: active },
      connection: () => 'c1',
    });
    await t.watch();
    await t.pass.run();
    await t.pass.run();
    const ids = () => t.ended.mock.calls.map(([, p]) => p.id);
    expect(ids()).toEqual([1, 2, 2]);
    t.now.pulls[2] = merged;
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    expect(ids()).toEqual([1, 2, 2, 2]);
    expect(t.end.mock.calls[0][2]).toBe('mixed');
  });

  it('asks a closed one once more before the work ends by it: it may be open again', async () => {
    const t = setup({
      task: two,
      pulls: { 1: abandoned, 2: active },
      connection: () => 'c1',
    });
    await t.watch();
    await t.pass.run();
    t.now.pulls = { 1: active, 2: merged };
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    t.now.pulls[1] = merged;
    await t.pass.run();
    expect(t.end.mock.calls.map((c) => c[2])).toEqual(['good']);
  });

  it('asks again what could be read only in part', async () => {
    const t = setup({
      task: two,
      pulls: { 1: { ...asked, rounds: null }, 2: active },
      connection: () => 'c1',
    });
    await t.watch();
    await t.pass.run();
    await t.pass.run();
    expect(t.ended.mock.calls.map(([, p]) => p.id)).toEqual([1, 2, 1, 2]);
  });

  it('asks for the other work of a connection when one pull request does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup({
      others: [2, 3].map((n) => done({ id: `t${n}`, pullRequest: pull(n) })),
      pulls: { 1: offline, 2: merged, 3: merged },
      connection: () => 'c1',
    });
    await t.watch();
    await t.watch({ work: 'item-8', taskId: 't2' });
    await t.watch({ work: 'item-9', taskId: 't3' });
    expect(await t.pass.run()).toEqual({ ended: 2, left: 1 });
    expect(t.end.mock.calls.map((c) => c[1])).toEqual(['item-8', 'item-9']);
  });

  it('looks once in a pass which work has a use, and reads only those', async () => {
    const kept = vi.fn(async () => (work: string) => work === 'item-8');
    const t = setup({ kept, signals: true, pulls: { 1: active } });
    for (const work of ['item-7', 'item-8', 'item-9']) await t.watch({ work });
    await t.pass.run();
    expect(kept.mock.calls).toEqual([['brain1']]);
    expect(t.use.mock.calls).toEqual([['brain1', 'item-8']]);
  });

  it('reads nothing of a brain that is away, and lets go of nothing', async () => {
    const kept = vi.fn(async () => 'unreadable' as const);
    const t = setup({ kept, signals: true });
    for (const work of ['item-7', 'item-8']) await t.watch({ work });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 2 });
    expect(kept).toHaveBeenCalledTimes(1);
    expect(t.use).not.toHaveBeenCalled();
  });

  it('writes no second use beside one that a look back kept since the list was made', async () => {
    const t = setup({
      task: done({
        pullRequest: pull(1),
        ways: [{ page: 'wiki/way-ask.md', steps: 1, full: true }],
      }),
      kept: async () => () => false,
      signals: true,
    });
    await t.watch();
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.end).not.toHaveBeenCalled();
    t.use.mockResolvedValue('gone');
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
  });
});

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
      "steered, where only the person's session followed ways",
      {
        build: {
          state: 'taken-over',
          steers: [aSteer({ until: SINCE, told: true, changed: true })],
        },
        use: { by: 'person' },
      },
      'good',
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

describe("an agent's own route that is held for the end of its work", () => {
  const OWN = {
    known: null,
    when: 'an import is slow',
    steps: [{ do: 'Measure it.', needs: '', outside: false }],
    ends: '',
    own: true as const,
  };
  /** Before the work was looked back at. */
  const EARLIER = '2026-11-28T13:00:00.000Z';
  const waits = () => queue.staged('brain1').flatMap((s) => s.ways);
  /** Work that is watched with an own route held for it. */
  const held = async (
    o: Parameters<typeof setup>[0] = {},
    {
      by = 'person',
      ...over
    }: Partial<Watched> & { by?: 'person' | 'bot' } = {},
  ) => {
    const t = setup({ signals: true, ...o });
    const watch: Watched = {
      brainId: 'brain1',
      work: 'item-7',
      taskId: 't1',
      buildId: t.build ? 'b1' : null,
      since: SINCE,
      ...over,
    };
    await queue.done('brain1', watch.work, [], by, watch, {
      title: 'Orders',
      from: 'finish',
      ways: [OWN],
    });
    expect(waits()).toEqual([]);
    return { ...t, held: () => queue.heldBy(watch) };
  };

  it('waits for a look once the end of its work is written, and it is good', async () => {
    const t = await held();
    await t.pass.run();
    expect(t.end).toHaveBeenCalledTimes(1);
    expect(waits()).toMatchObject([OWN]);
    expect(t.held()).toBeNull();
    expect(t.staged.mock.calls).toEqual([['brain1']]);
  });

  it.each([
    ['a change was asked', { pulls: { 1: asked } }],
    ['it was not accepted', { pulls: { 1: abandoned } }],
    ['its task was discarded', { task: null }],
    ['it is watched for 60 days', { pulls: { 1: active }, days: 60 }],
    ['no pull request came', { task: done(), days: 7 }],
    [
      'it has no use any more to write its end in',
      { use: 'gone' as const, task: null },
    ],
  ])('is gone when %s', async (_name, o) => {
    const t = await held(o);
    expect((await t.pass.run()).left).toBe(0);
    expect(waits()).toEqual([]);
    expect(t.held()).toBeNull();
    expect(t.staged).not.toHaveBeenCalled();
  });

  it('stays held while its pull request is open, or its end cannot be written', async () => {
    const t = await held({ pulls: { 1: active } });
    await t.pass.run();
    expect(t.held()).toBe('person');
    t.now.pulls = { 1: merged };
    t.end.mockResolvedValueOnce('later');
    await t.pass.run();
    expect(t.held()).toBe('person');
    await t.pass.run();
    expect(waits()).toHaveLength(1);
  });

  it.each([
    ['good', merged, 1],
    ['after a change', asked, 0],
  ] as const)(
    'goes by the pull requests of work that was given no ways, and writes no end (%s)',
    async (_name, end, n) => {
      const t = await held({ use: 'gone', pulls: { 1: end } });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
      expect(t.end).not.toHaveBeenCalled();
      expect(t.figures).not.toHaveBeenCalled();
      expect(waits()).toHaveLength(n);
      expect(queue.reviews()).toEqual([]);
    },
  );

  it('of work given no ways is let go of after 60 days too', async () => {
    const t = await held({ use: 'gone', pulls: { 1: active }, days: 59 });
    expect((await t.pass.run()).left).toBe(1);
    t.now.days = 60;
    expect((await t.pass.run()).left).toBe(0);
    expect(t.held()).toBeNull();
  });

  it('is judged by its own pull requests when the use has an earlier end', async () => {
    const t = await held({
      use: { end: 'good', endAt: EARLIER },
      pulls: { 1: abandoned },
    });
    await t.pass.run();
    expect(t.ended).toHaveBeenCalledTimes(1);
    expect(t.end).not.toHaveBeenCalled();
    expect(waits()).toEqual([]);
    const again = await held({ use: { end: 'bad', endAt: EARLIER } });
    await again.pass.run();
    expect(waits()).toHaveLength(1);
  });

  it('is not shown for a merge from before the end that was written: it was found after', async () => {
    const t = await held({
      use: { end: 'good', endAt: EARLIER },
      pulls: { 1: mergedOn('2026-11-28') },
      days: 6,
    });
    // A pull request of what was done since may still come.
    expect((await t.pass.run()).left).toBe(1);
    expect(t.held()).toBe('person');
    t.now.days = 7;
    expect((await t.pass.run()).left).toBe(0);
    expect(waits()).toEqual([]);
    const second = await held({
      task: done({ pullRequest: pull(1), extraWorkspaces: [extra(2)] }),
      use: { end: 'good', endAt: EARLIER },
      pulls: { 1: mergedOn('2026-11-28'), 2: merged },
    });
    await second.pass.run();
    expect(waits()).toHaveLength(1);
  });

  it('is shown for a merge from before it was held, once: a later one needs a later merge', async () => {
    const o = { use: 'gone' as const, pulls: { 1: mergedOn('2026-11-20') } };
    const first = await held(o);
    await first.pass.run();
    expect(waits()).toHaveLength(1);
    await queue.clearStaged(
      'brain1',
      queue.staged('brain1').map((s) => s.id),
    );
    // The task was reopened: its old pull request says nothing of what was done since.
    const again = await held({ ...o, days: 6 });
    expect((await again.pass.run()).left).toBe(1);
    expect(again.held()).toBe('person');
    again.now.days = 7;
    expect((await again.pass.run()).left).toBe(0);
    expect(waits()).toEqual([]);
    const second = await held({
      ...o,
      task: done({ pullRequest: pull(1), extraWorkspaces: [extra(2)] }),
      pulls: { ...o.pulls, 2: merged },
    });
    await second.pass.run();
    expect(waits()).toHaveLength(1);
  });

  it.each([
    [
      'a bot, let in by nobody',
      { pulls: { 1: { ...merged, byPerson: false } } },
      'bot' as const,
    ],
    [
      'work of which one pull request was closed',
      {
        task: done({ pullRequest: pull(1), extraWorkspaces: [extra(2)] }),
        pulls: { 1: merged, 2: abandoned },
      },
      'person' as const,
    ],
  ])(
    'is not shown later for a merge by which one was dropped (%s)',
    async (_name, o, by) => {
      const first = await held({ use: 'gone', ...o }, { by });
      expect((await first.pass.run()).left).toBe(0);
      expect(waits()).toEqual([]);
      const again = await held({ use: 'gone' });
      expect((await again.pass.run()).left).toBe(1);
      expect(waits()).toEqual([]);
    },
  );

  it('is not shown for a used merge either when the work was given ways since', async () => {
    const first = await held({ use: 'gone' });
    await first.pass.run();
    await queue.clearStaged(
      'brain1',
      queue.staged('brain1').map((s) => s.id),
    );
    const again = await held();
    await again.pass.run();
    expect(again.end).toHaveBeenCalledTimes(1);
    expect(waits()).toEqual([]);
  });

  it('is shown after a quit between writing the end and letting go of the work', async () => {
    const t = await held({
      use: { end: 'good', endAt: '2026-12-03T12:00:00.000Z' },
      days: 3,
    });
    await t.pass.run();
    expect(waits()).toHaveLength(1);
  });

  it.each([
    ['given no ways', { use: 'gone' as const }],
    ['with a use', { use: {} }],
  ])(
    'of a bot is shown only when a person let its pull request in (work %s)',
    async (_name, o) => {
      const pulls = { 1: { ...merged, byPerson: false } };
      const build = { state: 'opened' as const };
      const bots = await held({ ...o, build, pulls }, { by: 'bot' });
      expect((await bots.pass.run()).left).toBe(0);
      expect(waits()).toEqual([]);
      // By a later merge: the first one was used.
      const later = { ...mergedOn('2026-12-03'), byPerson: false };
      const persons = await held({ ...o, pulls: { 1: later }, days: 3 });
      await persons.pass.run();
      expect(waits()).toMatchObject([{ ownBy: 'person' }]);
    },
  );

  it("of a bot goes by the build: taken over is no good end, and the author's words count", async () => {
    const over = await held(
      { use: 'gone', build: { state: 'taken-over' } },
      { by: 'bot' },
    );
    await over.pass.run();
    expect(waits()).toEqual([]);
    const opened = await held(
      { use: 'gone', build: { state: 'opened' } },
      { by: 'bot' },
    );
    await opened.pass.run();
    expect(opened.ended.mock.calls[0][2]).toEqual({ authorCounts: true });
    expect(waits()).toHaveLength(1);
  });

  it.each([
    ['given no ways', { use: 'gone' as const }, 0],
    ['with a use', { use: {} }, 1],
  ])(
    'is not shown for a merge without a date: it waits seven days for one (work %s)',
    async (_name, o, ends) => {
      const undated = { ...merged, mergedAt: '' };
      const first = await held({
        ...o,
        pulls: { 1: undated },
        days: 6,
        connection: () => 'c1',
      });
      expect((await first.pass.run()).left).toBe(1);
      expect(first.end).toHaveBeenCalledTimes(ends);
      // The end that was written stays.
      if (ends)
        first.use.mockResolvedValue({
          ...USE,
          end: 'good',
          endAt: '2026-12-07T12:00:00.000Z',
        });
      expect((await first.pass.run()).left).toBe(1);
      expect(first.held()).toBe('person');
      expect(waits()).toEqual([]);
      first.now.pulls = { 1: merged };
      expect((await first.pass.run()).left).toBe(0);
      expect(waits()).toHaveLength(1);
      expect(first.end).toHaveBeenCalledTimes(ends);
    },
  );

  it('is gone when a merge has no date after seven days', async () => {
    const t = await held({
      use: 'gone',
      pulls: { 1: { ...merged, mergedAt: '' } },
      days: 7,
    });
    expect((await t.pass.run()).left).toBe(0);
    expect(waits()).toEqual([]);
    expect(t.held()).toBeNull();
  });

  it('is not shown when it would change a way that was pinned since', async () => {
    const PINNED = 'wiki/way-pinned.md';
    const t = await held();
    await queue.done('brain1', 'item-7', [], 'person', queue.watched()[0], {
      title: 'Orders',
      from: 'finish',
      ways: [{ ...OWN, known: PINNED }],
    });
    t.pinned.mockResolvedValue(new Set([PINNED]));
    await t.pass.run();
    expect(waits()).toMatchObject([{ known: null }]);
    expect(t.held()).toBeNull();
  });

  it('is not shown for the end of another task on the same work', async () => {
    const work = 'branch-feature-1-x';
    const t = await held(
      {
        task: null,
        others: [done({ id: 't2', pullRequest: pull(1) })],
      },
      { work },
    );
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    expect(waits()).toEqual([]);
  });
});

describe('from skills 26 on', () => {
  const WAYS: Task['ways'] = [
    { page: 'wiki/way-ask.md', steps: 1, full: true },
    { page: 'wiki/way-named.md', steps: 1 },
  ];
  const given = (over: Partial<Task> = {}) =>
    done({ pullRequest: pull(1), ways: WAYS, ...over });
  const FRESH = {
    format: 1,
    title: 'masked A task',
    at: SINCE,
    by: 'person',
    ways: [],
    given: ['wiki/way-ask.md'],
    looked: false,
  };
  const work = 'branch-feature-1-x';
  const setup26 = (o: Parameters<typeof setup>[0] = {}) =>
    setup({ signals: true, use: 'gone', task: given(), ...o });

  it('writes a use for work nobody looked back at, with its end and figures', async () => {
    const t = setup26({ pulls: { 1: asked } });
    await t.watch({ work });
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    expect(t.end.mock.calls[0].slice(0, 3)).toEqual(['brain1', work, 'mixed']);
    expect(t.end.mock.calls[0][4]).toEqual({
      figures: { size: 's', cost: { tokens: 9, eur: 0.1 }, days: 1, rounds: 1 },
      fresh: { ...FRESH, work },
    });
    // Nobody asked to learn from it, so its review is not read either.
    expect(queue.reviews()).toEqual([]);
  });

  it('adds the figures to a use that was looked at', async () => {
    const t = setup26({
      use: { by: 'person', looked: true },
      task: given({ extraWorkspaces: [extra(2), extra(3)] }),
      pulls: {
        1: mergedOn('2026-12-02', 2),
        2: mergedOn('2026-12-04', 1),
        3: mergedOn('2026-12-03'),
      },
    });
    await t.watch();
    await t.pass.run();
    expect(t.figures.mock.calls[0][1]).toEqual({
      mergedAt: '2026-12-04T12:00:00.000Z',
      rounds: 3,
    });
    expect(t.end.mock.calls[0][4]).toEqual({
      figures: { size: 's', cost: { tokens: 9, eur: 0.1 }, days: 1, rounds: 3 },
    });
    expect(queue.reviews()).toHaveLength(1);
  });

  it('writes no end while its figures cannot be read, until day 60', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup26();
    t.figures.mockRejectedValue(new Error('offline'));
    await t.watch({ work });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.end).not.toHaveBeenCalled();
    t.now.days = 60;
    expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
  });

  it.each([
    ['cannot be written', { canEnd: false }],
    ['has a use that cannot be read', { use: 'unreadable' }],
  ] as [string, Parameters<typeof setup>[0]][])(
    'lets go after 60 days of the work of a brain that %s',
    async (_name, o) => {
      const t = setup26({ ...o, days: 59 });
      await t.watch({ work });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
      t.now.days = 60;
      expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
      expect(t.end).not.toHaveBeenCalled();
    },
  );

  describe('when a person said not to learn from it', () => {
    it('writes no use, and lets go of its work', async () => {
      const t = setup26();
      await t.watch({ work });
      await queue.dontLearn('brain1', work, 't1');
      expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
      expect(t.end).not.toHaveBeenCalled();
      expect(t.ended).not.toHaveBeenCalled();
    });

    it('still ends a use that was kept before', async () => {
      const t = setup26({ use: { by: 'person' } });
      await t.watch({ work });
      await queue.dontLearn('brain1', work, 't1');
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    });

    it('writes one after all when they say yes at a later Finish', async () => {
      const t = setup26();
      await t.watch({ work });
      await queue.dontLearn('brain1', work, 't1');
      await queue.add({
        brainId: 'brain1',
        work,
        title: 'Orders',
        from: 'finish',
        sessions: [{ agent: 'claude', id: 's1' }],
        repoIds: [],
        taskId: 't1',
      });
      // Too short to look back at.
      await queue.done('brain1', work, ['s1']);
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
      expect(t.end.mock.calls[0][4]?.fresh).toMatchObject({ looked: false });
    });
  });

  it('knows no merge of work that was not accepted, and its rounds as counted', async () => {
    const t = setup26({
      task: given({ extraWorkspaces: [extra(2)] }),
      pulls: { 1: asked, 2: abandoned },
    });
    await t.watch({ work });
    await t.pass.run();
    expect(t.end.mock.calls[0][2]).toBe('bad');
    expect(t.figures.mock.calls[0][1]).toEqual({ mergedAt: null, rounds: 1 });
    const closed = setup26({ pulls: { 1: abandoned } });
    await closed.watch({ work });
    await closed.pass.run();
    expect(closed.figures.mock.calls[0][1]).toEqual({
      mergedAt: null,
      rounds: null,
    });
  });

  it.each([
    ['its task is still open', { task: given({ finishedAt: null }) }, 'waits'],
    [
      'its task is open for longer than a use is watched',
      { task: given({ finishedAt: null }), days: 90 },
      'waits',
    ],
    [
      'its task was finished 60 days ago',
      { days: 60, pulls: { 1: active } },
      'stopped',
    ],
    ['its task was discarded', { task: null }, 'stopped'],
    [
      'its task does not say which ways were given in full',
      { task: given({ ways: WAYS.slice(1) }) },
      'stopped',
    ],
    ['the use has its end', { use: { end: 'good' } }, 'stopped'],
    ['the use cannot be read now', { use: 'unreadable' }, 'waits'],
    [
      'no pull request for 7 days after Finish',
      { task: done({ ways: WAYS }), days: 7 },
      'stopped',
    ],
  ] as [string, Parameters<typeof setup>[0], string][])(
    'writes nothing when %s',
    async (_name, o, expected) => {
      const t = setup26(o);
      await t.watch({ work });
      const { left } = await t.pass.run();
      expect(left ? 'waits' : 'stopped').toBe(expected);
      expect(t.end).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['0', ['', '2026-12-03', '2026-12-02']],
    ['1', ['2026-12-03', '', '2026-12-02']],
    ['2', ['2026-12-02', '2026-12-03', 'soon']],
  ])('leaves out a merge without a time, as number %s', async (_name, days) => {
    const at = (day: string) =>
      /^\d/.test(day) ? `${day}T12:00:00.000Z` : day;
    const t = setup26({
      task: given({ extraWorkspaces: [extra(2), extra(3)] }),
      pulls: Object.fromEntries(
        days.map((day, i) => [i + 1, { ...merged, mergedAt: at(day) }]),
      ),
    });
    await t.watch({ work });
    await t.pass.run();
    expect(t.figures.mock.calls[0][1].mergedAt).toBe(at('2026-12-03'));
  });

  it('does not know the rounds when one pull request cannot say', async () => {
    const t = setup26({
      task: given({ extraWorkspaces: [extra(2), extra(3)] }),
      pulls: { 1: asked, 2: { ...asked, rounds: null }, 3: asked },
    });
    await t.watch({ work });
    await t.pass.run();
    expect(t.end.mock.calls[0][2]).toBe('mixed');
    expect(t.figures.mock.calls[0][1].rounds).toBeNull();
  });

  describe('with a use of an earlier task', () => {
    const LATER = '2026-12-02T12:00:00.000Z';
    const first = given();
    const second = (over: Partial<Task> = {}) =>
      done({ id: 't2', ways: WAYS, finishedAt: null, ...over });
    /** The second task has the watch since its setup, a day after the use was kept. */
    const watched = async (o: Parameters<typeof setup>[0]) => {
      const t = setup26({ use: { by: 'person' }, ...o });
      await t.watch({ work, taskId: 't2', since: LATER });
      return t;
    };

    it('waits for the second task, and counts its days from its Finish', async () => {
      const t = await watched({ task: second(), days: 50 });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
      t.now.task = second({
        pullRequest: pull(1),
        finishedAt: new Date(Date.parse(SINCE) + 59 * DAY).toISOString(),
      });
      t.now.days = 90;
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    });

    it('waits 60 days for it', async () => {
      const t = await watched({ task: second(), days: 60.5 });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
      t.now.days = 61;
      expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
    });

    it('goes by the pull requests of the first when the second is discarded', async () => {
      const t = await watched({
        task: null,
        others: [second({ id: 't3' }), first],
        pulls: { 1: asked },
      });
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
      expect(t.ended.mock.calls[0][0].id).toBe('t1');
      expect(t.end.mock.calls[0].slice(0, 3)).toEqual([
        'brain1',
        work,
        'mixed',
      ]);
      expect(queue.reviews()).toMatchObject([{ taskId: 't1' }]);
    });

    it.each([
      ['no other task', []],
      ['no other task with a pull request', [done({ ways: WAYS })]],
      ['only other work', [given({ branch: 'feature/other' })]],
    ])('stops when it is discarded and there is %s', async (_name, others) => {
      const t = await watched({ task: null, others });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
      expect(t.end).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['a task that was reopened', undefined],
    ['a build that failed', { state: 'failed' }],
  ] as [string, Partial<Build> | undefined][])(
    'ends the use of %s by its pull request, without another Finish',
    async (_name, build) => {
      const t = setup26({
        use: { by: 'person' },
        task: given({ finishedAt: null }),
        build,
        pulls: { 1: active },
      });
      await t.watch({ work });
      expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
      t.now.pulls = { 1: merged };
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    },
  );

  it('still lets go of the use of a reopened task after 60 days', async () => {
    const t = setup26({
      use: { by: 'person' },
      task: given({ finishedAt: null }),
      pulls: { 1: active },
      days: 60,
    });
    await t.watch({ work });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
  });

  describe('is watched from the setup of its task', () => {
    const watchOf = (tasks: Task[], ready = true) =>
      createGivenWatch({
        queue,
        ready: () => ready,
        task: (id) => tasks.find((t) => t.id === id),
        build: (id) =>
          ({
            b1: aBuild({ id, pulls: [pull(4)] }),
            b2: aBuild({ id, state: 'let-go', endedAt: SINCE }),
            b3: aBuild({ id, state: 'ready' }),
          })[id],
        now: () => new Date(SINCE),
      });
    const second = given({ id: 't2', finishedAt: null });
    const on = () => queue.watched().map((w) => w.taskId);

    it.each([
      ['is still open', given({ finishedAt: null }), 't1'],
      ['is finished without a pull request', done({ ways: WAYS }), 't2'],
      ['is finished with a pull request', given(), 't1'],
      [
        'is of a bot whose build ended without one',
        given({ finishedAt: null, pullRequest: null, botBuild: 'b2' }),
        't2',
      ],
      [
        'is of a bot whose build goes on',
        given({ finishedAt: null, pullRequest: null, botBuild: 'b3' }),
        't1',
      ],
      [
        'is finished and its build has one',
        done({ ways: WAYS, botBuild: 'b1' }),
        't1',
      ],
    ])(
      'and stays on a first task or not when that %s',
      async (_name, first, expected) => {
        const watch = watchOf([first, second]);
        await watch(first, 'brain1');
        expect(queue.watched()).toEqual([
          {
            brainId: 'brain1',
            work,
            taskId: 't1',
            buildId: first.botBuild ?? null,
            since: SINCE,
          },
        ]);
        await watch(second, 'brain1');
        expect(on()).toEqual([expected]);
      },
    );

    it('and goes on in the second when the first is gone', async () => {
      await watchOf([given()])(given(), 'brain1');
      await watchOf([second])(second, 'brain1');
      expect(on()).toEqual(['t2']);
    });

    it('not in a brain below 26, nor without a way in full', async () => {
      await watchOf([second], false)(second, 'brain1');
      const named = given({ ways: WAYS.slice(1) });
      await watchOf([named])(named, 'brain1');
      expect(on()).toEqual([]);
    });
  });

  it('waits for the look back that is still to come', async () => {
    const t = setup26();
    await t.watch({ work });
    await queue.add({
      brainId: 'brain1',
      work,
      title: 'Orders',
      from: 'finish',
      sessions: [{ agent: 'claude', id: 's1' }],
      repoIds: [],
    });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 1 });
    expect(t.ended).not.toHaveBeenCalled();
    // Its job failed twice: nobody looks back at it any more.
    await queue.failed('brain1', work);
    await queue.failed('brain1', work);
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
  });

  it.each([
    ['opened', 'bot', 'good'],
    ['taken-over', 'bot', 'bad'],
    ['failed', 'person', 'good'],
  ] as const)(
    'a build that was %s: whose work it is',
    async (state, by, end) => {
      const t = setup26({
        build: { state, endedAt: SINCE },
        task: given({
          botBuild: 'b1',
          finishedAt: state === 'opened' ? null : SINCE,
        }),
      });
      // The build was not known yet when its task was set up.
      await t.watch({ work, buildId: null });
      expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
      expect(t.end.mock.calls[0][2]).toBe(end);
      expect(t.end.mock.calls[0][4]?.fresh).toMatchObject({ by, at: SINCE });
    },
  );

  it('writes no second use for a task whose branch was renamed', async () => {
    const t = setup26();
    t.use.mockImplementation(async (_b, w) =>
      w === work ? { ...USE, end: 'good' } : 'gone',
    );
    await t.watch({ work: 'branch-old-name' });
    expect(await t.pass.run()).toEqual({ ended: 0, left: 0 });
    expect(t.end).not.toHaveBeenCalled();
  });
});

describe('below skills 26', () => {
  it('ends a use as before, and writes none of its own', async () => {
    const t = setup();
    await t.watch();
    await t.pass.run();
    expect(t.end.mock.calls[0][4]).toBeUndefined();
    const none = setup({
      use: 'gone',
      task: done({
        pullRequest: pull(1),
        ways: [{ page: 'wiki/way-ask.md', steps: 1, full: true }],
      }),
    });
    await none.watch();
    expect(await none.pass.run()).toEqual({ ended: 0, left: 0 });
    expect(none.end).not.toHaveBeenCalled();
  });
});

describe('the look at a review', () => {
  const REVIEW = {
    brainId: 'brain1',
    work: 'item-7',
    title: 'Orders',
    taskId: 't1',
    buildId: null,
    by: 'bot',
    since: SINCE,
  };

  it.each([
    ['mixed', asked, [REVIEW]],
    ['bad', abandoned, [REVIEW]],
    ['good', merged, []],
  ] as const)(
    'is queued for work that ended %s: %#',
    async (_n, e, expected) => {
      const t = setup({ pulls: { 1: e } });
      await t.watch();
      t.startReviews.mockImplementation(() =>
        expect(queue.reviews()).toEqual(expected),
      );
      await t.pass.run();
      expect(queue.reviews()).toEqual(expected);
      expect(t.startReviews).toHaveBeenCalledOnce();
      // Once: neither the next pass nor a restart queues it again.
      const again = new WaysQueue(path.join(data, 'ways.json'));
      await again.load();
      await t.pass.run();
      expect(again.reviews()).toEqual(expected);
      expect(queue.reviews()).toEqual(expected);
    },
  );

  it('knows the task and the build of a bot’s work', async () => {
    const t = setup({ build: { state: 'taken-over' } });
    await t.watch({ taskId: null });
    await t.pass.run();
    expect(queue.reviews()).toEqual([{ ...REVIEW, buildId: 'b1' }]);
  });

  it.each(['done-already', 'gone', 'later'] as const)(
    'is not queued when the end was not written: %s',
    async (answer) => {
      const t = setup({ pulls: { 1: asked } });
      await t.watch();
      t.end.mockResolvedValueOnce(answer);
      await t.pass.run();
      expect(queue.reviews()).toEqual([]);
    },
  );

  it('is not queued below the skills that know it, and the end is still written', async () => {
    const t = setup({ pulls: { 1: asked }, canReview: false });
    await t.watch();
    expect(await t.pass.run()).toEqual({ ended: 1, left: 0 });
    expect(queue.reviews()).toEqual([]);
  });

  it('starts none once Shellie quits', async () => {
    const t = setup();
    const stop = new AbortController();
    stop.abort();
    await t.pass.run(stop.signal);
    expect(t.startReviews).not.toHaveBeenCalled();
  });

  const said = (text: string) => ({ text, file: null });
  it('reads the comments of all its pull requests, oldest first, 30 at most', async () => {
    const reviewed = vi.fn(async (_t: Task, p: PullRequestRef, _o: object) =>
      Array.from({ length: 20 }, (_, i) => said(`${p.id}.${i}`)),
    );
    const task = done({ pullRequest: pull(2), extraWorkspaces: [extra(1)] });
    const read = workComments({
      task: () => task,
      build: () => aBuild({ id: 'b1', pulls: [pull(2)] }),
      reviewed,
    });
    const found = await read({ ...REVIEW, by: 'bot', buildId: 'b1' });
    expect(reviewed.mock.calls).toEqual([
      [task, pull(1), { authorCounts: true }],
      [task, pull(2), { authorCounts: true }],
    ]);
    expect(found.comments).toHaveLength(30);
    expect(found.comments[0]).toEqual(said('1.0'));
    expect(found.comments[20]).toEqual(said('2.0'));
    expect(found.repoIds).toContain('r2');
    await read({ ...REVIEW, by: 'person' });
    expect(reviewed.mock.lastCall?.[2]).toEqual({ authorCounts: false });
  });

  it('finds none for a task that is gone, and throws when a tracker does', async () => {
    const reviewed = vi.fn(async () => {
      throw new Error('offline');
    });
    const o = { build: () => undefined, reviewed };
    expect(
      await workComments({ ...o, task: () => undefined })({
        ...REVIEW,
        by: 'person',
      }),
    ).toEqual({ comments: [], repoIds: [] });
    expect(reviewed).not.toHaveBeenCalled();
    await expect(
      workComments({ ...o, task: () => done({ pullRequest: pull(1) }) })({
        ...REVIEW,
        by: 'person',
      }),
    ).rejects.toThrow('offline');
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

  it('says which work has a use by a look at the names, and that a brain is away', async () => {
    const dir = await makeRepo();
    await keepUse(git, dir, USE);
    await keepUse(git, dir, { ...USE, work: 'item-8', install: 'bbbbbbbb' });
    const has = await ends({ path: dir }).kept('b1');
    expect(has).not.toBe('unreadable');
    if (has !== 'unreadable')
      expect(['item-7', 'item-8', 'item-9'].map(has)).toEqual([
        true,
        false,
        false,
      ]);
    const away = ends({ path: path.join(data, 'away') });
    expect(await away.kept('b1')).toBe('unreadable');
    expect(await away.use('b1', 'item-7')).toBe('unreadable');
    // No record yet is a brain without uses; one that is gone has none.
    for (const t of [ends({ path: await makeRepo() }), ends(null)]) {
      const none = await t.kept('b1');
      expect(none !== 'unreadable' && none('item-7')).toBe(false);
    }
  });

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

  it('writes a use of its own with its end and figures, in one commit, and tells nobody', async () => {
    const dir = await makeRepo();
    const t = ends({ path: dir });
    const count = () => git.run(dir, ['rev-list', '--count', 'HEAD']);
    const before = Number(await count());
    const figures = { size: null, cost: null, days: 1.5, rounds: 0 };
    const { install: _i, end: _e, endAt: _a, ...use } = USE;
    const fresh = {
      ...use,
      ways: [],
      given: ['wiki/way-ask.md'],
      looked: false,
    };
    const write = () =>
      t.end('b1', 'item-7', 'good', () => true, { figures, fresh });
    expect(await write()).toBe('ended');
    const [kept] = await readUses(dir);
    expect(kept).toEqual({
      ...fresh,
      size: null,
      days: 1.5,
      rounds: 0,
      install: 'aaaaaaaa',
      end: 'good',
      endAt: at,
    });
    expect(Number(await count())).toBe(before + 1);
    expect(t.event).not.toHaveBeenCalled();
    expect(t.changed).toHaveBeenCalledOnce();
    expect(await write()).toBe('done-already');
  });

  it('takes the cost out of the records of a brain that is here and in use, and says when it did', async () => {
    const dir = await makeRepo();
    const file = useFile('item-7', 'aaaaaaaa');
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(
      path.join(dir, file),
      JSON.stringify({
        ...USE,
        install: 'aaaaaaaa',
        end: 'good',
        endAt: at,
        cost: { tokens: 9, eur: 0.1 },
      }),
    );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'old']);
    const text = () => fs.readFile(path.join(dir, file), 'utf8');
    await ends({ path: dir, archived: true }).cleanCosts('b1');
    expect(await text()).toContain('eur');
    const t = ends({ path: dir });
    await t.cleanCosts('b1');
    await t.cleanCosts('b1');
    await t.cleanCosts('gone');
    expect(await text()).not.toContain('eur');
    expect(t.changed.mock.calls).toEqual([['b1']]);
  });

  describe('from skills 26 on', () => {
    const ASK = 'wiki/way-ask.md';
    const TRY = 'wiki/way-try.md';
    const { install: _i, end: _e, endAt: _a, ...bare } = USE;
    const known: WorkFigures = {
      size: 'm',
      cost: { tokens: 1000, eur: 7.31 },
      days: 2.4,
      rounds: 1,
    };
    const unknown: WorkFigures = {
      size: null,
      cost: null,
      days: null,
      rounds: null,
    };
    const withPage = async (dir: string, page: string) => {
      await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(dir, page),
        wayPageText({
          when: 'a coupon is refused',
          steps: [{ do: 'Ask the shop.', needs: '', outside: false }],
          ends: '',
          today: '2026-12-01',
        }),
      );
    };
    const told = (t: ReturnType<typeof ends>, name: string) =>
      t.event.mock.calls.filter(([n]) => n === name).map(([, ...rest]) => rest);

    it('tells an end with bands, never the figures themselves', async () => {
      const dir = await makeRepo();
      await keepUse(git, dir, USE);
      const t = ends({ path: dir, templatesVersion: 26 });
      await t.end('b1', 'item-7', 'mixed', () => true, { figures: known });
      expect(t.event.mock.calls).toEqual([
        [
          'brain.ways.end',
          {
            end: 'mixed',
            by: 'bot',
            figures: 'yes',
            size: 'm',
            costBand: '5-20',
            daysBand: '1-3',
            followed: 'yes',
          },
        ],
      ]);
    });

    it('tells of work that followed nothing, and of figures nobody knows', async () => {
      const dir = await makeRepo();
      const t = ends({ path: dir, templatesVersion: 26 });
      const fresh = { ...bare, ways: [], given: [ASK], looked: false };
      await t.end('b1', 'item-7', 'good', () => true, {
        figures: unknown,
        fresh,
      });
      expect(t.event.mock.calls).toEqual([
        [
          'brain.ways.end',
          {
            end: 'good',
            by: 'bot',
            figures: 'no',
            size: 'none',
            costBand: 'unknown',
            daysBand: 'unknown',
            followed: 'no',
          },
        ],
      ]);
    });

    it.each([
      [0.99, 0.9, '<1', '<1'],
      [1, 1, '1-5', '1-3'],
      [5, 3, '5-20', '3-7'],
      [20, 7, '5-20', '3-7'],
      [20.01, 7.1, '>20', '>7'],
      [0, 0, '<1', '<1'],
      // Tokens without a price: what they cost is not known.
      [null, 0, 'unknown', '<1'],
    ])('puts %s euro and %d days in a band', (eur, days, cost, time) => {
      expect(
        endProps({ ...USE, size: 's', cost: { tokens: 5, eur }, days }, 'good'),
      ).toMatchObject({ costBand: cost, daysBand: time, figures: 'yes' });
    });

    it('tells from which state to which the ways of the work went, and no more', async () => {
      const dir = await makeRepo();
      await withPage(dir, ASK);
      await withPage(dir, TRY);
      for (const work of ['item-1', 'item-2'])
        await keepUse(git, dir, { ...USE, work, end: 'good', endAt: SINCE });
      // Given the one, and followed the other: only that one's third good end.
      await keepUse(git, dir, { ...USE, given: [TRY], looked: true });
      vi.mocked(readWayFiles).mockClear();
      const t = ends({ path: dir, templatesVersion: 26 });
      await t.end('b1', 'item-7', 'good', () => true, { figures: known });
      expect(readWayFiles).toHaveBeenCalledOnce();
      expect(told(t, 'brain.ways.state')).toEqual([
        [{ from: 'trying', to: 'proven' }],
      ]);
      await keepUse(git, dir, { ...USE, work: 'item-8' });
      await t.end('b1', 'item-8', 'good', () => true, { figures: known });
      expect(told(t, 'brain.ways.state')).toHaveLength(1);
      expect(JSON.stringify(t.event.mock.calls)).not.toMatch(
        /wiki|item-|Orders|coupon|7\.31|2\.4/,
      );
    });

    it('reads no way for a use that names none', async () => {
      const dir = await makeRepo();
      await withPage(dir, ASK);
      // Not one Shellie keeps itself.
      await keepUse(git, dir, USE);
      await fs.writeFile(
        path.join(dir, useFile('item-7', INSTALL)),
        JSON.stringify({ ...USE, ways: [] }),
      );
      vi.mocked(readWayFiles).mockClear();
      const t = ends({ path: dir, templatesVersion: 26 });
      await t.end('b1', 'item-7', 'good', () => true, { figures: known });
      expect(readWayFiles).not.toHaveBeenCalled();
      expect(told(t, 'brain.ways.end')).toHaveLength(1);
      expect(told(t, 'brain.ways.state')).toEqual([]);
    });

    it('tells no state below 26', async () => {
      const dir = await makeRepo();
      await withPage(dir, ASK);
      for (const work of ['item-1', 'item-2'])
        await keepUse(git, dir, { ...USE, work, end: 'good', endAt: SINCE });
      await keepUse(git, dir, USE);
      const t = ends({ path: dir, templatesVersion: 25 });
      await t.end('b1', 'item-7', 'good', () => true);
      expect(t.event.mock.calls).toEqual([
        ['brain.ways.end', { end: 'good', by: 'bot' }],
      ]);
    });
  });

  it('knows skills 26', () => {
    expect(ends({ templatesVersion: 26 }).isSignals('b1')).toBe(true);
    expect(ends({ templatesVersion: 25 }).isSignals('b1')).toBe(false);
    expect(ends(null).isSignals('b1')).toBe(false);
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

  it('reads reviews for a brain that is here, awake and at skills 25', () => {
    expect(ends({ templatesVersion: 25 }).canReview('b1')).toBe(true);
    expect(ends({ templatesVersion: 24 }).canReview('b1')).toBe(false);
    expect(ends({ templatesVersion: 999 }).canReview('b1')).toBe(false);
    expect(ends({ templatesVersion: 25, archived: true }).canReview('b1')).toBe(
      false,
    );
    expect(ends(null).canReview('b1')).toBe(false);
  });
});
