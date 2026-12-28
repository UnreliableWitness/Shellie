import { lookKey } from '../../../shared/botLook';
import { writeAzureConfig } from '../../brain/azure/config';
import { keepUse } from '../../brain/ways/store';
import { beforeReview, TIDY_WAY } from '../../brain/ways/beforeReview';
import { GitClient } from '../../services/GitClient';
import { makeRepo } from '../../test-helpers/gitRepo';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import {
  botsOf,
  buildLimitOf,
  type BotPage,
  type BotsAll,
} from '../../../shared/bots';
import type { BuildLiveChange } from '../../../shared/buildLive';
import {
  BUILD_REFUSALS,
  FOLLOW_MS,
  type BotWork,
  NEW_CONVERSATION,
} from '../../../shared/buildView';
import type { Connection, Repo, Workspace } from '../../../shared/types';
import { aBuild, aRound, aSteer } from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import { BUILDS_SHOWN, createBuildHandlers } from './buildHandlers';
import { inWindow } from '../../ipc/callingWindow';
import type { Lane, LaneState } from './lane';

const P = 'c1';
const WT = '/home/robin/tasks/7/shop-api';
const TASK = testTask({ id: 't1', worktreePath: WT, status: 'ready' });
const page = (id: string, kind: BotPage['kind']) => ({ id, kind }) as BotPage;

let builds: Build[];
let state: LaneState;
let all: BotsAll;
let clock: number;
let order: string[];
let works: BotWork[];
let lines: BuildLiveChange[];
let botsDir: string;
let logs: Record<string, string>;
let lane: Record<
  (typeof ACTS)[number] | 'stopBuild' | 'handBack' | 'keep' | 'tabOpened',
  ReturnType<typeof vi.fn>
>;

const make = (over: Partial<Parameters<typeof createBuildHandlers>[0]> = {}) =>
  createBuildHandlers({
    builds: {
      all: () => builds,
      usedToday: () => ({ tokens: 1_900_000, eur: 3 }),
    },
    lane: () =>
      ({
        ...lane,
        all: (project: string) => builds.filter((b) => b.project === project),
        current: () => state.current,
        state: () => state,
        busy: () => state.going,
        whyNoOpencode: () => null,
        tick: async () => undefined,
      }) as unknown as Lane,
    tasks: () => [TASK],
    repos: () => [
      { id: TASK.repoId, name: 'shop-api', path: '/src/shop-api' } as Repo,
    ],
    folders: () => [{ path: '/home/robin', as: '~' }],
    sessionExists: (_agent, id) => id === 'kept',
    openClaude: async (_task, session) => {
      order.push(`tab ${session}`);
      return { id: 'tab1', kind: 'claude', label: 'Claude Code' };
    },
    openOpencode: async (_task, session, model) => {
      order.push(`opencode tab ${session} ${model}`);
      return { id: 'tab2', kind: 'opencode', label: 'OpenCode' };
    },
    work: (w) => works.push(w),
    buildLive: (c) => lines.push(c),
    botsDir,
    git: { run: async () => '' },
    brainOf: () => null,
    runLog: async (_p, id) =>
      logs[id] === undefined
        ? null
        : { log: logs[id], truncated: false, output: null, outFiles: [] },
    projects: () => [P],
    settingsOf: (project) => botsOf(all, project),
    connectionOf: (project) => {
      if (project !== P)
        throw new Error('The project is not in Shellie any more');
      return { id: P, project: 'Shop' } as Connection;
    },
    connection: () => ({ id: P, project: 'Shop' }) as Connection,
    canShow: async (project) => project === P,
    botsOf: async () => [
      page('implementer', 'implementer'),
      page('triage', 'triage'),
    ],
    update: async (project, fn) => {
      all = { projects: { [project]: fn(botsOf(all, project)) } };
    },
    changed: () => undefined,
    now: () => clock,
    ...over,
  });

/** The build is there, and holds the lane when its state says so. */
const given = (over: Partial<Build>, going = false) => {
  const b = aBuild({ project: P, ...over });
  builds = [b];
  const holds = b.state === 'running' || b.state === 'waiting';
  state = { ...state, current: holds ? b : null, going };
  return b;
};
const using = (tool: string, input: object) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name: tool, input }] },
  });

beforeEach(() => {
  builds = [];
  state = {
    current: null,
    going: false,
    wait: null,
    standsStill: false,
    unreadable: [],
    owed: [],
    resting: [],
    forgotten: [],
  };
  all = { projects: {} };
  clock = 0;
  order = [];
  works = [];
  lines = [];
  logs = {};
  botsDir = mkdtempSync(path.join(tmpdir(), 'shellie-handlers-'));
  const ok = async () => ({ ok: true });
  lane = {
    openPulls: vi.fn(ok),
    takeOver: vi.fn(async () => {
      order.push('agent ended');
      return { ok: true, taskId: 't1', session: 'kept' };
    }),
    keep: vi.fn(async () => ({ ok: true, taskId: 't1', session: null })),
    handBack: vi.fn(async () => ({ ok: true, asWas: false })),
    stop: vi.fn(ok),
    stopBuild: vi.fn(ok),
    tryAgain: vi.fn(ok),
    letGo: vi.fn(async () => ({ ok: true, taskStays: false })),
    goOn: vi.fn(ok),
    tabOpened: vi.fn(async () => undefined),
  };
});

const ACTS = [
  'openPulls',
  'takeOver',
  'stop',
  'tryAgain',
  'letGo',
  'goOn',
] as const;

