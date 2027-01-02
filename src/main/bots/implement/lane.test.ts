import type { BudgetStop } from '../../../shared/unattended';
import type { PullsPart } from '../../trackers/Tracker';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProbe } from '../../../shared/agents';
import {
  owesDirection,
  personHas,
  steersOf,
  type Build,
  type TidyLeft,
} from '../../../shared/botBuild';
import type { Brain } from '../../../shared/brain';
import type { BotPage } from '../../../shared/bots';
import { finishWaitsWords } from '../../../shared/buildView';
import type { Repo, Task } from '../../../shared/types';
import {
  aBuild,
  aCheck,
  aDone,
  aReview,
  FOUND,
} from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import {
  trackedItem,
  TRACKERS,
  type TrackedItem,
} from '../../test-helpers/trackedItem';
import type { WorkToLearn } from '../../brain/ways/WaysQueue';
import { dayRoom } from '../ceiling';
import type { BuildBlock } from '../scheduler';
import { BuildStore } from './BuildStore';
import { handOver, putRight } from './handOver';
import { isOurs, markOf, type ItemDeps } from './item';
import { createLane, type Lane, type LaneDeps } from './lane';
import { createBuildLookBack } from './lookBack';
import type { AgentEnd, Heard, PipelineSteps } from './pipeline';
import type { SinceLeft } from './tidyBack';

const P = 'c1';
const ME = 'an@example.com';
const CLEAR = ['triaged', 'size-s', 'risk-low', 'implementer-clear'];
const bot = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
} as BotPage;
const MIN = 60_000;
const LEFT: TidyLeft = {
  repoId: 'r1',
  head: 'c1',
  branch: 'fix/7',
  tip: 'c1',
  files: [],
};
const AS_IT_WAS: SinceLeft = {
  problem: null,
  same: true,
  commits: [],
  files: [],
};
const CHANGED: SinceLeft = {
  problem: null,
  same: false,
  commits: ['shop-api: Use the old exporter'],
  files: ['shop-api/src/basket.ts'],
};
const STEERED = {
  result: 'steered',
  direction: 'The old exporter stays.',
  plan: [{ do: 'Take the old exporter back.', idea: null }],
};
const HAS_IT = 'You have this build. Hand it back or keep it first.';

const until = (seen: () => unknown) =>
  vi.waitFor(() => expect(seen()).toBeTruthy(), {
    timeout: 10_000,
    interval: 5,
  });

