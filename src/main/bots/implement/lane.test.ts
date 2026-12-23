import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { BotPage } from '../../../shared/bots';
import type { Task } from '../../../shared/types';
import { aBuild, aCheck, aDone, aReview } from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import {
  trackedItem,
  TRACKERS,
  type TrackedItem,
} from '../../test-helpers/trackedItem';
import { tokenRoom } from '../ceiling';
import type { BuildBlock } from '../scheduler';
import { BuildStore } from './BuildStore';
import { handOver, putRight } from './handOver';
import { isOurs, markOf, type ItemDeps } from './item';
import { createLane, type LaneDeps } from './lane';
import type { AgentEnd, Heard, PipelineSteps } from './pipeline';

const P = 'c1';
const ME = 'an@example.com';
const CLEAR = ['triaged', 'size-s', 'risk-low', 'implementer-clear'];
const bot = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
} as BotPage;
const MIN = 60_000;

const until = (seen: () => unknown) =>
  vi.waitFor(() => expect(seen()).toBeTruthy(), {
    timeout: 10_000,
    interval: 5,
  });

describe.each(TRACKERS)('the lane, on %s', (name) => {
  let world: TrackedItem;
  let root: string;
  beforeEach(async () => {
    world = await trackedItem(name);
    world.retag(CLEAR);
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-lane-')),
    );
  });
  afterEach(async () => {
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
    now: Date.parse('2026-12-23T09:00:00Z'),
  });
  type Kept = ReturnType<typeof kept>;

  const shellie = async (
    k: Kept = kept(),
    o: { limit?: number; steps?: Partial<PipelineSteps> } = {},
  ) => {
    const now = () => k.now;
    const builds = new BuildStore(root, now);
    await builds.load();
    const flags = {
      block: null as BuildBlock | null,
      offline: false,
      setupFails: false,
      blank: true,
      allowed: true,
      /** What the builder does; by default it reports at once. */
      build: async (_h: Heard, _s: AbortSignal): Promise<AgentEnd> => ({
        end: 'report',
        text: JSON.stringify(aDone()),
      }),
      review: aReview(),
    };
    const order: string[] = [];
    const events: Record<string, unknown>[] = [];
    const billable = vi.fn(async () => undefined);
    const removeTask = vi.fn(async (t: Task) => {
      order.push('task removed');
      if (!flags.blank) return false;
      k.tasks = k.tasks.filter((x) => x.id !== t.id);
      return true;
    });
    const tracker = () => {
      if (flags.offline) throw new Error('no network');
      return world.computer().tracker;
    };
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
      build: (_b, _a, heard, signal) => flags.build(heard, signal),
      check: async () => [aCheck({ what: 'clean' }), aCheck()],
      unchanged: async () => true,
      reviewWorld: async () => ({
        changedFiles: { 'shop-api': ['src/basket.ts'] },
        trackedFiles: { 'shop-api': new Set(['src/basket.ts']) },
        worktrees: { 'shop-api': '/wt' },
      }),
      review: async () => ({
        end: 'report',
        text: JSON.stringify(flags.review),
      }),
      ...o.steps,
    };
    const timers: { ms: number; fn: () => Promise<void> }[] = [];
    const room = (b: Pick<Build, 'project' | 'bot'>) =>
      tokenRoom(o.limit ?? 1000, builds.tokensToday(b.bot, b.project));
    const openAll = vi.fn();
    const lane = createLane({
      builds,
      steps,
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
      } as unknown as LaneDeps['services'],
      tasks: () => k.tasks,
      repos: () => [],
      projects: () => [P],
      removeTask,
      setupAgain: async () => undefined,
      item,
      putRight: async (project) => {
        order.push('put right');
        return putRight(
          {
            ...((await item()) as unknown as ItemDeps),
            tracker: tracker(),
            store: { runs: () => [] },
            now,
            builder: lane.builder,
          } as Parameters<typeof putRight>[0],
          project,
        );
      },
      blocked: async () => flags.block,
      modelOf: () => 'claude-code:haiku',
      mayBuild: () => flags.allowed,
      room,
      usage: { setBillable: billable },
      root: path.join(root, 'builds'),
      event: (_n, props) => events.push(props),
      changed: () => undefined,
      now,
      every: (ms, fn) => {
        const t = { ms, fn };
        timers.push(t);
        return () => {
          if (timers.includes(t)) timers.splice(timers.indexOf(t), 1);
        };
      },
    });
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
      billable,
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
  const isMine = () => isOurs(world.tags(), markOf('r1'));

  it('takes a build from the hand-over to ready, and counts its steps without names', async () => {
    const s = await shellie();
    expect(await s.give()).toHaveProperty('build');
    await until(() => s.state() === 'ready' && !s.lane.busy());
    expect(isMine()).toBe(true);
    expect(s.lane.current()).toBeNull();
    expect(s.events.map((e) => [e.step, e.outcome])).toEqual([
      ['task', 'ok'],
      ['build', 'done'],
      ['check', 'ok'],
      ['review', 'ok'],
    ]);
    expect(JSON.stringify(s.events)).not.toMatch(/Item 7|shop-api|c1/);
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
    expect(s.lane.working('t-b1')).toBe(true);
    await s.lane.quit();
  });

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

  it('Take over stops the agent, leaves the task and gives the session to go on in', async () => {
    const s = await shellie();
    const agent = endless(s);
    await s.give();
    await until(() => agent.calls === 1);
    expect(await s.lane.takeOver('b1')).toEqual({
      ok: true,
      taskId: 't-b1',
      session: 's1',
    });
    expect(agent.ended).toBe(1);
    expect(s.state()).toBe('taken-over');
    expect(isMine()).toBe(false);
    expect(s.k.tasks).toHaveLength(1);
    expect(s.lane.working('t-b1')).toBe(false);
    expect(await s.lane.takeOver('b1')).toMatchObject({ ok: false });
  });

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
      return false;
    });
    expect(await s.lane.letGo('b1')).toEqual({ ok: true, taskStays: true });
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
    expect(world.tags()).toContain('implementer-check-failed');
    expect(isMine()).toBe(false);
    expect(world.comments()).toEqual([]);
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
    expect(isMine()).toBe(false);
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
    });
  });
});