describe('what a person asks of a build', () => {
  it.each(ACTS)(
    '%s is refused in words when nothing is built, and before the bots have started',
    async (act) => {
      given({});
      const off = make({ builds: undefined, lane: () => null });
      expect(await off.handlers[`build:${act}`](P, 'b1')).toEqual({
        ok: false,
        reason: BUILD_REFUSALS.off,
      });
      const early = make({ lane: () => null });
      expect(await early.handlers[`build:${act}`](P, 'b1')).toMatchObject({
        ok: false,
        reason: expect.stringContaining('not started'),
      });
    },
  );

  it.each(ACTS)('%s knows its project and its build', async (act) => {
    given({ project: 'c2' });
    const { handlers } = make();
    // The task is to be had back also without the project's connection.
    if (act === 'takeOver' || act === 'letGo')
      expect(await handlers[`build:${act}`]('c2', 'b1')).toMatchObject({
        ok: true,
      });
    else
      await expect(handlers[`build:${act}`]('c2', 'b1')).rejects.toThrow(
        'not in Shellie',
      );
    expect(await handlers[`build:${act}`](P, 'b1')).toEqual({
      ok: false,
      reason: BUILD_REFUSALS.gone,
    });
  });

  it('goes to the lane exactly when the page offers it', async () => {
    const states: [Partial<Build>, boolean][] = [
      [{ state: 'running' }, true],
      [{ state: 'waiting', waitsFor: 'limit' }, false],
      [{ state: 'ready' }, false],
      [{ state: 'stuck' }, false],
      [{ state: 'failed' }, false],
      [{ state: 'let-go' }, false],
    ];
    const { handlers, viewsOf } = make();
    for (const [b, going] of states) {
      given(b, going);
      const [v] = viewsOf(P);
      const can = {
        openPulls: v.canOpenPulls,
        takeOver: v.canTakeOver,
        stop: v.canStop,
        tryAgain: v.canTryAgain,
        letGo: v.canLetGo,
        goOn: v.canGoOn,
      };
      for (const act of ACTS) {
        const asked = lane[act === 'stop' ? 'stopBuild' : act];
        asked.mockClear();
        const r = await handlers[`build:${act}`](P, 'b1');
        expect(r.ok, `${b.state} ${act}`).toBe(can[act]);
        expect(asked).toHaveBeenCalledTimes(can[act] ? 1 : 0);
      }
    }
  });

  it('does not go on with a build whose task is gone, and says what to do', async () => {
    const { handlers, viewsOf } = make({ tasks: () => [] });
    const no = {
      ok: false,
      reason:
        'Its task is gone. Let it go, and the bot can take the item again.',
    };
    for (const state of ['ready', 'stuck'] as const) {
      given({ state, step: state === 'ready' ? 'pull-request' : 'build' });
      expect(await handlers['build:tryAgain'](P, 'b1')).toEqual(no);
      expect(viewsOf(P)[0]).toMatchObject({
        canTryAgain: false,
        canLetGo: true,
      });
    }
    given({ state: 'waiting', waitsFor: 'person' });
    expect(await handlers['build:goOn'](P, 'b1')).toEqual(no);
    expect(lane.tryAgain).not.toHaveBeenCalled();
    expect(lane.goOn).not.toHaveBeenCalled();
    // One that never got past making its task makes a new one.
    given({ state: 'failed', step: 'task', taskId: null });
    expect(await handlers['build:tryAgain'](P, 'b1')).toEqual({ ok: true });
  });

  it('opens nothing twice: a press after the first gets what that one opened', async () => {
    given({
      state: 'opened',
      pulls: [
        {
          id: 5,
          url: 'https://example.com/5',
          repositoryId: 'r',
          project: 'Shop',
          repo: 'shop-api',
          status: 'active',
          isDraft: false,
        },
      ],
    });
    expect(await make().handlers['build:openPulls'](P, 'b1')).toEqual({
      ok: true,
      pulls: [
        {
          id: 5,
          url: 'https://example.com/5',
          repo: 'shop-api',
          status: 'active',
          how: 'opened',
        },
      ],
    });
  });

  it('a second Stop is fine, and does not ask the lane', async () => {
    given({ state: 'waiting', waitsFor: 'person' });
    expect(await make().handlers['build:stop'](P, 'b1')).toEqual({ ok: true });
    expect(lane.stopBuild).not.toHaveBeenCalled();
  });

  it('hides a repository’s own folder and that of its tasks, also of a build without a task', async () => {
    const at = 'D:\\work\\shop-api';
    given({
      state: 'failed',
      taskId: null,
      reason: `${at}\\a.ts, d:/WORK/shop-api.worktrees/7-x/b.ts and D:\\work\\shop-api-2`,
    });
    const m = make({
      tasks: () => [],
      repos: () => [{ id: 'r', name: 'shop-api', path: at } as Repo],
    });
    expect(m.viewsOf(P)[0].reason).toBe(
      'shop-api\\a.ts, Shellie’s task folders/7-x/b.ts and D:\\work\\shop-api-2',
    );
  });

  it('gives a refusal of the lane without the folders in it', async () => {
    given({ state: 'ready' });
    lane.openPulls.mockResolvedValue({
      ok: false,
      reason: `Git could not say what changed in ${WT}.`,
      leak: true,
    });
    expect(await make().handlers['build:openPulls'](P, 'b1')).toEqual({
      ok: false,
      reason: 'Git could not say what changed in shop-api.',
      leak: true,
    });
  });
});