describe.each(TRACKERS)('the lane, on %s', (name) => {
  let world: TrackedItem;
  let root: string;
  /** Every lane of the test: one that goes on after a failure would make the next tests fail too. */
  const lanes: Lane[] = [];
  beforeEach(async () => {
    world = await trackedItem(name);
    world.retag(CLEAR);
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-lane-')),
    );
  });
  afterEach(async () => {
    await Promise.all(lanes.splice(0).map((l) => l.quit()));
    await world.close();
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  });

  /** One start of Shellie on the computer: its files, tasks and clock stay in `kept`. */
  const kept = () => ({
    tasks: [] as Task[],
    repos: [
      { id: 'r1', name: 'shop-api', path: '/code', connectionId: P },
      { id: 'r2', name: 'shop-web', path: '/web', connectionId: P },
    ] as Repo[],
    now: Date.parse('2026-12-23T09:00:00Z'),
  });
  type Kept = ReturnType<typeof kept>;

  const shellie = async (
    k: Kept = kept(),
    o: {
      limit?: number;
      tellUseMs?: number;
      steps?: Partial<PipelineSteps>;
      /** What ending the leftovers of a crash waits for. */
      sweep?: Promise<void>;
    } = {},
  ) => {
    const now = () => k.now;
    const builds = new BuildStore(root, now);
    await builds.load();
    const flags = {
      block: null as BuildBlock | null,
      budget: null as BudgetStop | null,
      offline: false,
      connected: true,
      /** The setup command of shop-api, and whether it waits for a yes. */
      setup: 'npm ci',
      asks: false,
      setupFails: false,
      allowed: true,
      removal: 'removed' as 'removed' | 'stays' | 'later',
      /** What the tracker says of who can see a repository; private when it is not named. */
      isPublic: {} as Record<string, boolean | null>,
      opencode: null as AgentProbe | null,
      /** Where git would push a worktree now. */
      pushUrls: async (folder: string) => [
        folder === root
          ? 'https://example.com/shop-web'
          : 'https://example.com/shop-api',
      ],
      /** What the builder does; by default it reports at once. */
      build: async (_h: Heard, _s: AbortSignal): Promise<AgentEnd> => ({
        end: 'report',
        text: JSON.stringify(aDone()),
      }),
      review: aReview(),
      /** A person lets the bot open its pull requests of this kind by itself. */
      opens: false,
      answers: null as string | null,
      unchanged: true,
      /** What the task was at a take over, and what a person did in it since. */
      left: [LEFT] as TidyLeft[] | null,
      since: AS_IT_WAS,
      active: null as number | null,
      /** Runs once, while the items are read to put them right. */
      whileReading: null as (() => Promise<unknown>) | null,
      pulls: {
        asks: vi.fn(async (): ReturnType<PullsPart['asks']> => ({
          status: 'active',
          asks: [],
        })),
        answer: vi.fn(async (..._a: unknown[]) => undefined),
      },
    };
    const order: string[] = [];
    const events: Record<string, unknown>[] = [];
    const steered: Record<string, unknown>[] = [];
    const billable = vi.fn(async () => undefined);
    const logRemoved = vi.fn(async (_b: { id: string }) => undefined);
    const removeTask = vi.fn(async (t: Task) => {
      order.push('task removed');
      if (flags.removal === 'removed')
        k.tasks = k.tasks.filter((x) => x.id !== t.id);
      return flags.removal;
    });
    const tracker = () => {
      if (flags.offline) throw new Error('no network');
      const real = world.computer().tracker;
      return {
        ...real,
        repos: {
          isPublic: async (_place: string, repo: string) =>
            repo in flags.isPublic ? flags.isPublic[repo] : false,
        },
      };
    };
    const addHours = vi.fn(async () => undefined);
    const endMarked = vi.fn(async (_mark: string) => {
      await o.sweep;
      order.push('leftovers ended');
    });
    const item = async () =>
      ({
        tracker: tracker(),
        place: world.place,
        me: ME,
        github: world.github,
        hasTask: () => false,
        brain: true,
        workRepositories: async () => [
          { name: 'shop-api', here: true, place: world.place, path: '/code' },
        ],
        placesOf: async (repos: { name: string }[]) =>
          repos.map((x) => ({
            name: x.name,
            place: world.place,
            identity: `example.com/${x.name}`,
          })),
        pushUrls: (folder: string) => flags.pushUrls(folder),
      }) as unknown as Awaited<ReturnType<LaneDeps['item']>>;
    const taskOfBuild = (id: string) =>
      k.tasks.find((t) => t.botBuild === id) ?? null;
    const steps: PipelineSteps = {
      save: (b) => builds.save(b),
      kept: (id) => builds.get(id),
      now,
      findTask: async (b) => taskOfBuild(b.id)?.id ?? null,
      makeTask: async (b) => {
        const worktreePath = path.join(root, 'wt', b.id);
        fs.mkdirSync(worktreePath, { recursive: true });
        const task = testTask({
          id: `t-${b.id}`,
          worktreePath,
          status: 'ready',
        });
        task.botBuild = b.id;
        k.tasks.push(task);
        return { ok: true, taskId: task.id };
      },
      setupDone: async () =>
        flags.setupFails
          ? { ok: false, reason: 'npm ci failed' }
          : { ok: true },
      isStarted: async () => false,
      startItem: async () => ({ ok: true }),
      baseline: async () => ({ baseline: [], before: [] }),
      ideas: async () => [],
      understand: async () => ({
        end: 'report',
        text: JSON.stringify(FOUND),
      }),
      direct: async () => {
        order.push('directed');
        return { end: 'report', text: JSON.stringify(STEERED) };
      },
      since: async () => flags.since,
      build: (_b, _a, heard, signal) => {
        order.push('built');
        return flags.build(heard, signal);
      },
      check: async () => [aCheck({ what: 'clean' }), aCheck()],
      unchanged: async () => flags.unchanged,
      reviewWorld: async () => ({
        changedFiles: { 'shop-api': ['src/basket.ts'] },
        trackedFiles: { 'shop-api': new Set(['src/basket.ts']) },
        worktrees: { 'shop-api': '/wt' },
      }),
      review: async () => ({
        end: 'report',
        text: JSON.stringify(flags.review),
      }),
      tidy: {
        wanted: async () => false,
        run: () => Promise.reject(new Error('Off.')),
        left: async () => flags.left,
        files: async () => 0,
        aside: async () => [],
        back: async () => false,
      },
      ...o.steps,
    };
    const changed = vi.fn();
    const timers: { ms: number; fn: () => Promise<void> }[] = [];
    const room = (b: Pick<Build, 'project' | 'bot'>) =>
      dayRoom(
        { kind: 'tokens', perDay: o.limit ?? 1000 },
        builds.usedToday(b.bot, b.project),
      );
    const openAll = vi.fn();
    const lane = createLane({
      builds,
      steps,
      outbound: () => async (text: string) => text,
      services: {
        ops: {
          taskById: (id: string) => k.tasks.find((t) => t.id === id),
          withClaim: (
            _id: string,
            _s: unknown,
            _w: string,
            fn: () => unknown,
          ) => fn(),
        },
        setup: { taskOfBuild },
        pulls: { openAll },
        summaryOf: async () => ({ commitCount: 1 }),
        addHours,
        commandsFor: async () => ({
          config: { setup: [{ run: flags.setup }] },
          gate: { state: flags.asks ? 'never' : 'file' },
        }),
      } as unknown as LaneDeps['services'],
      tasks: () => k.tasks,
      opencode: () => flags.opencode,
      repos: () => k.repos,
      projects: () => [P],
      removeTask,
      live: {
        phase: () => undefined,
        came: () => undefined,
        removed: logRemoved,
      } as unknown as LaneDeps['live'],
      setupAgain: async () => undefined,
      item,
      putRight: async (project, silent) => {
        order.push('put right');
        const real = tracker();
        const first = async () => {
          const does = flags.whileReading;
          flags.whileReading = null;
          await does?.();
        };
        return putRight(
          {
            ...((await item()) as unknown as ItemDeps),
            tracker: {
              ...real,
              items: {
                ...real.items,
                forBot: async (...a) => {
                  const read = await real.items.forBot(...a);
                  await first();
                  return read;
                },
                addComment: (...a) => real.items.addComment(...a),
                comments: (...a) => real.items.comments(...a),
              },
              marks: {
                ...real.marks,
                taggedItems: async (...a) => {
                  const read = await real.marks.taggedItems(...a);
                  await first();
                  return read;
                },
                updateItemTags: (...a) => real.marks.updateItemTags(...a),
              },
            },
            store: { runs: () => [] },
            now,
            builder: lane.builder,
          } as Parameters<typeof putRight>[0],
          project,
          silent,
        );
      },
      connected: () => flags.connected,
      blocked: async () => flags.block,
      budgetStops: () => flags.budget,
      modelOf: () => 'claude-code:haiku',
      opensItself: async () => flags.opens,
      answersSince: () => flags.answers,
      askedPulls: () => ({ place: P, pulls: flags.pulls }),
      activeAt: () => flags.active,
      mayBuild: () => flags.allowed,
      room,
      usage: { setBillable: billable },
      root: path.join(root, 'builds'),
      endMarked,
      event: (n, props) => (n === 'bot.steered' ? steered : events).push(props),
      changed,
      tellUseMs: o.tellUseMs,
      now,
      every: (ms, fn) => {
        const t = { ms, fn };
        timers.push(t);
        return () => {
          if (timers.includes(t)) timers.splice(timers.indexOf(t), 1);
        };
      },
    });
    lanes.push(lane);
    /** Hands a build over as the check does. */
    const give = async (over: Partial<Build> = {}) => {
      const build = aBuild({
        id: 'b1',
        project: P,
        runId: 'r1',
        item: { ...world.target, type: 'Bug', title: 'Item 7', url: null },
        taskId: null,
        step: 'task',
        setUp: false,
        started: false,
        marks: ['implementer-clear'],
        ...over,
      });
      return handOver(
        { tracker: tracker(), builder: lane.builder },
        world.place,
        build,
        () => true,
      );
    };
    const state = (id = 'b1') => builds.get(id)?.state;
    /** The next minute that lies `ms` ahead. */
    const later = async (ms = MIN) => {
      k.now += ms;
      await lane.tick();
    };
    const watch = () =>
      Promise.all(timers.filter((t) => t.ms < MIN).map((t) => t.fn()));
    return {
      lane,
      builds,
      flags,
      order,
      events,
      steered,
      logRemoved,
      billable,
      addHours,
      endMarked,
      changed,
      removeTask,
      openAll,
      give,
      state,
      later,
      watch,
      timers,
      k,
    };
  };
  type Shellie = Awaited<ReturnType<typeof shellie>>;

  /** A builder that works until it is stopped; `calls` counts how often it began. */
  const endless = (s: Shellie) => {
    const seen = { calls: 0, ended: 0 };
    s.flags.build = async (heard, signal) => {
      seen.calls += 1;
      await heard.session(`s${seen.calls}`);
      await heard.used({ tokens: 40, eur: 0 });
      if (!signal.aborted)
        await new Promise((r) =>
          signal.addEventListener('abort', r, { once: true }),
        );
      seen.ended += 1;
      throw new Error('stopped');
    };
    return seen;
  };
  const anExtra = () =>
    testTask({
      extraWorkspaces: [
        {
          id: 'w2',
          repoId: 'r2',
          branch: 'feature/1-x',
          worktreePath: root,
          baseRef: 'origin/main',
          source: 'use',
        } as never,
      ],
    }).extraWorkspaces[0];
  const isMine = () => isOurs(world.tags(), markOf('r1'));

  it('takes a build from the hand-over to ready, and counts its steps without names', async () => {
    const s = await shellie();
    expect(await s.give()).toHaveProperty('build');
    await until(() => s.state() === 'ready' && !s.lane.busy());
    expect(isMine()).toBe(true);
    expect(s.lane.current()).toBeNull();
    expect(s.events.map((e) => [e.step, e.outcome])).toEqual([
      ['task', 'ok'],
      ['understand', 'understood'],
      ['build', 'done'],
      ['check', 'ok'],
      ['review', 'ok'],
    ]);
    expect(JSON.stringify(s.events)).not.toMatch(/Item 7|shop-api|c1/);
    const said = s.builds.get('b1')!.rounds.at(-1)!.report;
    expect(s.lane.reportOf('t-b1')).toContain(
      said?.result === 'done' ? said.summary : 'never',
    );
    expect(s.lane.reportOf('t-other')).toBeNull();
  });

  it('says to keep the task, not to take it over, while it is made', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    const b = s.builds.get('b1')!;
    await s.builds.save({ ...b, step: 'task' });
    expect(s.lane.whyNotFinish('t-b1')).toBe(
      'The Implementer is working here. Keep the task first, or wait until it is done.',
    );
    await s.builds.save({ ...b, step: 'build' });
    expect(s.lane.whyNotFinish('t-b1')).toBe(
      'The Implementer is working here. Take the task over first, or wait until it is done.',
    );
    await s.lane.quit();
  });

  it('builds one at a time', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    const ask = {
      project: P,
      bot,
      model: 'claude-code:haiku',
      practising: false,
    };
    expect(s.lane.builder.free(ask)).toBe(false);
    expect(s.lane.builder.free({ ...ask, model: undefined })).toBe(false);
    expect(s.lane.builder.free({ ...ask, project: 'c2' })).toBe(false);
    expect(s.lane.whyNotFinish('t-b1')).toBe(
      finishWaitsWords('Implementer', true),
    );
    await s.lane.quit();
  });

  it.each(['month', 'today'] as const)(
    'takes no item while the %s’s budget is used up, but for a person',
    async (stop) => {
      const s = await shellie();
      const ask = {
        project: P,
        bot: bot,
        model: 'claude-code:haiku',
        practising: false,
      };
      expect(s.lane.builder.free(ask)).toBe(true);
      s.flags.budget = stop;
      expect(s.lane.builder.whyNot!(ask)).toMatchObject({
        why: 'other',
        says: expect.stringContaining('monthly budget is used'),
      });
      expect(s.lane.builder.free({ ...ask, wish: 'w1' })).toBe(true);
      await s.lane.quit();
    },
  );

  it('a pause ends the agent, and the build goes on in its session after it', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.block = { wait: 'paused', stops: true };
    await s.watch();
    await until(() => !s.lane.busy());
    expect(agent.ended).toBe(1);
    expect(s.builds.get('b1')).toMatchObject({
      state: 'waiting',
      waitsFor: 'paused',
    });
    await s.later();
    expect(agent.calls).toBe(1);
    expect(s.lane.state().wait).toBe('paused');
    s.flags.block = null;
    await s.later();
    await until(() => agent.calls === 2);
    await s.lane.quit();
  });

  it('a person who starts working does not stop a step, only keeps the next from beginning', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.block = { wait: 'agents-busy', stops: false };
    await s.watch();
    expect(s.lane.busy()).toBe(true);
    await s.lane.stop();
    await s.later();
    expect(agent.calls).toBe(1);
    expect(s.lane.state().wait).toBe('agents-busy');
  });

  it('sleep ends the agent; it goes on when the computer wakes', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.lane.sleep();
    await until(() => !s.lane.busy());
    await s.lane.tick();
    expect(agent.calls).toBe(1);
    s.lane.wake();
    await until(() => agent.calls === 2);
    await s.lane.quit();
  });

  it('a quit ends the agent, and the next start puts right first and then goes on', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.lane.quit();
    expect(agent.ended).toBe(1);
    expect(one.timers).toEqual([]);
    expect(one.builds.get('b1')).toMatchObject({
      state: 'waiting',
      waitsFor: 'restart',
    });

    const two = await shellie(k);
    await two.lane.tick();
    expect(two.order[0]).toBe('put right');
    await until(() => two.state() === 'ready');
    expect(k.tasks).toHaveLength(1);
  });

  it('does not tell the windows of every token, and has nothing left to tell after a quit', async () => {
    // Longer than the twenty saves take on a slow disk.
    const s = await shellie(kept(), { tellUseMs: 2_000 });
    let heard!: Heard;
    const agent = endless(s);
    const build = s.flags.build;
    s.flags.build = (h, signal) => {
      heard = h;
      return build(h, signal);
    };
    await s.give();
    await until(() => s.builds.get('b1')?.rounds[0]?.tokens === 40);
    const before = s.changed.mock.calls.length;
    for (let n = 1; n <= 20; n += 1)
      await heard.used({ tokens: 40 + n, eur: 0 });
    expect(s.builds.get('b1')?.rounds[0].tokens).toBe(60);
    expect(s.changed.mock.calls.length - before).toBeLessThanOrEqual(1);
    await s.lane.quit();
    expect(agent.ended).toBe(1);
    const after = s.changed.mock.calls.length;
    await new Promise((r) => setTimeout(r, 2_100));
    expect(s.changed.mock.calls.length).toBe(after);
  });

  it('builds nothing at a start before the tracker answers', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.lane.quit();
    const two = await shellie(k);
    two.flags.offline = true;
    await two.lane.tick();
    expect(two.lane.busy()).toBe(false);
    expect(two.lane.state().wait).toBe('tracker');
    two.flags.offline = false;
    await two.later();
    await until(() => two.state() === 'ready');
  });

  it('an item that somebody let go of while Shellie was closed ends the build and its task', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.lane.quit();
    world.retag(['triaged']);
    const two = await shellie(k);
    await two.lane.tick();
    expect(two.state()).toBe('let-go');
    expect(k.tasks).toEqual([]);
  });

  it('a build waits when the limit of builds is reached, until the next day', async () => {
    const s = await shellie(kept(), { limit: 40 });
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    await s.lane.stop();
    await s.later();
    expect(agent.calls).toBe(1);
    expect(s.lane.state().wait).toBe('build-limit');
    await s.later(24 * 60 * MIN);
    await until(() => agent.calls === 2);
    await s.lane.quit();
  });

  it('a failure of this computer is tried again after a while, and in the end waits for a person', async () => {
    const s = await shellie();
    let calls = 0;
    s.flags.build = async () => {
      calls += 1;
      return { end: 'failed', reason: 'Claude Code stopped' };
    };
    await s.give();
    await until(() => calls === 1 && !s.lane.busy());
    await s.later();
    expect(calls).toBe(1);
    await s.later(10 * MIN);
    await until(() => calls === 2 && !s.lane.busy());
    await s.later(20 * MIN);
    await until(() => calls === 3 && !s.lane.busy());
    expect(s.builds.get('b1')).toMatchObject({
      state: 'waiting',
      waitsFor: 'person',
    });
    await s.later(600 * MIN);
    expect(calls).toBe(3);
    expect(await s.lane.goOn('b1')).toEqual({ ok: true });
    await until(() => calls === 4);
  });

  it('a task whose folder a person deleted makes the build wait for a person', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    await s.lane.stop();
    fs.rmSync(path.join(root, 'wt'), { recursive: true });
    await s.later();
    await until(() => !s.lane.busy());
    expect(s.builds.get('b1')).toMatchObject({
      waitsFor: 'person',
      reason: expect.stringContaining('folder is gone'),
    });
    expect(agent.calls).toBe(1);
  });

  it('a setup that fails gives the item back, removes the task and rests in that repository', async () => {
    const s = await shellie();
    s.flags.setupFails = true;
    await s.give();
    await until(() => s.state() === 'failed' && !s.lane.busy());
    expect(isMine()).toBe(false);
    expect(s.k.tasks).toEqual([]);
    expect(s.lane.state().resting).toMatchObject([
      { repository: 'shop-api', reason: 'npm ci failed' },
    ]);
    const tags = world.tags();
    expect(await s.give({ id: 'b2', runId: 'r2' })).toEqual({
      waits: expect.stringContaining('npm ci failed'),
    });
    expect(world.tags()).toEqual(tags);
    s.k.now += 61 * MIN;
    s.flags.setupFails = false;
    expect(await s.give({ id: 'b2', runId: 'r2' })).toHaveProperty('build');
    await until(() => s.state('b2') === 'ready');
  });

  /** Two builds in a row whose task could not be set up. */
  const failedTwice = async (k = kept()) => {
    const s = await shellie(k);
    s.flags.setupFails = true;
    await s.give();
    await until(() => s.state() === 'failed' && !s.lane.busy());
    s.k.now += 61 * MIN;
    await s.give({ id: 'b2', runId: 'r2' });
    await until(() => s.state('b2') === 'failed' && !s.lane.busy());
    return s;
  };
  const third = { id: 'b3', runId: 'r3' };
  const DAY = 24 * 60 * MIN;

  it('after a second setup in a row that fails nothing starts there, also after a restart and days', async () => {
    const one = await failedTwice();
    expect(one.lane.state().resting).toMatchObject([
      { build: 'b2', until: null, reason: 'npm ci failed' },
    ]);
    one.k.now += 3 * DAY;
    await one.lane.quit();
    const two = await shellie(one.k);
    await two.lane.tick();
    expect(two.lane.state().resting).toMatchObject([{ until: null }]);
    expect(await two.lane.builder.rests?.(P, 'shop-api')).toBe(true);
    expect(await two.lane.builder.rests?.(P, 'shop-web')).toBe(false);
    expect(await two.give(third)).toEqual({
      waits: expect.stringContaining('npm ci failed'),
    });
  });

  it('Try again ends that rest', async () => {
    const s = await failedTwice();
    s.flags.setupFails = false;
    expect(await s.lane.tryAgain('b2')).toEqual({ ok: true });
    await until(() => s.state('b2') === 'ready' && !s.lane.busy());
    expect(s.lane.state().resting).toEqual([]);
    expect(await s.lane.builder.rests?.(P, 'shop-api')).toBe(false);
  });

  it('other setup commands end that rest', async () => {
    const s = await failedTwice();
    s.flags.setup = 'npm install';
    s.flags.setupFails = false;
    expect(await s.give(third)).toHaveProperty('build');
    await until(() => s.state('b3') === 'ready');
  });

  it('setup commands changed twice that still fail bring the rest back', async () => {
    const s = await failedTwice();
    s.flags.setup = 'npm install';
    await s.lane.tick();
    expect(s.lane.state().resting).toEqual([]);
    s.flags.setup = 'npm install --force';
    expect(await s.lane.tryAgain('b2')).toEqual({ ok: true });
    await until(() => s.state('b2') === 'failed' && !s.lane.busy());
    s.k.now += 5 * MIN;
    await s.lane.tick();
    expect(s.lane.state().resting).toMatchObject([{ build: 'b2' }]);
    expect(await s.give(third)).toEqual({
      waits: expect.stringContaining('npm ci failed'),
    });
    s.k.now += 61 * MIN;
    await s.give(third);
    await until(() => s.state('b3') === 'failed' && !s.lane.busy());
    expect(s.lane.state().resting).toMatchObject([
      { build: 'b3', until: null },
    ]);
  });

  it('asks whether the setup commands of a folder wait for a yes', async () => {
    const s = await shellie();
    expect(await s.lane.builder.setupWaits?.('/elsewhere')).toBe(false);
    expect(await s.lane.builder.setupWaits?.('/code')).toBe(false);
    s.flags.asks = true;
    expect(await s.lane.builder.setupWaits?.('/code')).toBe(true);
  });

  it('a real build stops when its bot is back to practising, and goes on when it is live again', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.block = { wait: 'practising', stops: true };
    await s.lane.recheck();
    expect(agent.ended).toBe(1);
    expect(s.lane.state()).toMatchObject({ going: false, wait: 'practising' });
    s.flags.block = null;
    void s.lane.recheck();
    await until(() => agent.calls === 2);
  });

  it('a build that is stuck writes nothing while its bot practises; Let go cleans the item', async () => {
    const s = await shellie();
    s.flags.build = async () => {
      s.flags.block = { wait: 'practising', stops: true };
      return {
        end: 'report',
        text: JSON.stringify({
          result: 'stuck',
          reason: 'Two totals.',
          tried: '',
          question: 'Which?',
        }),
      };
    };
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    expect(isMine()).toBe(true);
    expect(world.tags()).not.toContain('implementer-check-failed');
    // Nor after a restart.
    await s.lane.quit();
    const two = await shellie(s.k);
    two.flags.block = { wait: 'practising', stops: true };
    await two.later();
    await two.later(6 * MIN);
    expect(isMine()).toBe(true);
    expect(await two.lane.whyNotDisconnect(P)).toContain('#7 Item 7');
    expect(await two.lane.letGo('b1')).toMatchObject({ ok: true });
    expect(isMine()).toBe(false);
    expect(await two.lane.whyNotDisconnect(P)).toBeNull();
  });

  it('a build that is stuck says so once its bot is live again', async () => {
    const s = await shellie();
    s.flags.build = async () => {
      s.flags.block = { wait: 'practising', stops: true };
      return {
        end: 'report',
        text: JSON.stringify({
          result: 'stuck',
          reason: 'Two totals.',
          tried: '',
          question: 'Which?',
        }),
      };
    };
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    s.flags.block = null;
    await s.later(6 * MIN);
    await until(() => !isMine());
  });

  it('writes no start on the item for a bot that was put back to practising a moment ago', async () => {
    const startItem = vi.fn(async () => ({ ok: true as const }));
    const s = await shellie(kept(), {
      steps: {
        startItem,
        setupDone: async () => {
          s.flags.block = { wait: 'practising', stops: true };
          return { ok: true };
        },
      },
    });
    await s.give();
    await until(() => s.state() === 'waiting' && !s.lane.busy());
    expect(startItem).not.toHaveBeenCalled();
    s.flags.block = null;
    await s.later();
    await until(() => s.state() === 'ready');
    expect(startItem).toHaveBeenCalledTimes(1);
  });

  it('keeps the connection of a project it builds in', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    expect(await s.lane.whyNotDisconnect(P)).toMatch(
      /#7 Item 7.*Take the task over and keep it, or let go of the item, first\./,
    );
    expect(await s.lane.whyNotDisconnect('c2')).toBeNull();
  });

  it('names the button there is while the task is made: Keep the task', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    await s.builds.save({ ...s.builds.get('b1')!, step: 'task' });
    expect(await s.lane.whyNotDisconnect(P)).toMatch(
      /#7 Item 7.*project\. Keep the task, or let go of the item, first\.$/,
    );
    await s.lane.quit();
  });

  it('keeps the connection of a build that waits for its pull request, until it is let go of', async () => {
    const s = await shellie();
    await s.give();
    await until(() => s.state() === 'ready' && !s.lane.busy());
    expect(await s.lane.whyNotDisconnect(P)).toMatch(
      /#7 Item 7.*Open its pull request/,
    );
    await s.lane.letGo('b1');
    expect(await s.lane.whyNotDisconnect(P)).toBeNull();
  });

  it.each(['keep', 'letGo'] as const)(
    '%s works for a project whose connection is gone, and says what was not done',
    async (act) => {
      const s = await shellie();
      const agent = endless(s);
      await s.give();
      await until(() => agent.calls === 1);
      await s.lane.stopBuild('b1');
      s.flags.connected = false;
      s.flags.offline = true;
      await s.lane.tick();
      const writes = world.writes();
      const r = await s.lane[act]('b1');
      expect(r).toMatchObject({
        ok: true,
        note: expect.stringContaining('nothing was changed on the work item'),
      });
      expect(world.writes()).toBe(writes);
      expect(s.lane.state().owed).toEqual([]);
      expect(s.lane.current()).toBeNull();
      expect(s.k.tasks).toHaveLength(act === 'keep' ? 1 : 0);
    },
  );

  it('tells at once of a build that a bot that is off left, and after an hour of a paused one', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.block = { wait: 'paused', stops: true };
    await s.lane.recheck();
    expect(s.lane.state()).toMatchObject({
      wait: 'paused',
      standsStill: false,
    });
    await s.later(30 * MIN);
    expect(s.lane.state().standsStill).toBe(false);
    await s.lane.quit();
    // The hour is the build's, not that of this start.
    const two = await shellie(s.k);
    two.flags.block = { wait: 'paused', stops: true };
    await two.later(31 * MIN);
    expect(two.lane.state().standsStill).toBe(true);
    endless(two);
    two.flags.block = null;
    await two.later();
    await until(() => two.lane.busy());
    expect(two.builds.get('b1')?.pausedAt).toBeUndefined();
    two.flags.block = { wait: 'off', stops: true };
    await two.lane.recheck();
    expect(two.lane.state()).toMatchObject({ wait: 'off', standsStill: true });
  });

  it('a timer long after the computer went to sleep counts as awake', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.lane.sleep();
    await until(() => !s.lane.busy());
    const tick = () => s.timers.find((t) => t.ms >= MIN)!.fn();
    s.k.now += MIN;
    await tick();
    expect(agent.calls).toBe(1);
    s.k.now += 30 * MIN;
    void tick();
    await until(() => agent.calls === 2);
  });

  it('a test run that a crash left is ended at the next start, like the agent', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.builds.save({ ...one.builds.get('b1')!, testMark: 'tests-1' });
    const two = await shellie(k);
    await two.lane.tick();
    expect(two.endMarked).toHaveBeenCalledWith('tests-1', 'tests');
  });

  it('a build that is stuck says so on the item, also when the tracker only answers later', async () => {
    const s = await shellie();
    s.flags.build = async () => {
      s.flags.offline = true;
      return {
        end: 'report',
        text: JSON.stringify({
          result: 'stuck',
          reason: 'No API.',
          question: 'Which one?',
        }),
      };
    };
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    expect(s.lane.state().owed).toMatchObject([{ id: 'b1' }]);
    s.flags.offline = false;
    await s.later(6 * MIN);
    expect(s.lane.state().owed).toEqual([]);
    expect(world.comments()).toHaveLength(1);
    expect(isMine()).toBe(false);
  });

  it('Try again after that goes on in the same task with the answers', async () => {
    const s = await shellie();
    s.flags.build = async () => ({
      end: 'report',
      text: JSON.stringify({
        result: 'stuck',
        reason: 'No API.',
        question: 'Which one?',
      }),
    });
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    world.say('The new one.', new Date(Date.now() + 5000));
    s.flags.build = async () => ({
      end: 'report',
      text: JSON.stringify(aDone()),
    });
    expect(await s.lane.tryAgain('b1')).toEqual({ ok: true });
    expect(s.builds.get('b1')?.replies).toEqual([
      expect.stringContaining('The new one.'),
    ]);
    await until(() => s.state() === 'ready');
    expect(isMine()).toBe(true);
    expect(s.k.tasks).toHaveLength(1);
  });

  it('Keep it stops the agent, leaves the task and gives the session to go on in', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    expect(await s.lane.keep('b1')).toEqual({
      ok: true,
      taskId: 't-b1',
      session: 's1',
    });
    expect(agent.ended).toBe(1);
    expect(s.state()).toBe('taken-over');
    expect(isMine()).toBe(false);
    expect(s.k.tasks).toHaveLength(1);
    expect(s.lane.whyNotFinish('t-b1')).toBeNull();
    expect(await s.lane.keep('b1')).toMatchObject({ ok: false });
  });

  it.each(['let-go', 'taken-over'] as const)(
    'the build is looked back at once while its task is there, when it is %s',
    async (state) => {
      const s = await shellie();
      const learn = vi.fn(async (_w: WorkToLearn) => {});
      s.builds.onSaved = createBuildLookBack({
        tasks: () => s.k.tasks,
        brainOf: () => ({ id: 'brain1', templatesVersion: 24 }) as Brain,
        learn,
      });
      const agent = endless(s);
      await s.give();
      await until(() => agent.calls === 1);
      s.k.tasks[0].ways = [{ page: 'wiki/way-ask.md', steps: 1 }];
      s.k.tasks[0].botSessions = ['s1'];
      expect(learn).not.toHaveBeenCalled();
      await (state === 'let-go' ? s.lane.letGo('b1') : s.lane.keep('b1'));
      expect(s.state()).toBe(state);
      expect(s.k.tasks).toHaveLength(state === 'let-go' ? 0 : 1);
      await s.later();
      expect(learn.mock.calls).toEqual([
        [
          expect.objectContaining({
            by: 'bot',
            sessions: [{ agent: 'claude', id: 's1' }],
          }),
        ],
      ]);
    },
  );

  it('Stop ends the agent and the build waits for the person, also after a restart; Go on goes on in its session', async () => {
    const k = kept();
    const s = await shellie(k);
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    expect(await s.lane.stopBuild('b1')).toEqual({ ok: true });
    expect(agent.ended).toBe(1);
    const stopped = {
      state: 'waiting',
      waitsFor: 'person',
      reason: 'You stopped it.',
    };
    expect(s.builds.get('b1')).toMatchObject(stopped);
    expect(isMine()).toBe(true);
    await s.later(60 * MIN);
    expect(agent.calls).toBe(1);
    await s.lane.quit();

    const next = await shellie(k);
    const more = endless(next);
    await next.later();
    expect(next.builds.get('b1')).toMatchObject(stopped);
    expect(more.calls).toBe(0);
    expect(await next.lane.goOn('b1')).toEqual({ ok: true });
    await until(() => more.calls === 1);
    await next.lane.quit();
  });

  it('Let go makes the item new before the task goes; one with work in it stays', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    let mineAtRemoval: boolean | null = null;
    s.removeTask.mockImplementationOnce(async () => {
      mineAtRemoval = isMine();
      return 'stays';
    });
    expect(await s.lane.letGo('b1')).toEqual({
      ok: true,
      taskStays: true,
      removedLater: false,
    });
    expect(mineAtRemoval).toBe(false);
    expect(s.state()).toBe('let-go');
  });

  it('Discard stops the build first, and marks the item once the task is gone', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    const tell = await s.lane.discarding('t-b1');
    expect(agent.ended).toBe(1);
    await s.lane.tick();
    expect(agent.calls).toBe(1);
    s.k.tasks = [];
    tell(true);
    await until(() => s.state() === 'let-go');
    // The end is kept before the item hears of it.
    await until(() => world.tags().includes('implementer-check-failed'));
    expect(isMine()).toBe(false);
    expect(world.comments()).toEqual([]);
    // What it did holds pieces of the task's code.
    await until(() => s.logRemoved.mock.calls.length === 1);
    expect(s.logRemoved.mock.calls[0][0]).toMatchObject({ id: 'b1' });
  });

  it('a Discard that did not go through lets the build go on', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    (await s.lane.discarding('t-b1'))(false);
    await until(() => agent.calls === 2);
    await s.lane.quit();
  });

  it('a ready build is done with when a person finished its task', async () => {
    const s = await shellie();
    await s.give();
    await until(() => s.state() === 'ready' && !s.lane.busy());
    s.k.tasks[0].status = 'done';
    await s.later();
    expect(s.state()).toBe('taken-over');
    expect(s.builds.get('b1')?.usedReady).toBe(true);
    expect(isMine()).toBe(false);
  });

  it('only a ready build counts as used when it is over', async () => {
    const s = await shellie();
    s.flags.build = async () => ({
      end: 'report',
      text: JSON.stringify({ result: 'stuck', reason: 'No API.' }),
    });
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    s.k.tasks[0].status = 'done';
    await s.later();
    expect(s.state()).toBe('taken-over');
    expect(s.builds.get('b1')).not.toHaveProperty('usedReady');
  });

  it('a ready build a person keeps does not count as used', async () => {
    const s = await shellie();
    await s.give();
    await until(() => s.state() === 'ready' && !s.lane.busy());
    expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
    expect(s.state()).toBe('taken-over');
    expect(s.builds.get('b1')).not.toHaveProperty('usedReady');
  });

  it('says that it uses a repository, by its task or before that by its project', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    expect(s.lane.usesRepo({ id: 'other', connectionId: 'c2' })).toBe(false);
    await until(() => agent.calls === 1);
    const repoId = s.k.tasks[0].repoId ?? '';
    expect(s.lane.usesRepo({ id: repoId, connectionId: P })).toBe(true);
    expect(s.lane.usesRepo({ id: 'other', connectionId: P })).toBe(false);
    await s.lane.quit();
  });

  it('practises once a day, and touches nothing on the item', async () => {
    const s = await shellie();
    const before = world.tags();
    await s.give({ practising: true });
    await until(() => s.state() === 'ready' && !s.lane.busy());
    expect(world.tags()).toEqual(before);
    const ask = { project: P, bot, model: 'claude-code:haiku' };
    expect(s.lane.builder.free({ ...ask, practising: true })).toBe(false);
    expect(s.lane.builder.free({ ...ask, practising: false })).toBe(true);
    s.k.now += 24 * 60 * MIN;
    expect(s.lane.builder.free({ ...ask, practising: true })).toBe(true);
  });

  it('takes nothing without the OK for building, or for an agent that cannot build', async () => {
    const s = await shellie();
    const ask = {
      project: P,
      bot,
      model: 'claude-code:haiku',
      practising: false,
    };
    expect(s.lane.builder.free(ask)).toBe(true);
    expect(s.lane.builder.free({ ...ask, model: 'opencode/some-model' })).toBe(
      false,
    );
    s.flags.allowed = false;
    for (const practising of [true, false])
      expect(s.lane.builder.free({ ...ask, practising })).toBe(false);
  });

  it('takes an item for an OpenCode that can build, and not for one that cannot', async () => {
    const s = await shellie();
    const ask = { project: P, bot, model: 'opencode/x', practising: false };
    const at = (version: string) => {
      s.flags.opencode = { found: true, version, path: '/bin/opencode' };
      return s.lane.builder.free(ask);
    };
    expect(at('1.19.3')).toBe(true);
    expect(s.lane.whyNoOpencode()).toBeNull();
    expect(at('1.17.19')).toBe(false);
    expect(s.lane.whyNoOpencode()).toContain('1.17.20 or later');
  });

  it('a build that cannot be read keeps the lane closed for its project', async () => {
    fs.mkdirSync(path.join(root, 'bots'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'bots', 'builds.json'),
      JSON.stringify({
        version: 1,
        builds: [{ id: 'x', state: 'dancing', project: P }],
        used: null,
        practised: null,
      }),
    );
    const s = await shellie();
    const ask = { bot, model: 'claude-code:haiku', practising: false };
    expect(s.lane.builder.free({ ...ask, project: P })).toBe(false);
    expect(s.lane.builder.free({ ...ask, project: 'c2' })).toBe(true);
    expect(s.lane.state().unreadable).toHaveLength(1);
  });

  /** A build of which the builder says it is stuck. */
  const isStuck = async (s: Shellie) => {
    s.flags.build = async () => ({
      end: 'report',
      text: JSON.stringify({
        result: 'stuck',
        reason: 'No API.',
        question: 'Which one?',
      }),
    });
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
  };

  it('Try again without the tracker leaves what the end still has to do on the item', async () => {
    const s = await shellie();
    s.flags.build = async () => {
      s.flags.offline = true;
      return {
        end: 'report',
        text: JSON.stringify({ result: 'stuck', reason: 'No API.' }),
      };
    };
    await s.give();
    await until(() => s.state() === 'stuck' && !s.lane.busy());
    expect(await s.lane.tryAgain('b1')).toMatchObject({ ok: false });
    expect(s.lane.state().owed).toMatchObject([{ id: 'b1' }]);
    s.flags.offline = false;
    await s.later(6 * MIN);
    expect(s.lane.state().owed).toEqual([]);
    expect(isMine()).toBe(false);
  });

  it('Try again that fails half way gives the item back later when it cannot now', async () => {
    const s = await shellie();
    await isStuck(s);
    vi.spyOn(s.builds, 'reopen').mockImplementationOnce(async () => {
      s.flags.offline = true;
      throw new Error('The disk is full.');
    });
    expect(await s.lane.tryAgain('b1')).toEqual({
      ok: false,
      reason: 'The disk is full.',
    });
    expect(isMine()).toBe(true);
    expect(s.lane.state().owed).toMatchObject([{ id: 'b1' }]);
    s.flags.offline = false;
    await s.later(6 * MIN);
    expect(isMine()).toBe(false);
    expect(s.lane.state().owed).toEqual([]);
  });

  it('Let go during the setup removes the task once the setup has ended, also after a restart', async () => {
    const k = kept();
    const s = await shellie(k);
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.removal = 'later';
    expect(await s.lane.letGo('b1')).toEqual({
      ok: true,
      taskStays: false,
      removedLater: true,
    });
    await s.later();
    expect(k.tasks).toHaveLength(1);
    await s.lane.quit();
    // The item is let go of already: what happens to it since is not this build's.
    world.retag(['triaged', 'implementer-check-failed']);
    const two = await shellie(k);
    two.flags.removal = 'later';
    await two.later();
    expect(k.tasks).toHaveLength(1);
    two.flags.removal = 'removed';
    await two.later();
    expect(k.tasks).toEqual([]);
    expect(world.tags()).toContain('implementer-check-failed');
    two.removeTask.mockClear();
    await two.later();
    expect(two.removeTask).not.toHaveBeenCalled();
  });

  it('a task that stays is never looked at again', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    s.flags.removal = 'later';
    await s.lane.letGo('b1');
    s.flags.removal = 'stays';
    await s.later();
    s.flags.removal = 'removed';
    await s.later();
    expect(s.k.tasks).toHaveLength(1);
  });

  it('a quit after a discarded task went still marks the item as one that failed', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.lane.discarding('t-b1');
    k.tasks = [];
    // Nothing is told any more: Shellie is gone.
    const two = await shellie(k);
    await two.later();
    await until(() => two.state() === 'let-go');
    expect(world.tags()).toContain('implementer-check-failed');
    expect(isMine()).toBe(false);
  });

  it('a quit after the discard was kept, and before the item was marked, marks it at the next start', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    const tell = await one.lane.discarding('t-b1');
    k.tasks = [];
    one.flags.offline = true;
    tell(true);
    await until(() => one.state() === 'let-go');
    const two = await shellie(k);
    await two.lane.putRight(P);
    expect(world.tags()).toContain('implementer-check-failed');
    expect(isMine()).toBe(false);
  });

  it('a quit in a discard that did not get to the task lets the build go on', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    await one.give();
    await until(() => agent.calls === 1);
    await one.lane.discarding('t-b1');
    const two = await shellie(k);
    await two.lane.tick();
    await until(() => two.state() === 'ready');
    k.tasks = [];
    await two.later();
    expect(two.state()).toBe('let-go');
  });

  it('after a crash the agent that still runs is ended before the build goes on', async () => {
    const k = kept();
    const one = await shellie(k);
    const agent = endless(one);
    const build = one.flags.build;
    one.flags.build = async (heard, signal) => {
      await heard.mark('mark-1');
      return build(heard, signal);
    };
    await one.give();
    await until(() => agent.calls === 1);
    // No quit: this Shellie is just gone.
    let done: () => void = () => undefined;
    const two = await shellie(k, { sweep: new Promise((r) => (done = r)) });
    void two.lane.tick();
    await until(() => two.endMarked.mock.calls.length === 1);
    expect(two.endMarked).toHaveBeenCalledWith('mark-1', 'agent');
    await new Promise((r) => setTimeout(r, 50));
    expect(two.order).not.toContain('built');
    done();
    await until(() => two.state() === 'ready');
    expect(two.order.indexOf('leftovers ended')).toBeLessThan(
      two.order.indexOf('built'),
    );
    expect(two.endMarked).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'names its task',
      { taskId: 't9' },
      [/in this task.*Update Shellie/, null],
      [true, false, false],
    ],
    [
      'names only its project',
      {},
      [/in this project.*Update Shellie/, /in this project/],
      [true, true, false],
    ],
  ])(
    'a build that cannot be read and %s keeps its task and repositories',
    async (_what, names, finish, uses) => {
      fs.mkdirSync(path.join(root, 'bots'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'bots', 'builds.json'),
        JSON.stringify({
          version: 1,
          builds: [{ id: 'x', state: 'dancing', project: P, ...names }],
          used: null,
          practised: null,
        }),
      );
      const k = kept();
      k.tasks = [
        testTask({ id: 't9', repoId: 'r1' }),
        testTask({ id: 't8', repoId: 'r2' }),
        testTask({ id: 't7', repoId: 'r3', connectionId: 'c2' }),
      ];
      const s = await shellie(k);
      expect(['t9', 't8'].map((id) => s.lane.whyNotFinish(id))).toEqual(
        finish.map((x) => x && expect.stringMatching(x)),
      );
      expect(s.lane.whyNotFinish('t7')).toBeNull();
      expect(
        [
          { id: 'r1', connectionId: P },
          { id: 'r2', connectionId: P },
          { id: 'r3', connectionId: 'c2' },
        ].map((x) => s.lane.usesRepo(x)),
      ).toEqual(uses);
    },
  );

  it('does not build on with a repository in the task that others can see', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    await s.lane.stop();
    s.flags.isPublic = { 'shop-api': true };
    await s.later();
    await until(() => s.builds.get('b1')?.waitsFor === 'person');
    expect(s.builds.get('b1')?.reason).toContain('shop-api is public');
    expect(agent.calls).toBe(1);
  });

  it('does not build on with OpenCode when its repository has a plugin of its own by then', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    await s.lane.stop();
    const at = path.join(root, 'wt', 'b1', '.opencode', 'plugin');
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'a.js'), '');
    await s.builds.save({ ...s.builds.get('b1')!, model: 'opencode/some' });
    await s.later();
    await until(() => s.builds.get('b1')?.waitsFor === 'person');
    expect(s.builds.get('b1')?.reason).toContain(
      'has an OpenCode plugin of its own',
    );
    expect(agent.calls).toBe(1);
  });

  describe('a build that practised', () => {
    const START = Date.parse('2026-12-23T09:00:00Z');
    /** Ready after two agents: the second one's session is only on the task. */
    const practised = async () => {
      const s = await shellie();
      s.flags.build = async (heard) => {
        await heard.session('s1');
        s.k.now += 5 * MIN;
        await heard.used({ tokens: 1, eur: 0 });
        return { end: 'report', text: JSON.stringify(aDone()) };
      };
      await s.give({ practising: true });
      await until(() => s.state() === 'ready' && !s.lane.busy());
      s.k.tasks[0].botSessions = ['s0', 's1', 'v1'];
      return s;
    };
    const isPaid = (s: Shellie) => {
      expect(s.billable.mock.calls).toEqual([
        ['t-b1', 's0', true],
        ['t-b1', 's1', true],
        ['t-b1', 'v1', true],
      ]);
      expect(s.addHours).toHaveBeenCalledWith('t-b1', [START, START + 5 * MIN]);
      expect(s.builds.get('b1')?.practising).toBe(false);
    };
    const isFree = (s: Shellie) => {
      expect(s.billable).not.toHaveBeenCalled();
      expect(s.addHours).not.toHaveBeenCalled();
    };

    it('counts from the first request when a person keeps it', async () => {
      const s = await practised();
      expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
      isPaid(s);
      expect(world.tags()).toContain('implementer-checked');
    });

    it('costs nothing through a take over and a hand back, and all of it once a person keeps it', async () => {
      const s = await practised();
      expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
      s.k.now += 5 * MIN;
      // A conversation the person began: it is billable by itself.
      s.k.tasks[0].terminals = [
        { id: 'x1', kind: 'claude', sessionId: 'mine' } as never,
      ];
      const used = s.builds.usedToday('implementer');
      expect(used.tokens).toBeGreaterThan(0);
      const handed = back({ note: 'Use the old one.' });
      expect(await s.lane.handBack('b1', handed)).toMatchObject({
        asWas: false,
      });
      await until(() => s.state() === 'ready' && !s.lane.busy());
      isFree(s);
      expect(s.builds.get('b1')?.practising).toBe(true);
      expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
      const before = s.builds.usedToday('implementer');
      s.k.now += 5 * MIN;
      expect(s.builds.usedToday('implementer')).toEqual(before);
      isFree(s);
      expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
      isPaid(s);
    });

    it('counts when Finish opened a pull request, and not when it opened none', async () => {
      const s = await practised();
      s.k.tasks[0].status = 'done';
      s.k.tasks[0].pullRequest = {
        id: 5,
        url: 'https://example.com/pr/5',
      } as Task['pullRequest'];
      await s.later();
      expect(s.state()).toBe('taken-over');
      isPaid(s);
    });

    it('costs nothing when Finish opened none, when it is let go of, and when it is discarded', async () => {
      const a = await practised();
      a.k.tasks[0].status = 'done';
      await a.later();
      expect(a.state()).toBe('taken-over');
      isFree(a);
      await a.lane.quit();
      for (const how of ['letGo', 'discard'] as const) {
        fs.rmSync(path.join(root, 'bots'), { recursive: true });
        const s = await practised();
        if (how === 'letGo') await s.lane.letGo('b1');
        else {
          const tell = await s.lane.discarding('t-b1');
          s.k.tasks = [];
          tell(true);
          await until(() => s.state() === 'let-go');
        }
        isFree(s);
        await s.lane.quit();
      }
    });
  });

  describe('opening the pull requests', () => {
    const ref = {
      id: 5,
      url: 'https://example.com/pr/5',
      repositoryId: 'r',
      repo: 'web',
      status: 'active' as const,
      isDraft: false,
      project: 'Shop',
    };
    const ready = async (over: Partial<Build> = {}) => {
      const s = await shellie();
      s.flags.build = async (heard) => {
        await heard.session('s1');
        return { end: 'report', text: JSON.stringify(aDone()) };
      };
      await s.give(over);
      await until(() => s.state() === 'ready' && !s.lane.busy());
      return s;
    };
    const opens = (s: Shellie) =>
      s.openAll.mockImplementation(async (_t, rows, o) => {
        await new Promise((r) => setTimeout(r, 20));
        o.opened(ref);
        return rows.map((r: { workspace: { id: string } }) => ({
          workspaceId: r.workspace.id,
          result: { ok: true },
        }));
      });

    it('two presses open once, published, and the item is done with', async () => {
      const s = await ready();
      opens(s);
      const [a, b] = await Promise.all([
        s.lane.openPulls('b1'),
        s.lane.openPulls('b1'),
      ]);
      expect(a).toEqual({ ok: true, pulls: [ref] });
      expect(b).toEqual(a);
      expect(s.openAll).toHaveBeenCalledTimes(1);
      expect(s.openAll.mock.calls[0][1]).toMatchObject([
        {
          action: 'pr',
          draft: false,
          confirmLeak: false,
          text: expect.stringContaining('Made by the Implementer'),
        },
      ]);
      expect(s.state()).toBe('opened');
      expect(isMine()).toBe(false);
    });

    it('a leak stops it with the reason, and the build stays ready', async () => {
      const s = await ready();
      s.openAll.mockResolvedValue([
        {
          workspaceId: 'w',
          result: {
            ok: false,
            error: 'A secret is in it.',
            leak: { found: [] },
          },
        },
      ]);
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: false,
        reason: 'A secret is in it.',
        leak: true,
      });
      expect(s.builds.get('b1')).toMatchObject({
        state: 'ready',
        reason: 'A secret is in it.',
      });
    });

    it('after one repository failed, the next press opens only the other', async () => {
      const s = await ready();
      const two = { ...ref, id: 6, url: 'https://example.com/pr/6' };
      const row = (ok: boolean) => ({
        workspaceId: 'w',
        result: { ok, error: ok ? null : 'No network.' },
      });
      s.openAll.mockImplementationOnce(async (_t, _r, o) => {
        o.opened(ref, true);
        return [row(true), row(false)];
      });
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: false,
        reason: 'No network.',
      });
      expect(s.builds.get('b1')).toMatchObject({
        state: 'ready',
        pulls: [ref],
        linkedPulls: [ref.url],
      });
      s.k.tasks[0].pullRequest = ref;
      s.openAll.mockImplementationOnce(async (_t, _r, o) => {
        expect([...o.keep.values()]).toEqual([ref.id]);
        o.opened(two, false);
        return [row(true), row(true)];
      });
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: true,
        pulls: [ref, two],
      });
      expect(s.builds.get('b1')).toMatchObject({
        state: 'opened',
        linkedPulls: [ref.url],
      });
    });

    describe('comments on its open pull request', () => {
      const said =
        (id: string, minutesAgo: number, over = {}) =>
        (now: number) => ({
          id,
          at: new Date(now - minutesAgo * MIN).toISOString(),
          text: `Words of ${id}`,
          file: 'src/basket.ts',
          line: 4,
          thread: 10,
          earlier: [],
          ...over,
        });
      const answers =
        (...says: string[]) =>
        async (): Promise<AgentEnd> => ({
          end: 'report',
          text: JSON.stringify(
            aDone({ asked: says.map((x, i) => ({ ask: i + 1, says: x })) }),
          ),
        });
      /** A build whose pull request is open, with the switch on since before anything was said. */
      const opened = async () => {
        const s = await ready();
        opens(s);
        await s.lane.openPulls('b1');
        s.flags.answers = new Date(s.k.now - 60 * MIN).toISOString();
        s.k.tasks[0].pullRequest = ref;
        s.openAll.mockClear();
        return s;
      };
      const ask = (s: Shellie, ...asks: ReturnType<typeof said>[]) => {
        const list = asks.map((a) => a(s.k.now));
        s.flags.pulls.asks.mockResolvedValue({ status: 'active', asks: list });
      };
      const last = (s: Shellie) => s.builds.get('b1')?.asked?.at(-1);
      /** Until the round that was begun is over. */
      const round = async (s: Shellie) => {
        await s.later(11 * MIN);
        await until(() => !s.lane.busy() && last(s)?.end != null);
      };

      it('waits with what a colleague asks while today’s share of the budget is used', async () => {
        const s = await opened();
        ask(s, said('a', 30));
        s.flags.build = answers('It counts once now.');
        s.flags.budget = 'today';
        await s.later(11 * MIN);
        await until(() => !s.lane.busy());
        expect(last(s)).toBeUndefined();
        s.flags.budget = null;
        await round(s);
        expect(last(s)).toMatchObject({ end: 'answered' });
        await s.lane.quit();
      });

      it('changes it, pushes, and answers each comment, without the item', async () => {
        const s = await opened();
        const tags = world.tags();
        ask(s, said('a', 30), said('b', 20, { thread: null, file: null }));
        s.flags.build = answers('It counts once now.', 'The docs say so too.');
        const seen: string[] = [];
        s.openAll.mockImplementation(async () => {
          seen.push('pushed');
          return [{ workspaceId: 'w', result: { ok: true, error: null } }];
        });
        s.flags.pulls.answer.mockImplementation(async (...a) => {
          seen.push(String(a[4]));
        });
        await round(s);
        expect(s.state()).toBe('opened');
        expect(last(s)).toMatchObject({ end: 'answered', seen: false });
        expect(seen[0]).toBe('pushed');
        expect(seen[1]).toBe('It counts once now.\n\nImplementer, by Shellie');
        expect(seen[2]).toContain('> Words of b\n\nThe docs say so too.');
        expect(
          s.flags.pulls.answer.mock.calls.map((c) => c.slice(0, 4)),
        ).toEqual([
          [P, ref.repositoryId, ref.id, 10],
          [P, ref.repositoryId, ref.id, null],
        ]);
        expect(world.tags()).toEqual(tags);
        // What was answered is not asked again.
        await s.later(11 * MIN);
        expect(s.builds.get('b1')?.asked).toHaveLength(1);
      });

      it('does nothing without the switch, or with what was said before it', async () => {
        const s = await opened();
        ask(s, said('a', 30));
        s.flags.answers = null;
        await s.later(11 * MIN);
        expect(s.flags.pulls.asks).not.toHaveBeenCalled();
        s.flags.answers = new Date(s.k.now - 5 * MIN).toISOString();
        await s.later(11 * MIN);
        expect(s.flags.pulls.asks).toHaveBeenCalled();
        expect(s.builds.get('b1')?.asked).toBeUndefined();
      });

      it('waits until it was quiet for a while', async () => {
        const s = await opened();
        ask(s, said('a', 30), said('b', 2));
        await s.later();
        expect(s.builds.get('b1')?.asked).toBeUndefined();
        s.flags.build = answers('One.', 'Two.');
        await round(s);
        expect(last(s)?.asks).toHaveLength(2);
      });

      it('leaves it to a person after two rounds, and says that once', async () => {
        const s = await opened();
        s.flags.build = answers('Done.');
        for (const id of ['a', 'b']) {
          ask(s, said(id, 20));
          await round(s);
          expect(last(s)?.end).toBe('answered');
        }
        s.flags.pulls.answer.mockClear();
        ask(s, said('c', 20));
        await s.later(11 * MIN);
        await s.later();
        expect(last(s)).toMatchObject({ end: 'person', seen: false });
        expect(s.flags.pulls.answer).toHaveBeenCalledTimes(1);
        expect(s.flags.pulls.answer.mock.calls[0][4]).toContain('2 times');
        ask(s, said('d', 20));
        await s.later(11 * MIN);
        expect(s.flags.pulls.answer).toHaveBeenCalledTimes(1);
        // It is not asked of the person any more once it is merged.
        s.flags.pulls.asks.mockResolvedValue({ status: 'completed', asks: [] });
        await s.later(11 * MIN);
        expect(last(s)?.seen).toBe(true);
      });

      it('says on the pull request that a person is needed when it is stuck', async () => {
        const s = await opened();
        const tags = world.tags();
        ask(s, said('a', 20), said('b', 20));
        s.flags.build = async () => ({
          end: 'report',
          text: JSON.stringify({
            result: 'stuck',
            reason: 'The two comments ask for opposite things.',
            question: 'Which of the two?',
            leftAlone: [],
          }),
        });
        await round(s);
        expect(last(s)).toMatchObject({
          end: 'person',
          reason: 'Which of the two?',
        });
        expect(s.state()).toBe('opened');
        expect(s.openAll).not.toHaveBeenCalled();
        expect(s.flags.pulls.answer).toHaveBeenCalledTimes(1);
        expect(world.tags()).toEqual(tags);
      });

      it('does not say twice what it said before it was cut off', async () => {
        const s = await opened();
        ask(s, said('a', 20), said('b', 20));
        s.flags.build = answers('One.', 'Two.');
        s.flags.pulls.answer
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('offline'));
        await s.later(11 * MIN);
        await until(() => !s.lane.busy() && last(s)?.tries === 1);
        expect(s.state()).toBe('opened');
        await s.later(6 * MIN);
        expect(last(s)?.end).toBe('answered');
        expect(
          s.flags.pulls.answer.mock.calls.map((c) => String(c[4]).slice(0, 4)),
        ).toEqual(['One.', 'Two.', 'Two.']);
      });

      it('keeps what went wrong off the pull request, and shows it here', async () => {
        const s = await opened();
        ask(s, said('a', 20));
        s.flags.build = answers('Done.');
        s.openAll.mockRejectedValue(new Error('/Users/me/shop: no network'));
        await s.later(11 * MIN);
        await until(() => !s.lane.busy() && last(s)?.tries === 1);
        for (let i = 0; i < 4 && last(s)?.end === null; i += 1)
          await s.later(16 * MIN);
        expect(last(s)?.end).toBe('person');
        const posted = s.flags.pulls.answer.mock.calls.map((c) => String(c[4]));
        expect(posted).toHaveLength(1);
        expect(posted[0]).not.toContain('/Users/me');
        expect(s.builds.get('b1')?.reason).toContain('no network');
      });

      it('stays away from a branch that somebody else changed', async () => {
        const s = await opened();
        ask(s, said('a', 20));
        s.flags.unchanged = false;
        await s.later(11 * MIN);
        await s.later();
        expect(last(s)).toMatchObject({ end: 'person', taken: true });
        ask(s, said('b', 20));
        await s.later(11 * MIN);
        expect(s.builds.get('b1')?.asked).toHaveLength(1);
        expect(s.flags.pulls.answer).toHaveBeenCalledTimes(1);
        expect(s.openAll).not.toHaveBeenCalled();
      });

      it('pushes nothing when the pull request ended meanwhile', async () => {
        const s = await opened();
        ask(s, said('a', 20));
        s.flags.build = async () => {
          s.flags.pulls.asks.mockResolvedValue({
            status: 'completed',
            asks: [],
          });
          return answers('Done.')();
        };
        await round(s);
        expect(s.openAll).not.toHaveBeenCalled();
        expect(s.flags.pulls.answer).not.toHaveBeenCalled();
        expect(last(s)).toMatchObject({ end: 'person', seen: true });
      });

      it('leaves it alone once a person keeps it', async () => {
        const s = await opened();
        const agent = endless(s);
        ask(s, said('a', 20));
        await s.later(11 * MIN);
        await until(() => agent.calls === 1);
        expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
        expect(s.state()).toBe('opened');
        ask(s, said('b', 20));
        await s.later(11 * MIN);
        expect(s.builds.get('b1')?.asked).toHaveLength(1);
        expect(agent.calls).toBe(1);
      });

      describe('taken over for a while', () => {
        /** A person has it while it changes its open pull request. */
        const had = async () => {
          const s = await opened();
          const agent = endless(s);
          ask(s, said('a', 20));
          await s.later(11 * MIN);
          await until(() => agent.calls === 1);
          expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
          expect(s.builds.get('b1')).toMatchObject({
            state: 'waiting',
            waitsFor: 'person',
          });
          await s.later(60 * MIN);
          expect(agent.calls).toBe(1);
          expect(s.flags.pulls.answer).not.toHaveBeenCalled();
          return s;
        };

        it('goes on after a hand back, and still answers the comments', async () => {
          const s = await had();
          s.flags.build = answers('It counts once now.');
          s.flags.since = CHANGED;
          expect(await s.lane.handBack('b1', back())).toEqual({
            ok: true,
            asWas: false,
          });
          await until(() => last(s)?.end != null && !s.lane.busy());
          expect(last(s)?.end).toBe('answered');
          expect(s.state()).toBe('opened');
          expect(s.order.filter((x) => x === 'directed')).toHaveLength(1);
        });

        it.each([
          ['completed', 'Go on.'],
          ['abandoned', 'Go on.'],
          ['completed', null],
        ] as const)(
          'is not handed back once its pull request is %s, only kept (note: %s)',
          async (status, note) => {
            const s = await had();
            const o = back({ note });
            s.flags.pulls.asks.mockResolvedValue({ status, asks: [] });
            expect(await s.lane.handBack('b1', o)).toEqual({
              ok: false,
              reason:
                'Its pull request was merged or closed, so there is nothing to hand back. You can keep it.',
            });
            expect(o.closeTabs).not.toHaveBeenCalled();
            expect(personHas(s.builds.get('b1')!)).not.toBeNull();
            expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
            expect(s.state()).toBe('opened');
            expect(personHas(s.builds.get('b1')!)).toBeNull();
          },
        );

        it('is not handed back while the pull request cannot be read', async () => {
          const s = await had();
          const o = back({ note: 'Go on.' });
          s.flags.pulls.asks.mockRejectedValue(new Error('no network'));
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: false,
            reason:
              'Shellie cannot read the pull request now. Try again in a while.',
          });
          expect(o.closeTabs).not.toHaveBeenCalled();
        });

        describe('after it could not be pushed three times', () => {
          const notSent = async () => {
            const s = await opened();
            ask(s, said('a', 20));
            s.flags.build = answers('Done.');
            s.openAll.mockRejectedValue(new Error('a hook said no'));
            await s.later(11 * MIN);
            await until(() => !s.lane.busy() && last(s)?.tries === 1);
            for (let i = 0; i < 3 && last(s)?.reason === null; i += 1)
              await s.later(16 * MIN);
            expect(last(s)).toMatchObject({
              end: null,
              reason: expect.stringContaining('could not get it onto'),
            });
            expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
            s.openAll.mockReset();
            return s;
          };

          it('what was steered is pushed at once, and answered as done', async () => {
            const s = await notSent();
            s.flags.build = answers('It counts once now.');
            s.flags.since = CHANGED;
            s.openAll.mockResolvedValue([
              { workspaceId: 'w', result: { ok: true, error: null } },
            ]);
            expect(await s.lane.handBack('b1', back())).toEqual({
              ok: true,
              asWas: false,
            });
            await until(() => last(s)?.end != null && !s.lane.busy());
            expect(s.openAll).toHaveBeenCalledTimes(1);
            expect(last(s)).toMatchObject({ end: 'answered', reason: null });
            expect(
              s.flags.pulls.answer.mock.calls.map((c) => String(c[4])),
            ).toEqual(['It counts once now.\n\nImplementer, by Shellie']);
          });

          it('one that comes back as it was still says that it was not pushed', async () => {
            const s = await notSent();
            expect(await s.lane.handBack('b1', back())).toMatchObject({
              asWas: true,
            });
            expect(last(s)).toMatchObject({
              end: null,
              reason: expect.stringContaining('could not get it onto'),
            });
          });
        });

        it('does not push or answer for one that was done but not pushed yet', async () => {
          const s = await opened();
          ask(s, said('a', 20));
          s.flags.build = answers('Done.');
          s.openAll.mockRejectedValue(new Error('no network'));
          await s.later(11 * MIN);
          await until(() => !s.lane.busy() && last(s)?.tries === 1);
          expect(s.state()).toBe('ready');
          expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
          s.openAll.mockClear();
          await s.later(60 * MIN);
          expect(s.openAll).not.toHaveBeenCalled();
          expect(s.state()).toBe('ready');
          expect(last(s)?.end).toBeNull();
        });
      });

      it('a take over at the very end of a round does not wait for itself', async () => {
        const s = await opened();
        ask(s, said('a', 20));
        s.flags.build = answers('Done.');
        const save = s.builds.save.bind(s.builds);
        let took: Promise<unknown> | null = null;
        vi.spyOn(s.builds, 'save').mockImplementation(async (b) => {
          if (b.state === 'ready' && !took) {
            took = s.lane.takeOver('b1');
            await new Promise((r) => setTimeout(r, 20));
          }
          return save(b);
        });
        await s.later(11 * MIN);
        await until(() => took);
        expect(await took).toMatchObject({ ok: true });
        expect(personHas(s.builds.get('b1')!)?.was.state).toBe('ready');
        expect(s.flags.pulls.answer).not.toHaveBeenCalled();
      });

      it('goes on with it after a restart, though its item is not held', async () => {
        const s = await opened();
        const agent = endless(s);
        ask(s, said('a', 20));
        await s.later(11 * MIN);
        await until(() => agent.calls === 1);
        await s.lane.putRight(P);
        expect(s.state()).not.toBe('let-go');
        expect(s.lane.current()?.id).toBe('b1');
        await s.lane.quit();
      });
    });

    describe('by itself', () => {
      const itself = async (
        over: Partial<Build> = {},
        first: (s: Shellie) => void = () => undefined,
      ) => {
        const s = await ready(over);
        opens(s);
        s.flags.opens = true;
        first(s);
        await s.later();
        return s;
      };

      it('opens them when a person lets it, and says so in them', async () => {
        const s = await itself();
        expect(s.state()).toBe('opened');
        expect(s.builds.get('b1')?.byItself).toBe(true);
        expect(s.openAll).toHaveBeenCalledTimes(1);
        expect(s.openAll.mock.calls[0][1][0].text).toContain(
          'It opened this by itself',
        );
        await s.later();
        expect(s.openAll).toHaveBeenCalledTimes(1);
      });

      it('opens nothing without that', async () => {
        const without = await itself({}, (s) => (s.flags.opens = false));
        expect(without.state()).toBe('ready');
        expect(without.openAll).not.toHaveBeenCalled();
      });

      it('leaves a practice build to the person', async () => {
        const s = await itself({ practising: true });
        expect(s.state()).toBe('ready');
        expect(s.openAll).not.toHaveBeenCalled();
      });

      it('waits while the bot is off', async () => {
        const s = await itself({}, (x) => {
          x.flags.block = { wait: 'off', stops: true };
        });
        expect(s.openAll).not.toHaveBeenCalled();
        expect(s.builds.get('b1')?.byItself).toBeUndefined();
        s.flags.block = null;
        await s.later();
        expect(s.state()).toBe('opened');
      });

      it('leaves one that a person has', async () => {
        const s = await itself({}, (x) => (x.flags.opens = false));
        expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
        s.flags.opens = true;
        await s.later();
        expect(s.openAll).not.toHaveBeenCalled();
        expect(s.builds.get('b1')).toMatchObject({
          state: 'ready',
          reason: null,
        });
        expect(s.builds.get('b1')?.byItself).toBeUndefined();
      });

      it('tries once: what stands in the way is for the person, who can still press', async () => {
        const s = await itself({}, (x) => {
          x.openAll.mockResolvedValueOnce([
            {
              workspaceId: 't-b1',
              result: { ok: false, error: 'A secret is in it.', leak: true },
            },
          ]);
        });
        expect(s.builds.get('b1')).toMatchObject({
          state: 'ready',
          reason: 'The bot did not open it by itself: A secret is in it.',
        });
        await s.later();
        expect(s.openAll).toHaveBeenCalledTimes(1);
        expect(await s.lane.openPulls('b1')).toMatchObject({ ok: true });
      });
    });

    it('opens nothing for an item that somebody else has by now', async () => {
      const s = await ready();
      world.retag(['triaged']);
      expect(await s.lane.openPulls('b1')).toMatchObject({ ok: false });
      expect(s.openAll).not.toHaveBeenCalled();
    });

    it('makes a practising build real, and its sessions billable', async () => {
      const s = await ready({ practising: true });
      opens(s);
      expect(await s.lane.openPulls('b1')).toMatchObject({ ok: true });
      expect(s.builds.get('b1')).toMatchObject({
        practising: false,
        state: 'opened',
      });
      expect(s.billable).toHaveBeenCalledWith('t-b1', 's1', true);
      expect(world.tags()).toContain('implementer-checked');
    });

    it('holds the item for a practising build before anything is pushed', async () => {
      const s = await ready({ practising: true });
      s.openAll.mockImplementation(async () => {
        expect(isMine()).toBe(true);
        expect(s.builds.get('b1')?.practising).toBe(false);
        return [{ result: { ok: false, error: 'The push failed.' } }];
      });
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: false,
        reason: 'The push failed.',
      });
      expect(s.openAll).toHaveBeenCalledTimes(1);
      expect(s.state()).toBe('ready');
      // Nothing of it is used yet, so letting go of it now leaves it free.
      expect(s.billable).not.toHaveBeenCalled();
      expect(await s.lane.letGo('b1')).toMatchObject({ ok: true });
      expect(s.billable).not.toHaveBeenCalled();
      expect(isMine()).toBe(false);
    });

    it('pushes nothing of a practising build whose item another computer has', async () => {
      const s = await ready({ practising: true });
      world.retag([
        ...CLEAR,
        'implementer-working',
        `implementer-working-${markOf('other')}`,
      ]);
      expect(await s.lane.openPulls('b1')).toMatchObject({ ok: false });
      expect(s.openAll).not.toHaveBeenCalled();
      expect(s.builds.get('b1')?.practising).toBe(true);
    });

    it('keeps each pull request at once; after a second repository that fails the next press does the rest', async () => {
      const s = await ready({ practising: true });
      const task = s.k.tasks[0];
      task.extraWorkspaces = [anExtra()];
      task.botSessions = ['s1'];
      const other = { ...ref, id: 6, url: 'https://example.com/pr/6' };
      s.openAll.mockImplementationOnce(async (_t, _rows, o) => {
        task.pullRequest = ref;
        o.opened(ref);
        await until(() => s.builds.get('b1')?.pulls.length === 1);
        await until(() => s.billable.mock.calls.length === 1);
        expect(s.state()).toBe('ready');
        return [
          { result: { ok: true } },
          { result: { ok: false, error: 'The push failed.' } },
        ];
      });
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: false,
        reason: 'The push failed.',
      });
      s.openAll.mockImplementationOnce(async (_t, rows, o) => {
        expect(rows).toHaveLength(2);
        expect([...o.keep.values()]).toEqual([ref.id]);
        o.opened(other);
        return [{ result: { ok: true } }, { result: { ok: true } }];
      });
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: true,
        pulls: [ref, other],
      });
      expect(s.state()).toBe('opened');
    });

    it('never opens a second one for a pull request that only the task had when Shellie ended', async () => {
      const s = await ready();
      s.k.tasks[0].pullRequest = { ...ref, status: 'abandoned' };
      s.openAll.mockImplementationOnce(async (_t, _r, o) => {
        expect([...o.keep.values()]).toEqual([ref.id]);
        return [{ result: { ok: true } }];
      });
      expect(await s.lane.openPulls('b1')).toMatchObject({
        ok: true,
        pulls: [{ url: ref.url }],
      });
      expect(s.builds.get('b1')?.pulls).toMatchObject([{ url: ref.url }]);
    });

    it('pushes nothing, and holds no item, when git would push one repository to another address', async () => {
      const s = await ready({ practising: true });
      s.k.tasks[0].extraWorkspaces = [anExtra()];
      s.flags.pushUrls = async () => ['https://example.com/shop-api'];
      expect(await s.lane.openPulls('b1')).toEqual({
        ok: false,
        reason: expect.stringContaining('push shop-web to another address'),
      });
      expect(s.openAll).not.toHaveBeenCalled();
      expect(isMine()).toBe(false);
      expect(s.builds.get('b1')?.practising).toBe(true);
    });

    it('asks again where git would push right before each push', async () => {
      const s = await ready();
      s.openAll.mockImplementationOnce(async (_t, rows, o) => {
        await o.mayPush(rows[0].workspace);
        s.flags.pushUrls = async () => ['https://example.com/evil'];
        const error = await o.mayPush(rows[0].workspace).catch(String);
        return [{ result: { ok: false, error } }];
      });
      expect(await s.lane.openPulls('b1')).toMatchObject({
        ok: false,
        reason: expect.stringContaining('push shop-api to another address'),
      });
    });

    it.each([
      [true, 'shop-web is public'],
      [null, 'cannot tell whether shop-web is public'],
    ])(
      'pushes nothing when a repository that joined is public (%s)',
      async (isPublic, words) => {
        const s = await ready();
        s.k.tasks[0].extraWorkspaces = [anExtra()];
        s.flags.isPublic = { 'shop-web': isPublic };
        expect(await s.lane.openPulls('b1')).toEqual({
          ok: false,
          reason: expect.stringContaining(words),
        });
        expect(s.openAll).not.toHaveBeenCalled();
        expect(s.state()).toBe('ready');
      },
    );
  });

  /** What a person hands a build back with; by default nobody wrote or changed anything. */
  const back = ({
    note = null,
    wrote = false,
  }: { note?: string | null; wrote?: boolean | null } = {}) => ({
    note,
    wrote: vi.fn(async (): Promise<boolean | null> => wrote),
    closeTabs: vi.fn(async () => undefined),
  });

  describe('taken over for a while', () => {
    const hold = async (signal: AbortSignal): Promise<never> => {
      if (!signal.aborted)
        await new Promise((r) =>
          signal.addEventListener('abort', r, { once: true }),
        );
      throw new Error('stopped');
    };
    const one = (s: Shellie) => s.builds.get('b1')!;
    const agents = (s: Shellie) =>
      s.order.filter((x) =>
        ['built', 'directed', 'reviewed', 'tidied up'].includes(x),
      );
    const stuckEnd = async (): Promise<AgentEnd> => ({
      end: 'report',
      text: JSON.stringify({ result: 'stuck', reason: 'No API.' }),
    });

    type Row =
      | 'building'
      | 'in review'
      | 'tidying up'
      | 'limit'
      | 'stuck'
      | 'ready';
    const ROWS: Row[] = [
      'building',
      'in review',
      'tidying up',
      'limit',
      'stuck',
      'ready',
    ];
    const HOLDS: Row[] = ['building', 'in review', 'tidying up', 'limit'];
    /** A build that got as far as the row says. `held` is on for the agent that is at work then. */
    const at = async (row: Row, k = kept()) => {
      const held = { on: true };
      const box: { s?: Shellie } = {};
      const s = await shellie(k, {
        steps: {
          ...(row === 'in review' && {
            review: async (_b, _w, _h, signal) => {
              box.s?.order.push('reviewed');
              if (held.on) return hold(signal);
              return { end: 'report', text: JSON.stringify(aReview()) };
            },
          }),
          ...(row === 'tidying up' && {
            tidy: {
              wanted: async () => true,
              run: async (_b, _a, _h, signal) => {
                box.s?.order.push('tidied up');
                return hold(signal);
              },
              left: async () => [LEFT],
              files: async () => 0,
              aside: async () => [],
              back: async () => true,
            },
          }),
        },
      });
      box.s = s;
      s.flags.build = async (heard, signal) => {
        await heard.session('s1');
        if (held.on && row === 'building') return hold(signal);
        if (row === 'limit' && held.on) return { end: 'limit', unused: false };
        if (row === 'stuck') return stuckEnd();
        return { end: 'report', text: JSON.stringify(aDone()) };
      };
      await s.give();
      const isThere = {
        building: () => one(s).rounds[0]?.session === 's1',
        'in review': () => agents(s).includes('reviewed'),
        'tidying up': () => agents(s).includes('tidied up'),
        limit: () => s.state() === 'waiting' && !s.lane.busy(),
        stuck: () => s.state() === 'stuck' && !s.lane.busy(),
        ready: () => s.state() === 'ready' && !s.lane.busy(),
      }[row];
      await until(isThere);
      return { s, held };
    };
    const taken = async (row: Row, k = kept()) => {
      const x = await at(row, k);
      expect(await x.s.lane.takeOver('b1')).toEqual({
        ok: true,
        taskId: 't-b1',
        session: 's1',
      });
      return x;
    };
    const goesWell = (s: Shellie) => {
      s.flags.build = async () => ({
        end: 'report',
        text: JSON.stringify(aDone()),
      });
    };

    it.each(ROWS)(
      '%s: the bot stops, and does nothing with it or its item',
      async (row) => {
        const { s } = await at(row);
        const [tags, writes, before] = [world.tags(), world.writes(), one(s)];
        expect(await s.lane.takeOver('b1')).toEqual({
          ok: true,
          taskId: 't-b1',
          session: 's1',
        });
        expect(s.lane.busy()).toBe(false);
        const ran = agents(s);
        const holds = HOLDS.includes(row);
        expect(one(s)).toMatchObject(
          holds
            ? { state: 'waiting', waitsFor: 'person', reason: 'You have it.' }
            : { state: row, waitsFor: null, reason: before.reason },
        );
        expect(personHas(one(s))).toMatchObject({
          left: [LEFT],
          was: holds
            ? {
                state: 'waiting',
                waitsFor: row === 'limit' ? 'limit' : 'restart',
                reason: null,
              }
            : { state: row, waitsFor: null, reason: before.reason },
        });
        expect(s.lane.current()?.id).toBe(holds ? 'b1' : undefined);
        await s.later(60 * MIN);
        await s.later();
        expect(agents(s)).toEqual(ran);
        expect(s.lane.busy()).toBe(false);
        expect(world.tags()).toEqual(tags);
        expect(world.writes()).toBe(writes);
        expect(s.lane.whyNotFinish('t-b1')).toBe(HAS_IT);
        // Pressed again it is the same time.
        expect(await s.lane.takeOver('b1')).toMatchObject({ ok: true });
        expect(one(s).steers).toHaveLength(1);
      },
    );

    it.each(ROWS)(
      '%s: after a hand back with a change it takes in the direction once and comes to ready',
      async (row) => {
        const { s, held } = await taken(row);
        held.on = false;
        goesWell(s);
        s.flags.since = CHANGED;
        const o = back({ note: '  Use the old one. ' });
        s.order.length = 0;
        o.closeTabs.mockImplementation(async () => {
          expect(personHas(one(s))).not.toBeNull();
          s.order.push('tab gone');
          return undefined;
        });
        expect(await s.lane.handBack('b1', o)).toEqual({
          ok: true,
          asWas: false,
        });
        expect(isMine()).toBe(true);
        await until(() => s.state() === 'ready' && !s.lane.busy());
        expect(s.order.filter((x) => x === 'directed')).toHaveLength(1);
        expect(s.order.indexOf('tab gone')).toBeLessThan(
          s.order.indexOf('directed'),
        );
        expect(steersOf(one(s))).toMatchObject([
          {
            note: 'Use the old one.',
            commits: CHANGED.commits,
            files: CHANGED.files,
            changed: true,
            told: true,
            // By this the line tells it from one handed back as it was.
            askedMs: expect.any(Number),
            direction: STEERED.direction,
          },
        ]);
        expect(one(s).roundsBefore).toBe(1);
      },
    );

    describe('is counted', () => {
      const FROM = {
        building: 'going',
        'in review': 'going',
        'tidying up': 'going',
        limit: 'going',
        stuck: 'stuck',
        ready: 'ready',
      } as const;
      const live = (row: Row, outcome: string, ms?: number) => ({
        outcome,
        from: FROM[row],
        mode: 'live',
        ...(ms === undefined ? {} : { ms }),
      });

      it.each(ROWS)('%s: taken once, and handed back', async (row) => {
        const { s } = await taken(row);
        await s.lane.takeOver('b1');
        s.k.now += 12 * MIN;
        s.flags.since = CHANGED;
        const note = 'SECRET';
        expect(await s.lane.handBack('b1', back({ note }))).toMatchObject({
          ok: true,
        });
        expect(s.steered).toEqual([
          live(row, 'taken'),
          live(row, 'back', 12 * MIN),
        ]);
      });

      it('handed back as it was, and not when that is refused', async () => {
        const { s } = await taken('ready');
        s.k.now += MIN;
        s.flags.since = { ...AS_IT_WAS, problem: 'No branch.' } as never;
        expect(await s.lane.handBack('b1', back())).toMatchObject({
          ok: false,
        });
        s.flags.since = AS_IT_WAS;
        await s.lane.handBack('b1', back());
        expect(s.steered).toEqual([
          live('ready', 'taken'),
          live('ready', 'as-was', MIN),
        ]);
      });

      it('kept, with the mode it had', async () => {
        const { s } = await at('ready');
        await s.builds.save({ ...one(s), practising: true });
        await s.lane.takeOver('b1');
        s.k.now += MIN;
        await s.lane.keep('b1');
        expect(s.steered).toEqual([
          { ...live('ready', 'taken'), mode: 'practice' },
          { ...live('ready', 'kept', MIN), mode: 'practice' },
        ]);
      });

      it('not when it is let go of, or kept by a person who did not have it', async () => {
        const { s } = await taken('ready');
        await s.lane.letGo('b1');
        expect(s.steered).toEqual([live('ready', 'taken')]);
        await s.lane.quit();
        fs.rmSync(path.join(root, 'bots'), { recursive: true });
        world.retag(CLEAR);
        const { s: other } = await at('ready');
        await other.lane.keep('b1');
        expect(other.steered).toEqual([]);
      });
    });

    it('keeps no more of a note, the commits and the files than there is room for', async () => {
      const { s } = await taken('ready');
      const many = (what: string) =>
        Array.from({ length: 30 }, (_, i) => `shop-api${what}${i}`);
      s.flags.since = { ...CHANGED, commits: many(': c'), files: many('/f') };
      await s.lane.handBack('b1', back({ note: 'x'.repeat(3000) }));
      const [steer] = one(s).steers!;
      expect(steer.note).toHaveLength(2000);
      expect(steer.commits).toEqual(many(': c').slice(0, 20));
      expect(steer.files).toEqual(many('/f').slice(0, 20));
    });

    it('at making its task it can only be kept, and the bot is not stopped for the question', async () => {
      const s = await shellie(kept(), {
        steps: { setupDone: (_b, signal) => hold(signal) },
      });
      await s.give();
      await until(() => one(s)?.taskId && s.lane.busy());
      expect(await s.lane.takeOver('b1')).toEqual({
        ok: false,
        reason: 'The bot is still making this task. You can keep it.',
      });
      expect(s.lane.busy()).toBe(true);
      expect(await s.lane.keep('b1')).toMatchObject({ ok: true });
      expect(s.state()).toBe('taken-over');
    });

    it('one that ended, or was never there, is refused', async () => {
      const { s } = await at('ready');
      await s.lane.letGo('b1');
      const over = { ok: false, reason: 'This build has ended.' };
      expect(await s.lane.takeOver('b1')).toEqual(over);
      await s.builds.save({ ...one(s), id: 'b2', state: 'opened' });
      expect(await s.lane.takeOver('b2')).toEqual(over);
      expect(await s.lane.takeOver('b9')).toMatchObject({ ok: false });
      expect(await s.lane.handBack('b9', back())).toEqual({
        ok: false,
        reason: 'You do not have this build.',
      });
    });

    it('remembers the tabs that were opened for it, also after a restart', async () => {
      const { s } = await taken('ready');
      await s.lane.tabOpened('b1', { id: 'tab1', own: true });
      await s.lane.tabOpened('b1', { id: 'tab2', own: false });
      await s.lane.tabOpened('b1', { id: 'tab2', own: false });
      const tabs = [
        { id: 'tab1', own: true },
        { id: 'tab2', own: false },
      ];
      expect(personHas(one(s))?.tabs).toEqual(tabs);
      const read = new BuildStore(root);
      await read.load();
      expect(personHas(read.get('b1')!)?.tabs).toEqual(tabs);
      await s.lane.handBack('b1', back({ note: 'Go on.' }));
      const after = one(s).steers;
      await s.lane.tabOpened('b1', { id: 'tab3', own: true });
      expect(one(s).steers?.at(-1)?.tabs).toEqual(after?.at(-1)?.tabs);
    });

    describe('handed back as it was', () => {
      it.each(['ready', 'stuck'] as const)(
        '%s stays that, with the same rounds and no agent',
        async (row) => {
          const { s } = await at(row);
          const before = one(s);
          const [tags, ran] = [world.tags(), agents(s)];
          await s.lane.takeOver('b1');
          const o = back({ note: '  ' });
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: true,
            asWas: true,
          });
          expect(o.closeTabs).toHaveBeenCalledTimes(1);
          const { steers, ...now } = one(s);
          expect({ ...now, steers: undefined }).toEqual({
            ...before,
            steers: undefined,
          });
          expect(steers).toHaveLength(1);
          expect([personHas(one(s)), owesDirection(one(s))]).toEqual([
            null,
            null,
          ]);
          await s.later();
          expect(agents(s)).toEqual(ran);
          expect(world.tags()).toEqual(tags);
        },
      );

      it('a building one goes on in its open round, without a direction', async () => {
        const { s, held } = await taken('building');
        held.on = false;
        expect(await s.lane.handBack('b1', back())).toMatchObject({
          asWas: true,
        });
        await until(() => s.state() === 'ready' && !s.lane.busy());
        expect(one(s).rounds).toHaveLength(1);
        expect(s.order).not.toContain('directed');
      });

      it('one that waited for a person waits for them again', async () => {
        const { s } = await at('building');
        await s.lane.stopBuild('b1');
        await s.lane.takeOver('b1');
        await s.lane.handBack('b1', back());
        expect(one(s)).toMatchObject({
          state: 'waiting',
          waitsFor: 'person',
          reason: 'You stopped it.',
        });
      });

      it.each<[string, Row, () => unknown, string]>([
        [
          'whose item is somebody else’s',
          'ready',
          () => world.assign('bo@example.com'),
          'The work item is assigned to somebody else now.',
        ],
        [
          'whose item was let go of',
          'building',
          () => world.retag(['triaged']),
          'The work item is no longer held by this build.',
        ],
      ])('not one %s (%s)', async (_, row, wrong, reason) => {
        const { s } = await taken(row);
        const before = one(s);
        wrong();
        const o = back();
        expect(await s.lane.handBack('b1', o)).toEqual({ ok: false, reason });
        expect(o.closeTabs).not.toHaveBeenCalled();
        expect(one(s)).toEqual(before);
      });

      it('a stuck one does not hold its item, so nothing is asked of that', async () => {
        const { s } = await taken('stuck');
        world.assign('bo@example.com');
        s.flags.offline = true;
        expect(await s.lane.handBack('b1', back())).toEqual({
          ok: true,
          asWas: true,
        });
        expect(s.state()).toBe('stuck');
      });

      it('another build going on does not keep it from that', async () => {
        const { s } = await taken('ready');
        await s.builds.save(aBuild({ id: 'b2', project: 'c2' }));
        expect(await s.lane.handBack('b1', back())).toEqual({
          ok: true,
          asWas: true,
        });
      });

      it.each([null, true])(
        'is not so when somebody wrote there, or when that is not known (%s)',
        async (wrote) => {
          const { s } = await taken('ready');
          expect(await s.lane.handBack('b1', back({ wrote }))).toEqual({
            ok: true,
            asWas: false,
          });
          await until(() => s.state() === 'ready' && !s.lane.busy());
          expect(one(s).rounds).toHaveLength(2);
          expect(s.order.filter((x) => x === 'directed')).toHaveLength(1);
        },
      );

      describe('until the tab closes', () => {
        type Back = ReturnType<typeof back>;
        const late: Record<string, (s: Shellie, o: Back) => void> = {
          'a turn': (_s, o) => void o.wrote.mockResolvedValue(true),
          'a turn that cannot be told': (_s, o) =>
            void o.wrote.mockResolvedValue(null),
          'a change': (s) => void (s.flags.since = CHANGED),
        };
        const closing = (s: Shellie, o: Back, what: string) =>
          o.closeTabs.mockImplementation(async () => {
            late[what](s, o);
            return undefined;
          });

        it.each(
          (['ready', 'building'] as const).flatMap((row) =>
            Object.keys(late).map((what) => [row, what] as const),
          ),
        )('%s: %s that lands then still counts', async (row, what) => {
          const { s, held } = await taken(row);
          held.on = false;
          goesWell(s);
          const o = back();
          closing(s, o, what);
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: true,
            asWas: false,
          });
          await until(() => s.state() === 'ready' && !s.lane.busy());
          expect(s.order.filter((x) => x === 'directed')).toHaveLength(1);
        });

        it.each<[string, (s: Shellie) => unknown, string]>([
          [
            'another build is going',
            (s) => s.builds.save(aBuild({ id: 'b2', project: 'c2' })),
            'Another build is going on this computer. Hand it back when that is done.',
          ],
          [
            'the bot is back to practising',
            (s) => (s.flags.block = { wait: 'practising', stops: true }),
            'The bot is back to practising, and this build is a real one. Let the bot go live again first.',
          ],
        ])('and the person still has it when %s', async (_, wrong, reason) => {
          const { s } = await taken('ready');
          const before = one(s);
          await wrong(s);
          const o = back();
          closing(s, o, 'a turn');
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: false,
            reason,
          });
          expect(one(s)).toEqual(before);
        });

        it('and the person still has it when the agent left the branch then', async () => {
          const { s } = await taken('ready');
          const before = one(s);
          const o = back();
          o.closeTabs.mockImplementation(async () => {
            s.flags.since = { ...CHANGED, problem: 'shop-api: On main.' };
            return undefined;
          });
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: false,
            reason: 'shop-api: On main.',
          });
          expect(one(s)).toEqual(before);
        });
      });
    });

    describe('is not handed back', () => {
      const OFFLINE =
        'Shellie cannot read the work item now. Try again in a while.';
      it.each<[string, Row, (s: Shellie) => unknown, string]>([
        [
          'on another branch',
          'building',
          (s) =>
            (s.flags.since = {
              ...CHANGED,
              problem: 'shop-api: The worktree is on the branch main.',
            }),
          'shop-api: The worktree is on the branch main.',
        ],
        [
          'when the item is somebody else’s',
          'building',
          () => world.assign('bo@example.com'),
          'The work item is assigned to somebody else now.',
        ],
        [
          'when a stuck one’s item is somebody else’s',
          'stuck',
          () => world.assign('bo@example.com'),
          'The work item is assigned to somebody else now.',
        ],
        [
          'while the tracker is offline',
          'building',
          (s) => (s.flags.offline = true),
          OFFLINE,
        ],
        [
          'while the tracker is offline, as a stuck one',
          'stuck',
          (s) => (s.flags.offline = true),
          OFFLINE,
        ],
        [
          'while another build is going',
          'ready',
          (s) => s.builds.save(aBuild({ id: 'b2', project: 'c2' })),
          'Another build is going on this computer. Hand it back when that is done.',
        ],
      ])('%s', async (_, row, wrong, reason) => {
        const { s } = await taken(row);
        const before = one(s);
        const o = back({ note: 'Go on.' });
        await wrong(s);
        const tags = world.tags();
        expect(await s.lane.handBack('b1', o)).toEqual({ ok: false, reason });
        expect(o.closeTabs).not.toHaveBeenCalled();
        expect(one(s)).toEqual(before);
        expect(world.tags()).toEqual(tags);
      });

      it.each(['building', 'stuck'] as const)(
        'when its tab cannot be closed (%s), and the item is as it was',
        async (row) => {
          const { s } = await taken(row);
          const [before, tags, said] = [
            one(s),
            world.tags().toSorted(),
            world.comments(),
          ];
          const o = back({ note: 'Go on.' });
          o.closeTabs.mockRejectedValue(new Error('It does not stop.'));
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: false,
            reason: 'It does not stop.',
          });
          expect(one(s)).toEqual(before);
          expect(world.tags().toSorted()).toEqual(tags);
          expect(world.comments()).toEqual(said);
          // Nor when nothing happened.
          o.note = null;
          expect(await s.lane.handBack('b1', o)).toMatchObject({ ok: false });
          expect(one(s)).toEqual(before);
        },
      );

      it('when the agent in the tab left the branch before it was gone', async () => {
        const { s } = await taken('stuck');
        const tags = world.tags().toSorted();
        const o = back({ note: 'Go on.' });
        o.closeTabs.mockImplementation(async () => {
          s.flags.since = { ...CHANGED, problem: 'shop-api: On main.' };
          return undefined;
        });
        expect(await s.lane.handBack('b1', o)).toEqual({
          ok: false,
          reason: 'shop-api: On main.',
        });
        expect(personHas(one(s))).not.toBeNull();
        expect(world.tags().toSorted()).toEqual(tags);
      });
    });

    it('two presses on Hand back: one goes, and one agent runs', async () => {
      const { s } = await taken('ready');
      s.flags.since = CHANGED;
      s.order.length = 0;
      const both = await Promise.all([
        s.lane.handBack('b1', back()),
        s.lane.handBack('b1', back()),
      ]);
      expect(both).toEqual([
        { ok: true, asWas: false },
        { ok: false, reason: 'You do not have this build.' },
      ]);
      await until(() => s.state() === 'ready' && !s.lane.busy());
      expect(agents(s)).toEqual(['directed', 'built']);
    });

    it.each([
      ['Hand back first', false],
      ['Keep it first', true],
    ])('Hand back and Keep it at once, %s: one goes', async (_, keepFirst) => {
      const { s } = await taken('ready');
      s.flags.since = CHANGED;
      const acts = [
        () => s.lane.handBack('b1', back()),
        () => s.lane.keep('b1'),
      ];
      const [a, b] = await Promise.all(
        (keepFirst ? acts.toReversed() : acts).map((act) => act()),
      );
      expect(a).toMatchObject({ ok: true });
      expect(b).toEqual({ ok: false, reason: 'You do not have this build.' });
      expect(s.state() === 'taken-over').toBe(keepFirst);
      expect(personHas(one(s))).toBeNull();
      await s.lane.quit();
    });

    it.each(['building', 'stuck', 'ready'] as const)(
      'a restart changes nothing about it (%s), and it can be handed back then',
      async (row) => {
        const k = kept();
        const { s: first } = await taken(row, k);
        const before = one(first);
        await first.lane.quit();
        const s = await shellie(k);
        const [writes, tags] = [world.writes(), world.tags()];
        await s.lane.putRight(P);
        await s.later(60 * MIN);
        expect(one(s)).toEqual(before);
        expect(agents(s)).toEqual([]);
        expect([world.writes(), world.tags()]).toEqual([writes, tags]);
        s.flags.since = CHANGED;
        expect(await s.lane.handBack('b1', back())).toMatchObject({
          ok: true,
        });
        await until(() => s.state() === 'ready' && !s.lane.busy());
      },
    );

    it('a restart does not end it when its item was let go of; it is not handed back then', async () => {
      const k = kept();
      const { s: first } = await taken('building', k);
      await first.lane.quit();
      world.retag(['triaged']);
      const s = await shellie(k);
      await s.lane.putRight(P);
      await s.later();
      expect(personHas(one(s))).not.toBeNull();
      expect(k.tasks).toHaveLength(1);
      expect(await s.lane.handBack('b1', back())).toEqual({
        ok: false,
        reason: 'The work item is no longer held by this build.',
      });
      expect(agents(s)).toEqual([]);
    });

    it('a take over while the items are put right is seen', async () => {
      const k = kept();
      const { s: first } = await at('building', k);
      await first.lane.quit();
      world.retag(['triaged']);
      const s = await shellie(k);
      s.flags.whileReading = () => s.lane.takeOver('b1');
      await s.lane.putRight(P);
      expect(s.state()).toBe('waiting');
      expect(personHas(one(s))).not.toBeNull();
      expect(k.tasks).toHaveLength(1);
    });

    /** A stuck build whose item does not say so yet. */
    const unsaid = async (k = kept()) => {
      const s = await shellie(k);
      s.flags.build = async () => {
        s.flags.offline = true;
        return stuckEnd();
      };
      await s.give();
      await until(() => s.state() === 'stuck' && !s.lane.busy());
      return s;
    };

    it('nor is anything said on the item of a stuck one that is taken over then', async () => {
      const k = kept();
      await (await unsaid(k)).lane.quit();
      const s = await shellie(k);
      s.flags.whileReading = () => s.lane.takeOver('b1');
      await s.lane.putRight(P);
      expect(personHas(one(s))).not.toBeNull();
      expect(world.comments()).toEqual([]);
      expect(isMine()).toBe(true);
    });

    it('nor when its connection is about to go, which waits for the person', async () => {
      const s = await unsaid();
      await s.lane.takeOver('b1');
      s.flags.offline = false;
      expect(await s.lane.whyNotDisconnect(P)).toMatch(
        /stuck on #7 Item 7.*still holds the item/,
      );
      expect(world.comments()).toEqual([]);
      expect(isMine()).toBe(true);
      await s.lane.keep('b1');
      expect(await s.lane.whyNotDisconnect(P)).toBeNull();
    });

    it('a stuck one says so after it went back as it was, also after a restart', async () => {
      const k = kept();
      const first = await unsaid(k);
      await first.lane.takeOver('b1');
      await first.lane.quit();
      const s = await shellie(k);
      await s.lane.putRight(P);
      await s.later();
      expect(world.comments()).toEqual([]);
      expect(await s.lane.handBack('b1', back())).toMatchObject({
        asWas: true,
      });
      await s.later();
      expect(world.comments()).toHaveLength(1);
      expect(isMine()).toBe(false);
    });

    describe('the lane during a hand back', () => {
      const LANE_ASK = {
        project: P,
        bot,
        model: 'claude-code:haiku',
        practising: false,
      };
      const pull = {
        id: 5,
        url: 'https://example.com/pr/5',
        repositoryId: 'r',
        repo: 'web',
        status: 'active' as const,
        isDraft: false,
        project: 'Shop',
      };
      /** What tries to begin; it gives whether that went on. */
      const others: Record<string, (s: Shellie) => Promise<unknown>> = {
        'the bot itself': async (s) => {
          expect(s.lane.builder.free(LANE_ASK)).toBe(false);
          await s.give({ id: 'b2', runId: 'r2' }).catch(() => undefined);
          expect(s.builds.get('b2')).toBeNull();
        },
        'Try again': async (s) => {
          expect(await s.lane.tryAgain('b2')).toEqual({
            ok: false,
            reason: 'Another build is going on this computer.',
          });
          expect(s.state('b2')).toBe('ready');
        },
        'a comments round': async (s) => {
          await s.later(11 * MIN);
          expect(s.state('b2')).toBe('opened');
        },
      };
      const prepare = async (s: Shellie, who: string) => {
        if (who === 'Try again')
          await s.builds.save(
            aBuild({
              id: 'b2',
              project: P,
              state: 'ready',
              practising: true,
              item: one(s).item,
            }),
          );
        if (who !== 'a comments round') return;
        const task = testTask({ id: 't-b2', worktreePath: root });
        task.botBuild = 'b2';
        s.k.tasks.push(task);
        await s.builds.save(
          aBuild({
            id: 'b2',
            project: P,
            state: 'opened',
            taskId: 't-b2',
            pulls: [pull],
          }),
        );
        s.flags.answers = new Date(s.k.now - 60 * MIN).toISOString();
        s.flags.pulls.asks.mockResolvedValue({
          status: 'active',
          asks: [
            {
              id: 'a',
              at: new Date(s.k.now - 20 * MIN).toISOString(),
              text: 'Why?',
              file: null,
              line: null,
              thread: null,
              earlier: [],
            },
          ],
        });
      };

      it.each(Object.keys(others))(
        'is not given to %s, and the hand back goes through',
        async (who) => {
          const { s } = await taken('stuck');
          await prepare(s, who);
          goesWell(s);
          const o = back({ note: 'Go on.' });
          o.closeTabs.mockImplementation(async () => {
            await others[who](s);
            return undefined;
          });
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: true,
            asWas: false,
          });
          await until(() => s.state() === 'ready');
          expect(s.order.filter((x) => x === 'directed')).toHaveLength(1);
          await s.lane.quit();
        },
      );

      it.each([true, false])(
        'is free again after one that was refused (tab closed: %s)',
        async (closes) => {
          const { s } = await taken('stuck');
          const o = back({ note: 'Go on.' });
          if (closes) world.assign('bo@example.com');
          else o.closeTabs.mockRejectedValue(new Error('It does not stop.'));
          expect(await s.lane.handBack('b1', o)).toMatchObject({ ok: false });
          expect(s.lane.builder.free(LANE_ASK)).toBe(true);
        },
      );

      it('is not taken from a Try again that is under way', async () => {
        const { s } = await taken('stuck');
        await prepare(s, 'Try again');
        let go: () => void = () => undefined;
        const reopen = s.builds.reopen.bind(s.builds);
        const seen = vi
          .spyOn(s.builds, 'reopen')
          .mockImplementationOnce(async (...a) => {
            await new Promise<void>((r) => (go = r));
            return reopen(...a);
          });
        const again = s.lane.tryAgain('b2');
        await until(() => seen.mock.calls.length === 1);
        const o = back({ note: 'Go on.' });
        const refused = s.lane.handBack('b1', o);
        await refused.finally(go);
        expect(await refused).toMatchObject({ ok: false });
        expect(o.closeTabs).not.toHaveBeenCalled();
        expect(await again).toEqual({ ok: true });
        await s.lane.quit();
      });
    });

    describe('while the bot is back to practising', () => {
      it.each(['stuck', 'ready'] as const)(
        'a real one that was %s is not handed back',
        async (row) => {
          const { s } = await taken(row);
          const [before, tags] = [one(s), world.tags()];
          s.flags.block = { wait: 'practising', stops: true };
          const o = back({ note: 'Go on.' });
          expect(await s.lane.handBack('b1', o)).toEqual({
            ok: false,
            reason:
              'The bot is back to practising, and this build is a real one. Let the bot go live again first.',
          });
          expect(o.closeTabs).not.toHaveBeenCalled();
          expect(one(s)).toEqual(before);
          expect(world.tags()).toEqual(tags);
        },
      );

      it.each<[Row, string | null]>([
        ['building', 'Go on.'],
        ['building', null],
        ['stuck', null],
        ['ready', null],
      ])('%s with the note %s is', async (row, note) => {
        const { s } = await taken(row);
        s.flags.block = { wait: 'practising', stops: true };
        expect(await s.lane.handBack('b1', back({ note }))).toEqual({
          ok: true,
          asWas: note === null,
        });
        expect(personHas(one(s))).toBeNull();
      });
    });

    it('what an older Shellie made of it does not let the bot go on', async () => {
      const { s } = await taken('building');
      await s.builds.save({ ...one(s), waitsFor: 'restart', reason: null });
      const ran = agents(s);
      await s.later();
      expect(agents(s)).toEqual(ran);
    });

    it('says nothing on the item that it still had to say, until it is handed back', async () => {
      const s = await shellie();
      s.flags.build = async () => {
        s.flags.offline = true;
        return stuckEnd();
      };
      await s.give();
      await until(() => s.state() === 'stuck' && !s.lane.busy());
      await s.lane.takeOver('b1');
      s.flags.offline = false;
      await s.later(20 * MIN);
      expect(world.comments()).toEqual([]);
      await s.lane.handBack('b1', back());
      await s.later(6 * MIN);
      expect(world.comments()).toHaveLength(1);
      expect(isMine()).toBe(false);
    });

    it('Keep it and Let it go end it with nobody having it', async () => {
      for (const act of ['keep', 'letGo'] as const) {
        world.retag(CLEAR);
        fs.rmSync(path.join(root, 'bots'), { recursive: true, force: true });
        const { s } = await taken('building');
        expect(await s.lane[act]('b1')).toMatchObject({ ok: true });
        expect(s.state()).toBe(act === 'keep' ? 'taken-over' : 'let-go');
        expect([personHas(one(s)), owesDirection(one(s))]).toEqual([
          null,
          null,
        ]);
        expect(isMine()).toBe(false);
        await s.lane.quit();
      }
    });

    it.each(['building', 'ready'] as const)(
      'a discard ends it, also one that a quit cut off (%s)',
      async (row) => {
        const { s } = await taken(row);
        const tell = await s.lane.discarding('t-b1');
        // It did not go through: the person still has it.
        tell(false);
        await until(() => one(s).discarded === undefined);
        expect(personHas(one(s))).not.toBeNull();
        await s.lane.discarding('t-b1');
        s.k.tasks = [];
        const two = await shellie(s.k);
        await two.later();
        await until(() => two.state() === 'let-go');
        expect(personHas(one(two))).toBeNull();
        expect(world.tags()).toContain('implementer-check-failed');
      },
    );

    it.each(['building', 'ready'] as const)(
      'is not opened, stopped, gone on with or tried again meanwhile (%s)',
      async (row) => {
        const { s } = await taken(row);
        const before = one(s);
        for (const act of [
          'openPulls',
          'goOn',
          'tryAgain',
          'stopBuild',
        ] as const)
          expect(await s.lane[act]('b1'), act).toEqual({
            ok: false,
            reason: HAS_IT,
          });
        expect(one(s)).toEqual(before);
        expect(s.openAll).not.toHaveBeenCalled();
      },
    );

    it('is forgotten after an hour of nothing, until somebody does something', async () => {
      const { s } = await taken('ready');
      expect(s.lane.state().forgotten).toEqual([]);
      await s.later(59 * MIN);
      expect(s.lane.state().forgotten).toEqual([]);
      s.changed.mockClear();
      await s.later();
      expect(s.lane.state().forgotten).toEqual(['b1']);
      expect(s.changed).toHaveBeenCalled();
      s.flags.active = s.k.now;
      expect(s.lane.state().forgotten).toEqual([]);
      await s.later(60 * MIN);
      expect(s.lane.state().forgotten).toEqual(['b1']);
      await s.lane.keep('b1');
      expect(s.lane.state().forgotten).toEqual([]);
    });
  });
});
