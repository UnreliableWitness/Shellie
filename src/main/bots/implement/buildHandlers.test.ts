import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import {
  botsOf,
  buildLimitOf,
  type BotPage,
  type BotsAll,
} from '../../../shared/bots';
import {
  BUILD_REFUSALS,
  FOLLOW_MS,
  type BotWork,
} from '../../../shared/buildView';
import type { Connection, Repo } from '../../../shared/types';
import { aBuild, aRound } from '../../test-helpers/build';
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
let lines: unknown[];
let logs: Record<string, string>;
let lane: Record<(typeof ACTS)[number] | 'stopBuild', ReturnType<typeof vi.fn>>;

const make = (over: Partial<Parameters<typeof createBuildHandlers>[0]> = {}) =>
  createBuildHandlers({
    builds: { all: () => builds, tokensToday: () => 1_900_000 },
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
    sessionExists: (id) => id === 'kept',
    openClaude: async (_task, session) => {
      order.push(`tab ${session}`);
      return { id: 'tab1', kind: 'claude', label: 'Claude Code' };
    },
    openOpencode: async (_task, session, model) => {
      order.push(`opencode tab ${session} ${model}`);
      return { id: 'tab2', kind: 'opencode', label: 'OpenCode' };
    },
    work: (w) => works.push(w),
    buildLine: (l) => lines.push(l),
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
  };
  all = { projects: {} };
  clock = 0;
  order = [];
  works = [];
  lines = [];
  logs = {};
  const ok = async () => ({ ok: true });
  lane = {
    openPulls: vi.fn(ok),
    takeOver: vi.fn(async () => {
      order.push('agent ended');
      return { ok: true, taskId: 't1', session: 'kept' };
    }),
    stop: vi.fn(ok),
    stopBuild: vi.fn(ok),
    tryAgain: vi.fn(ok),
    letGo: vi.fn(async () => ({ ok: true, taskStays: false })),
    goOn: vi.fn(ok),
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
      goesOn: false,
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

describe('the limit of a day', () => {
  it('is kept for the Implementer, and null takes it off', async () => {
    const { handlers } = make();
    await handlers['bot:buildLimitOf'](P, 'implementer', 5_000_000);
    expect(buildLimitOf(botsOf(all, P), 'implementer')).toBe(5_000_000);
    await handlers['bot:buildLimitOf'](P, 'implementer', null);
    expect(buildLimitOf(botsOf(all, P), 'implementer')).toBe(20_000_000);
  });
  it.each([999_999, 200_000_001, 1_500_000.5, NaN, '5000000'])(
    'refuses %s',
    async (n) => {
      await expect(
        make().handlers['bot:buildLimitOf'](P, 'implementer', n as number),
      ).rejects.toThrow(BUILD_REFUSALS.limit);
    },
  );
  it('refuses another bot, and one that is not there', async () => {
    const { handlers } = make();
    await expect(
      handlers['bot:buildLimitOf'](P, 'triage', 5_000_000),
    ).rejects.toThrow(BUILD_REFUSALS.bot);
    await expect(
      handlers['bot:buildLimitOf'](P, 'nobody', 5_000_000),
    ).rejects.toThrow('not in the brain');
    await expect(
      make({ builds: undefined }).handlers['bot:buildLimitOf'](
        P,
        'implementer',
        5_000_000,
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
      limits: { implementer: { perDay: 20_000_000, used: 1_900_000 } },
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

describe('the lines of the agent', () => {
  const edit = (f: string) => using('Edit', { file_path: `${WT}/${f}` });

  it('are words, the last 200, without two the same after each other', async () => {
    given({ rounds: [aRound()] });
    logs['b1-build-1'] = [
      'model: x',
      ...Array.from({ length: 250 }, (_, i) => edit(`f${i}.ts`)),
      edit('f249.ts'),
      '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}',
    ].join('\n');
    const r = await make().handlers['build:log'](P, 'b1');
    expect(r).toMatchObject({ of: 'builder', going: false });
    expect(r.lines).toHaveLength(200);
    expect(r.lines.at(-1)).toBe('Editing f249.ts');
    expect(r.lines.join()).not.toMatch(/[{}]|robin/);
  });

  it('are the reviewer’s once it has begun, and of the round before while a new one has none', async () => {
    given({ rounds: [aRound(), aRound()] });
    logs['b1-build-1'] = edit('a.ts');
    logs['b1-review-1'] = using('Read', { file_path: `${WT}/a.ts` });
    expect(await make().handlers['build:log'](P, 'b1')).toMatchObject({
      of: 'reviewer',
      lines: ['Reading a.ts'],
    });
    logs = {};
    expect(await make().handlers['build:log'](P, 'b1')).toEqual({
      lines: [],
      of: null,
      going: false,
    });
  });

  it('come by themselves only while a window follows, and are in the view all the same', async () => {
    given({ rounds: [aRound({ callAt: '2026-12-23T10:00:00.000Z' })] }, true);
    const m = make();
    m.line('b1', edit('a.ts'));
    expect(lines).toEqual([]);
    expect(m.viewsOf(P)[0].doing).toEqual({ says: 'Editing a.ts', before: [] });
    await m.handlers['build:log'](P, 'b1', true);
    m.line('b1', edit('b.ts'));
    m.line('b1', edit('b.ts'));
    m.line('other', edit('c.ts'));
    expect(lines).toEqual([
      {
        project: P,
        buildId: 'b1',
        doing: { says: 'Editing b.ts', before: ['Editing a.ts'] },
      },
    ]);
    clock = FOLLOW_MS;
    m.line('b1', edit('d.ts'));
    await m.handlers['build:log'](P, 'b1', true);
    await m.handlers['build:log'](P, 'b1', false);
    m.line('b1', edit('e.ts'));
    expect(lines).toHaveLength(1);
  });
});

it('one window that stops following leaves another its lines', async () => {
  given({ rounds: [aRound()] }, true);
  const m = make();
  const say = (f: string) =>
    m.line('b1', using('Edit', { file_path: `${WT}/${f}` }));
  await inWindow(1, () => m.handlers['build:log'](P, 'b1', true));
  await inWindow(2, () => m.handlers['build:log'](P, 'b1', true));
  await inWindow(2, () => m.handlers['build:log'](P, 'b1', false));
  say('a.ts');
  expect(lines).toHaveLength(1);
  await inWindow(1, () => m.handlers['build:log'](P, 'b1', false));
  say('b.ts');
  expect(lines).toHaveLength(1);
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