describe('Take over', () => {
  it('opens OpenCode in the session of a build that ran with it, else a new one', async () => {
    given({
      state: 'stuck',
      agent: 'opencode',
      model: 'lab/m1',
      taskId: TASK.id,
    });
    const m = make();
    expect(await m.handlers['build:takeOver'](P, 'b1')).toMatchObject({
      terminalId: 'tab2',
      goesOn: true,
    });
    const gone = make({ sessionExists: () => false });
    expect(await gone.handlers['build:takeOver'](P, 'b1')).toMatchObject({
      goesOn: false,
    });
    expect(order.filter((x) => x.includes('tab'))).toEqual([
      'opencode tab kept lab/m1',
      'opencode tab null lab/m1',
    ]);
  });

  it('looks for the bot’s conversation only for a tab note that is shown, with the build’s own agent', () => {
    const asked: string[] = [];
    const m = make({
      sessionExists: (agent, id) => {
        asked.push(`${agent} ${id}`);
        return true;
      },
    });
    const at = (id: string, over: Partial<Build>) =>
      aBuild({ id, project: P, rounds: [aRound({ session: id })], ...over });
    builds = [
      at('s1', { state: 'opened' }),
      at('s2', { state: 'opened', agent: 'opencode', model: 'lab/m1' }),
      at('s3', { state: 'failed' }),
    ];
    expect(m.viewsOf(P).map((v) => v.tabNote)).toEqual([null, null, null]);
    expect(asked).toEqual([]);
    builds = [
      at('s4', { state: 'stuck', agent: 'claude' }),
      at('s5', { state: 'stuck', agent: 'opencode', model: 'lab/m1' }),
    ];
    m.viewsOf(P);
    expect(asked).toEqual(['claude s4', 'opencode s5']);
  });

  it('opens the tab after the agent ended, in its session', async () => {
    given({ state: 'running' }, true);
    expect(await make().handlers['build:takeOver'](P, 'b1')).toEqual({
      ok: true,
      taskId: 't1',
      terminalId: 'tab1',
      goesOn: true,
      tabError: null,
    });
    expect(order).toEqual(['agent ended', 'tab kept']);
  });

  const takenOver = (session = 'kept') =>
    given({ state: 'taken-over', taskId: 't1', rounds: [aRound({ session })] });

  it('pressed again shows the tab, from the record', async () => {
    takenOver();
    const m = make();
    expect(m.viewsOf(P)[0]).toMatchObject({
      canTakeOver: false,
      canOpenTab: true,
    });
    expect(await m.handlers['build:takeOver'](P, 'b1')).toEqual({
      ok: true,
      taskId: 't1',
      terminalId: 'tab1',
      goesOn: true,
      tabError: null,
    });
    expect(order).toEqual(['tab kept']);
    expect(lane.takeOver).not.toHaveBeenCalled();
  });

  it('pressed again without that session shows the tab the task has', async () => {
    takenOver('lost');
    const tab = { id: 'tab9', kind: 'claude' as const, label: 'Claude Code' };
    const m = make({ tasks: () => [{ ...TASK, terminals: [tab] }] });
    expect(await m.handlers['build:takeOver'](P, 'b1')).toMatchObject({
      terminalId: 'tab9',
      goesOn: true,
    });
    expect(order).toEqual([]);
    expect(await make().handlers['build:takeOver'](P, 'b1')).toMatchObject({
      terminalId: 'tab1',
    });
  });

  it('is refused once the task is gone', async () => {
    takenOver();
    expect(
      await make({ tasks: () => [] }).handlers['build:takeOver'](P, 'b1'),
    ).toEqual({ ok: false, reason: 'Its task is gone.' });
  });

  it('pressed twice at once opens one tab', async () => {
    given({ state: 'running' }, true);
    const { handlers } = make();
    const [a, b] = await Promise.all([
      handlers['build:takeOver'](P, 'b1'),
      handlers['build:takeOver'](P, 'b1'),
    ]);
    expect(a).toMatchObject({ ok: true, terminalId: 'tab1' });
    expect(b).toEqual(a);
    expect(order).toEqual(['agent ended', 'tab kept']);
  });

  it('opens the tab too when somebody else ended the build as taken over meanwhile', async () => {
    given({ state: 'ready' });
    lane.takeOver.mockImplementation(async () => {
      takenOver();
      return { ok: false, reason: 'This build has ended.' };
    });
    expect(await make().handlers['build:takeOver'](P, 'b1')).toMatchObject({
      ok: true,
      goesOn: true,
    });
  });

  it('is not possible while the bot still makes the task: then it can only be kept', async () => {
    given({ state: 'running', step: 'task' }, true);
    const { handlers } = make();
    expect(await handlers['build:takeOver'](P, 'b1')).toEqual({
      ok: false,
      reason: 'The bot is still making this task. You can keep it.',
    });
    expect(lane.takeOver).not.toHaveBeenCalled();
    expect(await handlers['build:keep'](P, 'b1')).toMatchObject({
      ok: true,
      goesOn: false,
    });
    expect(lane.keep).toHaveBeenCalledWith('b1');
  });

  it('is kept at once when no page can show the build, and only then', async () => {
    const taken = { ok: true, taskId: 't1', terminalId: 'tab1' };
    const no = { ok: false, reason: BUILD_REFUSALS.notTaken };
    // Its project is not in Shellie any more.
    given({ project: 'c2', state: 'running' }, true);
    expect(await make().handlers['build:keep']('c2', 'b1')).toMatchObject(
      taken,
    );
    // It is, and cannot be read.
    given({ state: 'stuck' });
    const unread = make({ canShow: async () => false });
    expect(await unread.handlers['build:keep'](P, 'b1')).toMatchObject(taken);
    expect(lane.keep).toHaveBeenCalledTimes(2);
    // A press from before a hand back, on a build that goes on.
    given({ state: 'running' }, true);
    expect(await make().handlers['build:keep'](P, 'b1')).toEqual(no);
    expect(lane.keep).toHaveBeenCalledTimes(2);
  });

  it('is not kept without a page either when it has no task, or is over', async () => {
    const canShow = async () => false;
    given({ state: 'stuck' });
    expect(
      await make({ canShow, tasks: () => [] }).handlers['build:keep'](P, 'b1'),
    ).toMatchObject({ ok: false });
    for (const state of ['failed', 'let-go', 'opened'] as const) {
      given({ state });
      expect(
        await make({ canShow }).handlers['build:keep'](P, 'b1'),
      ).toMatchObject({ ok: false });
    }
    expect(lane.keep).not.toHaveBeenCalled();
  });

  it('opens a new conversation when that session is gone', async () => {
    given({ state: 'stuck' });
    lane.takeOver.mockResolvedValue({
      ok: true,
      taskId: 't1',
      session: 'lost',
    });
    expect(await make().handlers['build:takeOver'](P, 'b1')).toMatchObject({
      ok: true,
      goesOn: false,
      terminalId: 'tab1',
    });
    expect(order).toEqual(['tab null']);
  });

  it('is done also when the tab does not open, and says why', async () => {
    given({ state: 'stuck' });
    const { handlers } = make({
      openClaude: async () => {
        throw new Error(`No folder ${WT}`);
      },
    });
    expect(await handlers['build:takeOver'](P, 'b1')).toMatchObject({
      ok: true,
      taskId: 't1',
      terminalId: null,
      tabError: 'No folder shop-api',
    });
  });
});

describe('a build a person has', () => {
  const FROM = '2026-12-27T14:20:00.000Z';
  const steer = aSteer({
    from: FROM,
    was: { state: 'ready', waitsFor: null, reason: null },
  });
  const had = (over: Partial<Build> = {}) =>
    given({
      state: 'ready',
      taskId: 't1',
      rounds: [aRound({ session: 'kept' })],
      steers: [steer],
      ...over,
    });
  const NO_MORE = { ok: false, reason: 'You do not have this build.' };

  it('goes back with the trimmed note, and looks what was written and closes the tab when the lane says so', async () => {
    had();
    const { handlers } = make({
      wroteSince: async (...a) => {
        order.push(`wrote ${a.join(' ')}`);
        return false;
      },
      closeAgentTab: async (...a) => void order.push(`closed ${a.join(' ')}`),
    });
    lane.handBack.mockImplementation(async (_id, o) => {
      order.push('lane');
      expect(await o.wrote()).toBe(false);
      await o.closeTabs();
      expect(await o.wrote()).toBe(false);
      return { ok: true, asWas: true };
    });
    expect(await handlers['build:handBack'](P, 'b1', '  Use it. \n')).toEqual({
      ok: true,
      asWas: true,
    });
    expect(lane.handBack).toHaveBeenCalledWith('b1', {
      note: 'Use it.',
      wrote: expect.any(Function),
      closeTabs: expect.any(Function),
    });
    const looked = `wrote t1 kept ${Date.parse(FROM)}`;
    expect(order).toEqual(['lane', looked, 'closed t1 kept ', looked]);
    await handlers['build:handBack'](P, 'b1', ' \n ');
    expect(lane.handBack.mock.lastCall?.[1].note).toBeNull();
  });

  describe('without a conversation of the bot to go on in', () => {
    /** A tab of the person's own, and the one Take over opened. */
    const TABS = [
      { id: 'mine', kind: 'claude' as const, label: 'Claude Code' },
      { id: 'its', kind: 'claude' as const, label: 'Claude Code' },
      { id: 'mine2', kind: 'claude' as const, label: 'Claude Code' },
    ];
    const own = aSteer({ from: FROM, tabs: [{ id: 'its', own: true }] });
    const withTabs = (over: Parameters<typeof make>[0] = {}) =>
      make({ tasks: () => [{ ...TASK, terminals: TABS }], ...over });

    it('the tab that Take over opens is remembered as one of its own', async () => {
      given({ state: 'running', rounds: [] }, true);
      lane.takeOver.mockImplementation(async () => {
        had({ rounds: [] });
        return { ok: true, taskId: 't1', session: null };
      });
      const { handlers } = make();
      expect(await handlers['build:takeOver'](P, 'b1')).toMatchObject({
        terminalId: 'tab1',
        goesOn: false,
      });
      expect(lane.tabOpened).toHaveBeenCalledWith('b1', {
        id: 'tab1',
        own: true,
      });
    });

    it('shows that tab again, never one of the person’s, and opens another when it is closed', async () => {
      had({ rounds: [], steers: [own] });
      lane.takeOver.mockResolvedValue({
        ok: true,
        taskId: 't1',
        session: null,
      });
      expect(
        await withTabs().handlers['build:takeOver'](P, 'b1'),
      ).toMatchObject({ terminalId: 'its', goesOn: true });
      const closed = [{ ...TASK, terminals: [TABS[0]!] }];
      expect(
        await withTabs({ tasks: () => closed }).handlers['build:takeOver'](
          P,
          'b1',
        ),
      ).toMatchObject({ terminalId: 'tab1', goesOn: false });
      expect(order).toEqual(['tab null']);
    });

    it.each([
      ['there never was one', [], null],
      ['it is gone', [aRound({ session: 'lost' })], 'lost'],
    ])(
      'its tab is closed, seen to work, and never taken for untouched: %s',
      async (_, rounds, session) => {
        had({ rounds, steers: [own] });
        const closeAgentTab = vi.fn(async () => undefined);
        const working = new Set(['mine', 'mine2']);
        const { handlers, viewsOf } = withTabs({
          closeAgentTab,
          wroteSince: async () => false,
          tabWorking: (id) => working.has(id),
        });
        expect(viewsOf(P)[0]).toMatchObject({
          tabNote: NEW_CONVERSATION,
          has: { working: false },
        });
        working.add('its');
        expect(viewsOf(P)[0]?.has?.working).toBe(true);
        lane.handBack.mockImplementation(async (_id, o) => {
          expect(await o.wrote()).toBeNull();
          await o.closeTabs();
          return { ok: true, asWas: false };
        });
        expect(await handlers['build:handBack'](P, 'b1', '')).toMatchObject({
          ok: true,
        });
        expect(closeAgentTab).toHaveBeenCalledExactlyOnceWith('t1', session, [
          'its',
        ]);
      },
    );
  });

  it('refuses a note that is too long, before anything is asked', async () => {
    had();
    const { handlers } = make();
    expect(await handlers['build:handBack'](P, 'b1', 'x'.repeat(2001))).toEqual(
      { ok: false, reason: 'Keep the note under 2000 characters.' },
    );
    expect(lane.handBack).not.toHaveBeenCalled();
    expect(
      await handlers['build:handBack'](P, 'b1', ` ${'x'.repeat(2000)} `),
    ).toMatchObject({ ok: true });
  });

  it('cannot tell what was written without a session, or when looking fails', async () => {
    const { handlers } = make({
      wroteSince: async () => {
        throw new Error('locked');
      },
    });
    had();
    await handlers['build:handBack'](P, 'b1', '');
    expect(await lane.handBack.mock.lastCall?.[1].wrote()).toBeNull();
    had({ rounds: [] });
    await handlers['build:handBack'](P, 'b1', '');
    expect(await lane.handBack.mock.lastCall?.[1].wrote()).toBeNull();
  });

  it('pressed twice it goes back once, and both hear the same', async () => {
    had();
    const { handlers } = make();
    const [a, b] = await Promise.all([
      handlers['build:handBack'](P, 'b1', 'x'),
      handlers['build:handBack'](P, 'b1', 'x'),
    ]);
    expect(a).toEqual({ ok: true, asWas: false });
    expect(b).toBe(a);
    expect(lane.handBack).toHaveBeenCalledTimes(1);
  });

  it('is not taken over again, and gets no tab, by a press during the hand back', async () => {
    had();
    let done = () => {};
    lane.handBack.mockImplementation(async () => {
      await new Promise<void>((r) => (done = r));
      given({ state: 'running', steers: [{ ...steer, until: FROM }] });
      return { ok: true, asWas: false };
    });
    const { handlers } = make();
    const back = handlers['build:handBack'](P, 'b1', '');
    await vi.waitFor(() => expect(lane.handBack).toHaveBeenCalled());
    const again = handlers['build:takeOver'](P, 'b1');
    const keep = handlers['build:keep'](P, 'b1');
    done();
    expect(await back).toMatchObject({ ok: true });
    expect(await again).toEqual(NO_MORE);
    expect(await keep).toEqual(NO_MORE);
    expect(order).toEqual([]);
    expect(lane.takeOver).not.toHaveBeenCalled();
    expect(lane.keep).not.toHaveBeenCalled();
  });

  it('goes back only after the tab that a press before it opens is there', async () => {
    given({ state: 'running', rounds: [aRound({ session: 'kept' })] }, true);
    lane.takeOver.mockImplementation(async () => {
      had();
      return { ok: true, taskId: 't1', session: 'kept' };
    });
    const { handlers } = make({
      openClaude: async () => {
        await new Promise((r) => setTimeout(r, 20));
        order.push('tab');
        return { id: 'tab1', kind: 'claude', label: 'Claude Code' };
      },
    });
    lane.handBack.mockImplementation(async () => {
      order.push('back');
      return { ok: true, asWas: true };
    });
    const took = handlers['build:takeOver'](P, 'b1');
    const back = handlers['build:handBack'](P, 'b1', '');
    expect(await took).toMatchObject({ ok: true });
    expect(await back).toMatchObject({ ok: true });
    expect(order).toEqual(['tab', 'back']);
  });

  it('is kept for good, with its tab, and pressed again shows that', async () => {
    had();
    lane.keep.mockImplementation(async () => {
      had({ state: 'taken-over', steers: [{ ...steer, until: FROM }] });
      return { ok: true, taskId: 't1', session: 'kept', note: 'Not said.' };
    });
    const { handlers } = make();
    const kept = {
      ok: true,
      taskId: 't1',
      terminalId: 'tab1',
      goesOn: true,
      tabError: null,
    };
    expect(await handlers['build:keep'](P, 'b1')).toEqual({
      ...kept,
      note: 'Not said.',
    });
    expect(await handlers['build:keep'](P, 'b1')).toEqual(kept);
    expect(lane.keep).toHaveBeenCalledTimes(1);
  });

  it('says why it was not kept, and the person still has it, without a tab', async () => {
    const b = had();
    const no = { ok: false, reason: 'The disk is full.' };
    lane.keep.mockResolvedValue(no);
    expect(await make().handlers['build:keep'](P, 'b1')).toEqual(no);
    expect(builds).toEqual([b]);
    expect(order).toEqual([]);
  });

  it('is kept while it changes its open pull request, and pressed again shows the tab', async () => {
    const round = {
      at: FROM,
      asks: [],
      end: null,
      reason: null,
      tries: 0,
      seen: false,
      taken: false,
    };
    had({ state: 'waiting', waitsFor: 'person', asked: [round] });
    const end = (reason: string) =>
      had({
        state: 'opened',
        steers: [{ ...steer, until: FROM }],
        asked: [{ ...round, end: 'person', reason, seen: true, taken: true }],
      });
    lane.keep.mockImplementation(async () => {
      end('A person took it over.');
      return { ok: true, taskId: 't1', session: 'kept' };
    });
    const { handlers } = make();
    const kept = {
      ok: true,
      taskId: 't1',
      terminalId: 'tab1',
      goesOn: true,
      tabError: null,
    };
    expect(await handlers['build:keep'](P, 'b1')).toEqual(kept);
    expect(await handlers['build:keep'](P, 'b1')).toEqual(kept);
    expect(lane.keep).toHaveBeenCalledTimes(1);
    expect(
      await make({ tasks: () => [] }).handlers['build:keep'](P, 'b1'),
    ).toEqual({ ok: false, reason: 'Its task is gone.' });
    // One that was let go of was not kept.
    end('A person stopped it.');
    expect(await handlers['build:keep'](P, 'b1')).toEqual({
      ok: false,
      reason: 'Its pull requests are open already.',
    });
  });

  it('is not stopped, also not by a press that is fine on one that waits', async () => {
    had({ state: 'waiting', waitsFor: 'person', reason: 'You have it.' });
    expect(await make().handlers['build:stop'](P, 'b1')).toEqual({
      ok: false,
      reason: BUILD_REFUSALS.has,
    });
  });

  it('tells whether the agent in its tab works, and that it was forgotten', () => {
    had();
    const tab = {
      id: 'tab9',
      kind: 'claude' as const,
      label: 'Claude Code',
      sessionId: 'kept',
    };
    const m = make({
      tasks: () => [
        { ...TASK, terminals: [tab, { ...tab, id: 'x', sessionId: 'other' }] },
      ],
      tabWorking: (id) => id === busy,
    });
    let busy = 'x';
    expect(m.viewsOf(P)[0].has).toMatchObject({
      working: false,
      forgotten: false,
    });
    busy = 'tab9';
    state.forgotten = ['b1'];
    expect(m.viewsOf(P)[0].has).toMatchObject({
      working: true,
      forgotten: true,
    });
  });

  it('counts what is not committed over all its worktrees, and says null when git cannot tell', async () => {
    had();
    const asked: string[] = [];
    let fails = false;
    const web = {
      id: 'web',
      repoId: 'r2',
      branch: 'feature/1-x',
      worktreePath: `${WT}-web`,
      baseRef: 'origin/main',
      source: 'use' as const,
    };
    const m = make({
      tasks: () => [testTask({ ...TASK, extraWorkspaces: [web as Workspace] })],
      git: {
        run: async (cwd) => {
          asked.push(cwd);
          if (fails) throw new Error('no git');
          return cwd === WT ? ' M a.ts\n?? b.ts\n' : ' D c.ts\n';
        },
      },
    });
    const count = (project = P) =>
      m.handlers['build:uncommitted'](project, 'b1');
    expect(await count()).toBe(3);
    expect(asked).toEqual([WT, `${WT}-web`]);
    fails = true;
    expect(await count()).toBeNull();
    fails = false;
    expect(await count('c2')).toBeNull();
    given({ state: 'ready' });
    expect(await count()).toBeNull();
    expect(asked).toHaveLength(4);
  });
});

describe('tidying up before the review', () => {
  it('is a rule in the brain, once, and an idea again', async () => {
    const brain = makeRepo('brain');
    const { handlers } = make({
      git: new GitClient(),
      brainOf: () => ({ dir: brain }),
    });
    all = {
      projects: { [P]: { ...botsOf(all, P), tidies: ['implementer'] } },
    };
    const rules = async () => (await beforeReview(brain)).map((w) => w.page);
    expect(await rules()).toEqual([]);
    await handlers['bot:tidyOf'](P, 'implementer', true);
    await handlers['bot:tidyOf'](P, 'implementer', true);
    expect(await rules()).toEqual([TIDY_WAY]);
    expect(botsOf(all, P).tidies).toEqual([]);
    await handlers['bot:tidyOf'](P, 'implementer', false);
    expect(await rules()).toEqual([]);
  });
  it('is only for a bot that builds', async () => {
    const { handlers } = make();
    await expect(handlers['bot:tidyOf'](P, 'triage', true)).rejects.toThrow(
      BUILD_REFUSALS.bot,
    );
    await expect(handlers['bot:tidyOf'](P, 'nobody', true)).rejects.toThrow(
      'not in the brain',
    );
  });
});

describe('opening pull requests by itself', () => {
  const NOW = '2026-12-25T12:00:00.000Z';
  const brainWith = async (n: number) => {
    const brain = makeRepo('brain');
    for (let i = 1; i <= n; i += 1)
      await keepUse(new GitClient(), brain, {
        format: 1,
        work: `item-${i}`,
        title: `Item ${i}`,
        at: NOW,
        install: 'aaaaaaaa',
        by: 'bot',
        ways: [],
        end: 'good',
        endAt: `2026-12-0${i}T12:00:00.000Z`,
        type: 'Bug',
        size: 's',
      });
    return brain;
  };
  const makeOn = (dir: string) =>
    make({ git: new GitClient(), brainOf: () => ({ dir }) as never });

  it('is switched on by a person when the record is there, and off again', async () => {
    const { handlers } = makeOn(await brainWith(5));
    await handlers['bot:opensOf'](P, 'implementer', 'bug|s', true);
    expect(botsOf(all, P).opens.implementer).toMatchObject([
      { kind: 'bug|s', on: true },
    ]);
    await handlers['bot:opensOf'](P, 'implementer', 'bug|s', false);
    expect(botsOf(all, P).opens.implementer).toMatchObject([
      { kind: 'bug|s', on: false },
    ]);
  });

  it('is refused without the record, whatever the page showed', async () => {
    const { handlers } = makeOn(await brainWith(4));
    for (const kind of ['bug|s', 'task|m'])
      await expect(
        handlers['bot:opensOf'](P, 'implementer', kind, true),
      ).rejects.toThrow(BUILD_REFUSALS.noRecord);
    await expect(
      handlers['bot:opensOf'](P, 'triage', 'bug|s', true),
    ).rejects.toThrow(BUILD_REFUSALS.bot);
    expect(botsOf(all, P).opens).toEqual({});
  });
});

describe('answering comments', () => {
  it('is switched on from now, keeps that, and goes off', async () => {
    const { handlers } = make();
    await handlers['bot:answersOf'](P, 'implementer', true);
    const since = botsOf(all, P).answers.implementer;
    expect(Date.parse(since)).not.toBeNaN();
    await handlers['bot:answersOf'](P, 'implementer', true);
    expect(botsOf(all, P).answers.implementer).toBe(since);
    await handlers['bot:answersOf'](P, 'implementer', false);
    expect(botsOf(all, P).answers).toEqual({});
    await expect(handlers['bot:answersOf'](P, 'triage', true)).rejects.toThrow(
      BUILD_REFUSALS.bot,
    );
  });
});

describe('the log of the running app', () => {
  const dev = {
    name: 'dev',
    subscriptionId: '11111111-2222-3333-4444-555555555555',
    subscriptionName: 'Shop',
    resourceGroups: ['shop-dev'],
  };
  it('is switched per environment, and only for one the brain has as it was shown', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'shellie-brain-'));
    await writeAzureConfig(dir, { environments: [dev] });
    const { handlers } = make({ brainOf: () => ({ dir }) });
    const say = (key: string, on: boolean) =>
      handlers['bot:looksOf'](P, 'implementer', key, on);
    await say(lookKey(dev), true);
    await say(lookKey(dev), true);
    expect(botsOf(all, P).looks).toEqual({ implementer: [lookKey(dev)] });
    const other = lookKey({ ...dev, resourceGroups: ['shop-live'] });
    await expect(say(other, true)).rejects.toThrow('not in the brain now');
    await writeAzureConfig(dir, { environments: [] });
    await say(lookKey(dev), false);
    expect(botsOf(all, P).looks).toEqual({});
    await expect(
      handlers['bot:looksOf'](P, 'triage', lookKey(dev), true),
    ).rejects.toThrow(BUILD_REFUSALS.bot);
  });
});

describe('the limit of a day', () => {
  it('is kept for the Implementer, and null takes it off', async () => {
    const { handlers } = make();
    await handlers['bot:buildLimitOf'](P, 'implementer', {
      kind: 'tokens',
      perDay: 5_000_000,
    });
    expect(buildLimitOf(botsOf(all, P), 'implementer').perDay).toBe(5_000_000);
    await handlers['bot:buildLimitOf'](P, 'implementer', null);
    expect(buildLimitOf(botsOf(all, P), 'implementer').perDay).toBe(20_000_000);
  });
  it.each([999_999, 200_000_001, 1_500_000.5, NaN, '5000000'])(
    'refuses %s',
    async (n) => {
      await expect(
        make().handlers['bot:buildLimitOf'](P, 'implementer', {
          kind: 'tokens',
          perDay: n as number,
        }),
      ).rejects.toThrow(BUILD_REFUSALS.limit);
    },
  );
  it('refuses another bot, and one that is not there', async () => {
    const { handlers } = make();
    await expect(
      handlers['bot:buildLimitOf'](P, 'triage', {
        kind: 'tokens',
        perDay: 5_000_000,
      }),
    ).rejects.toThrow(BUILD_REFUSALS.bot);
    await expect(
      handlers['bot:buildLimitOf'](P, 'nobody', {
        kind: 'tokens',
        perDay: 5_000_000,
      }),
    ).rejects.toThrow('not in the brain');
    await expect(
      make({ builds: undefined }).handlers['bot:buildLimitOf'](
        P,
        'implementer',
        { kind: 'tokens', perDay: 5_000_000 },
      ),
    ).rejects.toThrow(BUILD_REFUSALS.off);
  });
});

describe('what the page gets', () => {
  it('is nothing while nothing is built', async () => {
    const off = make({ builds: undefined, lane: () => null });
    expect(off.viewsOf(P)).toEqual([]);
    expect(off.buildingOf(P, [])).toBeNull();
    expect(off.ofRun(P, 'r1')).toBeNull();
    expect(await off.handlers['bot:work']()).toEqual({});
  });

  it('is all that is open and the latest of the others; an older one comes with its run', () => {
    builds = Array.from({ length: BUILDS_SHOWN + 5 }, (_, i) =>
      aBuild({ project: P, id: `b${i}`, runId: `r${i}`, state: 'opened' }),
    );
    builds.push(aBuild({ project: P, id: 'old', state: 'stuck' }));
    const m = make();
    expect(m.viewsOf(P).map((b) => b.id)).toHaveLength(BUILDS_SHOWN + 1);
    expect(m.viewsOf(P).at(-1)?.id).toBe('old');
    expect(m.ofRun(P, 'r24')?.id).toBe('b24');
  });

  it('says what the lane does, in words', () => {
    const b = given({ state: 'waiting', waitsFor: 'paused' });
    state = {
      ...state,
      current: { ...b, project: 'c2' },
      wait: 'paused',
      resting: [
        {
          project: P,
          build: 'bx',
          repository: 'shop-web',
          reason: `npm ci failed in ${'/home/robin'}/x`,
          until: 0,
        },
        {
          project: 'c2',
          build: 'by',
          repository: 'other',
          reason: '',
          until: 0,
        },
      ],
      unreadable: [{ project: P, taskId: null }],
    };
    expect(make().buildingOf(P, [page('implementer', 'implementer')])).toEqual({
      limits: {
        implementer: {
          limit: { kind: 'tokens', perDay: 20_000_000 },
          used: { tokens: 1_900_000, eur: 3 },
        },
      },
      current: {
        id: 'b1',
        project: 'Shop',
        here: false,
        itemId: 7,
        itemTitle: 'Item 7',
        going: false,
        waits: expect.objectContaining({ why: 'paused' }),
      },
      resting: [
        {
          repository: 'shop-web',
          says: 'The last task in shop-web could not be set up: npm ci failed in ~/x',
          runId: null,
          until: '1970-01-01T00:00:00.000Z',
        },
      ],
      newer: expect.stringContaining('newer Shellie'),
      opencode: null,
    });
  });

  it('says why nothing is built when the builds could not be read, without a folder', async () => {
    const h = make({
      lane: () => null,
      unread: () => "EACCES, open '/home/robin/bots/builds.json'",
    });
    expect(h.buildingOf(P, [])).toEqual({
      limits: {},
      current: null,
      resting: [],
      newer: null,
      opencode: null,
      unread: expect.stringMatching(
        /^What was built on this computer could not be read.*~\/bots\/builds\.json/,
      ),
    });
    expect(make({ lane: () => null }).buildingOf(P, [])).toBeNull();
  });

  it('says on the build that the item does not know its end yet', () => {
    given({ state: 'stuck' });
    state.owed = [{ id: 'b1', project: P, reason: 'No network.' }];
    expect(make().viewsOf(P)[0].owed).toBe(
      'The work item does not show this yet: No network. Shellie tries again by itself.',
    );
  });
});

describe('what goes on in a build', () => {
  const edit = (f: string) => using('Edit', { file_path: `${WT}/${f}` });
  const log = async (m: ReturnType<typeof make>, follow?: boolean) =>
    m.handlers['build:log'](P, 'b1', follow);
  /** Longer than it takes to tell a window. */
  const later = () => new Promise((r) => setTimeout(r, 30));

  it('has for a build from before there was a log what its agents printed, of every round', async () => {
    given({ rounds: [aRound(), aRound()] });
    logs['b1-build-1'] = [
      'model: x',
      edit('a.ts'),
      edit('a.ts'),
      '{"type":"assistant","message":{"content":[{"type":"text","text":"I look in /home/robin/x."}]}}',
    ].join('\n');
    logs['b1-review-1'] = using('Read', { file_path: `${WT}/a.ts` });
    logs['b1-build-2'] = edit('b.ts');
    const r = await log(make());
    expect(r).toMatchObject({ now: null, output: null, going: false });
    expect(r.lines.map((l) => [l.who, l.text])).toEqual([
      ['shellie', 'Round 1, the builder'],
      ['builder', 'Editing a.ts'],
      ['builder', 'I look in ~/x.'],
      ['shellie', 'Round 1, the reviewer'],
      ['reviewer', 'Reading a.ts'],
      ['shellie', 'Round 2, the builder'],
      ['builder', 'Editing b.ts'],
    ]);
    expect(r.lines.every((l) => l.at === null && l.n <= 0)).toBe(true);
    logs = {};
    given({ rounds: [aRound()] });
    expect(await log(make())).toMatchObject({ lines: [], going: false });
  });

  it('has once what an agent did while Shellie was updated', async () => {
    const b = given({ rounds: [aRound()] }, true);
    clock = Date.parse('2026-12-23T12:00:00.000Z');
    const m = make();
    logs['b1-build-1'] = [edit('a.ts'), edit('b.ts')].join('\n');
    m.live.phase(b, { what: 'agent' });
    m.live.agent(b, edit('b.ts'), null);
    const { lines: all } = await log(m);
    expect(all.map((l) => l.text)).toEqual([
      'Round 1, the builder',
      'Editing a.ts',
      'The builder works',
      'Editing b.ts',
    ]);
    // Asked again with more in it, what was before stays that.
    logs['b1-build-1'] += `\n${edit('c.ts')}`;
    m.live.agent(b, edit('c.ts'), null);
    expect((await log(m)).lines.map((l) => l.text).slice(-2)).toEqual([
      'Editing b.ts',
      'Editing c.ts',
    ]);
    expect((await log(m)).lines).toHaveLength(5);
  });

  it('comes by itself only while a window follows', async () => {
    const b = given({ rounds: [aRound()] }, true);
    const m = make();
    m.live.phase(b, { what: 'agent' });
    m.live.agent(b, edit('a.ts'), null);
    await log(m);
    await later();
    expect(lines).toEqual([]);
    await inWindow(1, () => log(m, true));
    await inWindow(2, () => log(m, true));
    await inWindow(2, () => log(m, false));
    m.live.agent(b, edit('b.ts'), null);
    m.live.agent(b, edit('c.ts'), null);
    await later();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      project: P,
      buildId: 'b1',
      now: { what: 'agent', spoken: true },
    });
    expect(lines[0].lines.map((l) => l.text)).toEqual([
      'Editing b.ts',
      'Editing c.ts',
    ]);
    clock += FOLLOW_MS;
    m.live.agent(b, edit('d.ts'), null);
    await later();
    expect(lines).toHaveLength(1);
  });
});

it('on another project’s page says where the bot waits for you', () => {
  const b = given({ state: 'waiting', waitsFor: 'person', reason: 'x' });
  state.current = { ...b, project: 'c2' };
  expect(make().buildingOf(P, [])?.current?.waits?.says).toBe(
    'The bot waits for you on #7 Item 7 in Shop. x.',
  );
});

describe('what tasks show', () => {
  it('is told when it changes, and to whoever asks', async () => {
    given({ state: 'running' }, true);
    const m = make();
    m.changed();
    m.changed();
    expect(works).toHaveLength(1);
    expect(works[0]).toMatchObject({
      t1: { state: 'busy', says: 'Bot is building', project: P, buildId: 'b1' },
    });
    expect(await m.handlers['bot:work']()).toEqual(works[0]);
    given({ state: 'opened' });
    m.changed();
    expect(works.at(-1)).toEqual({});
  });
});

it('shows a build whose failed setup holds its repository, however old', () => {
  builds = Array.from({ length: BUILDS_SHOWN + 5 }, (_, i) =>
    aBuild({ project: P, id: `b${i}`, runId: `r${i}`, state: 'opened' }),
  );
  builds.push(
    aBuild({
      project: P,
      id: 'old',
      runId: 'r-old',
      state: 'failed',
      step: 'task',
      reason: 'npm ci failed',
      repositories: ['shop-web'],
    }),
  );
  state.resting = [
    {
      project: P,
      build: 'old',
      repository: 'shop-web',
      reason: 'npm ci failed',
      until: null,
    },
  ];
  const m = make();
  expect(m.viewsOf(P).at(-1)).toMatchObject({
    id: 'old',
    holdsRepository: 'shop-web',
  });
  expect(m.buildingOf(P, [])?.resting).toMatchObject([
    { until: null, runId: 'r-old' },
  ]);
});

it('gives the check of a build whose run is not kept, with the bot of the build', () => {
  given({ bot: 'my-implementer', state: 'ready', runId: 'r-gone' });
  const m = make();
  expect(m.runOf(P, 'r-gone')).toMatchObject({
    id: 'r-gone',
    botId: 'my-implementer',
    itemId: 7,
    implement: { result: 'clear' },
  });
  expect(m.runOf(P, 'other')).toBeNull();
});
