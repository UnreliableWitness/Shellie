import { describe, expect, it, vi } from 'vitest';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aSteer,
  aTidy,
  aTest,
  anUnderstanding,
} from '../main/test-helpers/build';
import type { Build } from './botBuild';
import {
  buildRefusal,
  buildView,
  buildWaits,
  elsewhere,
  finishWaitsWords,
  hiding,
  NEW_CONVERSATION,
  taskWork,
  type BuildAct,
  type BuildFacts,
  type BuildView,
} from './buildView';

const facts = (over: Partial<BuildFacts> = {}): BuildFacts => ({
  going: false,
  wait: null,
  laneTaken: false,
  task: {
    id: 't1',
    workspaces: [
      { id: 'home', repoId: 'r1', name: 'Shop API', branch: 'fix/7-item' },
    ],
  },
  folders: [],
  comment: null,
  owed: null,
  ...over,
});
const view = (b: Partial<Build>, f: Partial<BuildFacts> = {}): BuildView =>
  buildView(aBuild(b), facts(f));

const CAN = {
  openPulls: 'canOpenPulls',
  takeOver: 'canTakeOver',
  stop: 'canStop',
  tryAgain: 'canTryAgain',
  letGo: 'canLetGo',
  goOn: 'canGoOn',
  openTab: 'canOpenTab',
  handBack: 'canHandBack',
  keep: 'canKeep',
} as const satisfies Record<BuildAct, keyof BuildView>;
const ACTS = Object.keys(CAN) as BuildAct[];
const acts = (v: BuildView): BuildAct[] => ACTS.filter((a) => v[CAN[a]]);

const FROM = aSteer().from;

describe('a build that a person has', () => {
  const had: Partial<Build> = {
    state: 'waiting',
    waitsFor: 'person',
    reason: 'You have it.',
    steers: [aSteer()],
  };

  it('is refused what is the bot’s in the words of the lane, and what needs a person who has it otherwise', () => {
    const ask = (act: BuildAct, b: Partial<Build>) =>
      buildRefusal(act, aBuild(b), facts());
    for (const act of ['stop', 'goOn', 'tryAgain', 'openPulls'] as const)
      expect(ask(act, had)).toBe(
        'You have this build. Hand it back or keep it first.',
      );
    expect(ask('handBack', { state: 'running' })).toBe(
      'You do not have this build.',
    );
    expect(ask('takeOver', { state: 'running', step: 'task' })).toBe(
      'The bot is still making this task. You can keep it.',
    );
    expect(ask('keep', { state: 'running' })).toBe(
      'Take this build over first. Then you can keep it.',
    );
  });

  it('says since when, whether the agent works, and whether it was forgotten', () => {
    expect(view(had, { working: true }).has).toEqual({
      since: FROM,
      working: true,
      holdsLane: true,
      forgotten: false,
    });
    expect(
      view({ state: 'ready', steers: [aSteer()] }, { forgotten: true }).has,
    ).toEqual({
      since: FROM,
      working: false,
      holdsLane: false,
      forgotten: true,
    });
    expect(view({ state: 'running' })).toMatchObject({ has: null, steers: [] });
  });

  it('shows on its task that the person has it, whatever it was before', () => {
    for (const b of [
      had,
      { ...had, state: 'ready' },
      { ...had, state: 'stuck' },
    ])
      expect(taskWork(aBuild(b as Partial<Build>), facts())).toMatchObject({
        state: 'waiting',
        yours: false,
        says: 'You have it',
      });
    expect(
      taskWork(aBuild({ ...had, state: 'taken-over' }), facts()),
    ).toBeNull();
  });

  it('says what ends the wait, on its own page and on that of another project', () => {
    const waits = buildWaits(aBuild(had), facts());
    expect(waits).toEqual({
      why: 'person',
      says: 'You have it.',
      yours: true,
      holds:
        'Nothing else is built on this computer until you hand it back or keep it.',
    });
    expect(elsewhere(waits, aBuild(had), 'Shop', 'off', facts())?.says).toBe(
      'You have #7 Item 7 in Shop. Hand it back or keep it there.',
    );
  });

  it.each([null, 'done'] as const)(
    'says that only letting go is left once its task is %s, on both pages and in the row',
    (how) => {
      const f = facts({ wait: 'off' });
      const lost = {
        ...f,
        task: how && f.task ? { ...f.task, done: true } : null,
      };
      const b = aBuild(had);
      const waits = buildWaits(b, lost);
      expect(waits?.holds).toMatch(/until you let it go\.$/);
      expect(elsewhere(waits, b, 'Shop', 'off', lost)?.says).toBe(
        'You had #7 Item 7 in Shop, but its task is gone. Let it go there.',
      );
      expect(taskWork(b, lost)).toMatchObject({
        yours: true,
        says: 'Bot needs you',
      });
    },
  );

  it('gives no reason why Try again must wait', () => {
    expect(
      view({ state: 'stuck', steers: [aSteer()] }).tryAgainLater,
    ).toBeNull();
  });

  it('lists the times it was steered, without the folders of this computer', () => {
    const until = '2026-12-23T10:12:00.000Z';
    const v = view(
      {
        steers: [
          aSteer({
            until,
            told: true,
            direction: 'Use /home/robin/tasks/7/export.ts.',
            note: 'See /home/robin/tasks/7.',
          }),
          aSteer({ until, told: true }),
          aSteer({ until, told: true, changed: true }),
        ],
      },
      { folders: [{ path: '/home/robin/tasks/7', as: 'shop-api' }] },
    );
    expect(v.steers).toEqual([
      {
        at: FROM,
        ms: 12 * 60_000,
        direction: 'Use shop-api/export.ts.',
        note: 'See shop-api.',
      },
      { at: FROM, ms: 12 * 60_000, direction: null, note: null },
    ]);
  });
});

describe('what a person can do', () => {
  const holding = { laneTaken: true };
  it.each<[string, Partial<Build>, Partial<BuildFacts>, BuildAct[]]>([
    [
      'going',
      { state: 'running' },
      { ...holding, going: true },
      ['takeOver', 'stop', 'letGo'],
    ],
    [
      'before its task',
      { state: 'running', step: 'task', taskId: null },
      { ...holding, task: null },
      ['stop', 'letGo'],
    ],
    [
      'waiting by itself',
      { state: 'waiting', waitsFor: 'limit' },
      holding,
      ['takeOver', 'stop', 'letGo'],
    ],
    [
      'waiting for a person',
      { state: 'waiting', waitsFor: 'person' },
      holding,
      ['takeOver', 'letGo', 'goOn'],
    ],
    [
      'ready',
      { state: 'ready' },
      {},
      ['openPulls', 'takeOver', 'tryAgain', 'letGo'],
    ],
    [
      'ready, another going',
      { state: 'ready' },
      holding,
      ['openPulls', 'takeOver', 'letGo'],
    ],
    ['ready, task gone', { state: 'ready' }, { task: null }, ['letGo']],
    [
      'making its task, which is there',
      { state: 'running', step: 'task' },
      { ...holding, going: true },
      ['stop', 'letGo', 'keep'],
    ],
    [
      'a person’s, going before',
      {
        state: 'waiting',
        waitsFor: 'person',
        reason: 'You have it.',
        steers: [aSteer()],
      },
      holding,
      ['takeOver', 'letGo', 'openTab', 'handBack', 'keep'],
    ],
    [
      'a person’s, ready before',
      { state: 'ready', step: 'pull-request', steers: [aSteer()] },
      {},
      ['takeOver', 'letGo', 'openTab', 'handBack', 'keep'],
    ],
    [
      'a person’s, task gone',
      { state: 'stuck', steers: [aSteer()] },
      { task: null },
      ['letGo'],
    ],
    ['stuck, task gone', { state: 'stuck' }, { task: null }, ['letGo']],
    [
      'stuck, task finished',
      { state: 'stuck' },
      { task: { id: 't1', done: true, workspaces: [] } },
      ['letGo'],
    ],
    [
      'failed before it had a task',
      { state: 'failed', step: 'task', taskId: null },
      { task: null },
      ['tryAgain', 'letGo'],
    ],
    [
      'waiting for a person, task gone',
      { state: 'waiting', waitsFor: 'person' },
      { ...holding, task: null },
      ['letGo'],
    ],
    [
      'waiting for a person before it had a task',
      { state: 'waiting', waitsFor: 'person', step: 'task', taskId: null },
      { ...holding, task: null },
      ['letGo', 'goOn'],
    ],
    ['stuck', { state: 'stuck' }, {}, ['takeOver', 'tryAgain', 'letGo']],
    ['failed', { state: 'failed' }, {}, ['tryAgain', 'letGo']],
    ['opened', { state: 'opened' }, {}, []],
    ['taken over', { state: 'taken-over' }, {}, ['openTab']],
    ['taken over, task gone', { state: 'taken-over' }, { task: null }, []],
    [
      'taken over, task finished',
      { state: 'taken-over' },
      { task: { id: 't1', done: true, workspaces: [] } },
      [],
    ],
    ['let go', { state: 'let-go' }, {}, []],
  ])('%s', (_name, b, f, can) => {
    expect(acts(view(b, f))).toEqual(can);
    for (const act of ACTS) {
      const why = buildRefusal(act, aBuild(b), facts(f));
      if (can.includes(act)) expect(why).toBeNull();
      else expect(why).toMatch(/^[A-Z].+\.$/);
    }
  });

  it('says what is left to do when the task is gone, also while another build goes on', () => {
    const says =
      'Its task is gone. Let it go, and the bot can take the item again.';
    for (const f of [{}, holding])
      expect(view({ state: 'stuck' }, { ...f, task: null }).tryAgainLater).toBe(
        says,
      );
    expect(
      buildRefusal(
        'goOn',
        aBuild({ state: 'waiting', waitsFor: 'person' }),
        facts({ ...holding, task: null }),
      ),
    ).toBe(says);
  });

  it('says why Try again has to wait, only for a build that ended', () => {
    expect(view({ state: 'stuck' }, holding).tryAgainLater).toMatch(/Another/);
    expect(view({ state: 'stuck' }).tryAgainLater).toBeNull();
    expect(view({ state: 'running' }, holding).tryAgainLater).toBeNull();
    expect(view({ state: 'opened' }, holding).tryAgainLater).toBeNull();
  });
});

it('holds no folder of this computer and no session', () => {
  const at = '/Users/robin/shellie/tasks/7/shop-api';
  const round = aRound({
    session: 'ses-builder',
    reviewSession: 'ses-reviewer',
    report: aDone({
      summary: `Changed ${at}/src/a.ts`,
      unchecked: [`Not looked at: ${at}/b`],
    }),
    checks: [
      aCheck({
        state: 'failed',
        says: `In ${at}`,
        test: aTest({
          command: `${at}/run`,
          output: `at ${at}/src/a.ts:3 and /Users/robin/.npmrc`,
          failing: [`${at}/a.test.ts > adds`],
        }),
      }),
    ],
    review: aReview([aFinding({ says: `See ${at}/src/a.ts` })]),
  });
  const v = view(
    {
      state: 'stuck',
      reason: `Gone: ${at}`,
      stuck: { reason: `No ${at}`, question: `Why ${at}?` },
      rounds: [round],
      baseline: [aTest({ output: at })],
      replies: [`I looked in ${at}`],
    },
    {
      folders: [
        { path: '/Users/robin', as: '~' },
        { path: at, as: 'shop-api' },
      ],
      comment: `Look in ${at}`,
      owed: `No ${at}`,
    },
  );
  const text = JSON.stringify(v);
  expect(text).not.toMatch(/robin|ses-|assignedTo|"marks"/);
  expect(v.rounds[0].check.found[0].test?.output).toBe(
    'at shop-api/src/a.ts:3 and ~/.npmrc',
  );
});

it('hides a Windows folder with either slash and in any case, and no longer name', () => {
  const hide = hiding([{ path: 'C:\\Users\\Robin', as: '~' }]);
  expect(hide('c:/users/robin/x and "C:\\\\Users\\\\Robin\\\\y"')).toBe(
    '~/x and "~\\\\y"',
  );
  expect(hide('C:\\Users\\Robinson')).toBe('C:\\Users\\Robinson');
});

describe('why it waits', () => {
  const waits = (b: Partial<Build>, f: Partial<BuildFacts> = {}) =>
    view({ state: 'waiting', ...b }, f).waits;

  it('is nothing while it goes on or has ended', () => {
    expect(view({ state: 'running' }, { going: true }).waits).toBeNull();
    expect(view({ state: 'ready' }).waits).toBeNull();
  });
  it('goes on in a moment when nothing keeps it', () => {
    const moment = {
      why: 'restart',
      says: 'It goes on by itself in a moment.',
      yours: false,
    };
    expect(view({ state: 'running' }).waits).toEqual(moment);
    for (const waitsFor of ['limit', 'computer', 'paused', 'restart'] as const)
      expect(waits({ waitsFor, reason: 'No network.' })).toEqual(moment);
  });
  it('is told on another project’s page with its item and project', () => {
    const b = aBuild({ state: 'waiting', waitsFor: 'person' });
    expect(
      elsewhere(buildWaits(b, facts()), b, 'Shop', null, facts()),
    ).toMatchObject({
      says: 'The bot waits for you on #7 Item 7 in Shop. It needs you before it can go on.',
      holds: expect.stringContaining('Nothing else is built'),
    });
    const by = buildWaits(
      aBuild({ state: 'waiting', waitsFor: 'limit' }),
      facts(),
    );
    expect(elsewhere(by, b, 'Shop', null, facts())?.says).toContain(
      '#7 Item 7 in Shop has its turn. It waits: ',
    );
  });
  it.each([
    ['paused', 'The bot is paused in Shop, with #7 Item 7 half built.'],
    ['off', 'The bot is off in Shop,'],
    ['no-bot', 'The bot is gone or off in Shop,'],
    ['practising', 'The bot is back to practising in Shop,'],
    ['build-limit', 'It waits: Its tokens for today are used up.'],
  ] as const)('says elsewhere what keeps it: %s', (wait, says) => {
    const b = aBuild({ state: 'waiting', step: 'build' });
    const w = elsewhere(
      buildWaits(b, facts({ wait })),
      b,
      'Shop',
      wait,
      facts(),
    );
    expect(w?.says).toContain(says);
    expect(w?.says).toContain('#7 Item 7');
    expect(w?.says).toContain('Shop');
  });
  it('is the person’s when the bot is back to practising, or the project gone', () => {
    for (const [wait, take] of [
      ['practising', 'take it over'],
      // Its page cannot be shown: only Keep the task is there.
      ['no-connection', 'keep the task'],
    ] as const)
      expect(waits({ step: 'build' }, { wait })).toMatchObject({
        yours: true,
        why: 'person',
        holds: expect.stringContaining(`${take} or let it go`),
      });
  });
  it('names the button there is while the task is made: keep, and not take over', () => {
    const b = { state: 'waiting', step: 'task' } as const;
    expect(finishWaitsWords('Implementer', false, true)).toBe(
      'The Implementer is not done here. Keep the task, or let go of the item, first.',
    );
    // A setup that was stopped.
    expect(
      waits({ ...b, waitsFor: 'person', reason: 'You stopped it.' })?.holds,
    ).toBe(
      'Nothing else is built on this computer until you go on, keep the task or let it go.',
    );
    expect(waits(b, { wait: 'practising' })?.holds).toContain(
      'or you keep the task or let it go.',
    );
    const there = (
      over: Partial<Build>,
      wait: 'paused' | 'no-connection',
      f: Partial<BuildFacts> = {},
    ) => {
      const x = aBuild({ ...b, ...over });
      return elsewhere(
        buildWaits(x, facts({ wait, ...f })),
        x,
        'Shop',
        wait,
        facts(f),
      )?.says;
    };
    expect(there({}, 'paused')).toBe(
      'The bot is paused in Shop, with #7 Item 7 begun. Go on, keep the task or let it go there.',
    );
    expect(there({}, 'paused', { task: null })).toContain(
      'begun. Go on or let it go there.',
    );
    expect(there({ step: 'build' }, 'paused')).toContain(
      'Go on, take over or let it go there.',
    );
    // No page can show it then, so its task has Keep the task alone.
    for (const step of ['task', 'build'] as const)
      expect(there({ step }, 'no-connection')).toContain(
        'Keep it or let it go in its task.',
      );
  });
  it('says what a pause holds up, and that it stands still', () => {
    expect(
      waits({ step: 'build' }, { wait: 'paused', standsStill: true }),
    ).toMatchObject({
      yours: false,
      standsStill: true,
      holds: expect.stringContaining('Nothing else is built'),
    });
  });
  it('is the person’s, with the reason and what it holds up', () => {
    expect(waits({ waitsFor: 'person', reason: 'You stopped it.' })).toEqual({
      why: 'person',
      says: 'You stopped it.',
      yours: true,
      holds:
        'Nothing else is built on this computer until you go on, take over or let it go.',
    });
    expect(
      waits({ waitsFor: 'person', step: 'task' }, { task: null })?.holds,
    ).toBe(
      'Nothing else is built on this computer until you go on or let it go.',
    );
    expect(waits({ waitsFor: 'person' }, { task: null })?.holds).toBe(
      'Its task is gone. Nothing else is built on this computer until you let it go.',
    );
  });
  it('is what keeps the lane now, before what ended the last step', () => {
    expect(waits({ waitsFor: 'restart' }, { wait: 'tracker' })?.why).toBe(
      'connection',
    );
    expect(waits({ waitsFor: 'computer' }, { wait: 'paused' })?.why).toBe(
      'paused',
    );
    expect(waits({ waitsFor: 'limit' }, { wait: 'build-limit' })?.says).toMatch(
      /tomorrow/,
    );
  });
  it('tells a limit of the subscription and a failure of this computer apart', () => {
    expect(waits({ waitsFor: 'limit' }, { wait: 'later' })).toMatchObject({
      why: 'limit',
      yours: false,
    });
    expect(
      waits({ waitsFor: 'computer', reason: 'No network' }, { wait: 'later' })
        ?.says,
    ).toBe('No network. Shellie tries again by itself.');
  });
});

describe('the steps', () => {
  const states = (v: BuildView) => Object.values(v.steps);
  it('are done up to the one it is at', () => {
    expect(
      states(view({ step: 'review', state: 'running' }, { going: true })),
    ).toEqual(['done', 'done', 'done', 'busy', 'todo']);
    expect(states(view({ step: 'pull-request', state: 'ready' }))).toEqual([
      'done',
      'done',
      'done',
      'done',
      'yours',
    ]);
    expect(
      states(view({ step: 'build', state: 'stuck', rounds: [aRound()] })),
    ).toEqual(['done', 'done', 'failed', 'todo', 'todo']);
    expect(states(view({ step: 'pull-request', state: 'opened' }))[4]).toBe(
      'done',
    );
  });

  it('have the one before building while it looks for the cause', () => {
    const at = (over: Partial<Build>, going = false) =>
      view(
        { step: 'build', rounds: [aRound({ understandMs: 60_000 })], ...over },
        { going },
      ).steps;
    const working = anUnderstanding({ at: 'working', came: null });
    expect(at({ understanding: working }, true)).toMatchObject({
      task: 'done',
      understand: 'busy',
      build: 'todo',
    });
    expect(at({ understanding: working, state: 'stuck' })).toMatchObject({
      understand: 'failed',
      build: 'todo',
    });
    expect(at({ understanding: anUnderstanding() }, true)).toMatchObject({
      understand: 'done',
      build: 'busy',
    });
    expect(
      at({ understanding: anUnderstanding({ came: 'time' }) }, true),
    ).toMatchObject({ understand: 'stopped', build: 'busy' });
    // An agent reads the log of the app: no round has its session.
    const reads = aRound({
      session: null,
      workedMs: 0,
      callAt: '2026-12-25T10:00:00.000Z',
    });
    expect(at({ rounds: [reads] }, true)).toMatchObject({
      understand: 'busy',
      build: 'todo',
    });
    // From before there was such a step.
    expect(at({}, true)).not.toHaveProperty('understand');
  });

  it('say what a part of the plan and the route came from', () => {
    const way = {
      page: 'wiki/way-a.md',
      when: 'a total is wrong',
      as: 'rule' as const,
      ended: 6,
      good: 5,
    };
    const v = view({
      step: 'pull-request',
      state: 'ready',
      ideas: [way],
      understanding: anUnderstanding({
        plan: [{ do: 'Fix it.', idea: way.page }],
      }),
      rounds: [
        aRound({
          report: aDone({
            evidence: [],
            route: [{ did: 'Fixed it.', idea: 'wiki/gone.md', instead: null }],
            leftOut: [{ idea: way.page, step: 2, why: 'No screen.' }],
          }),
        }),
      ],
    });
    expect(v.understanding?.plan).toEqual([{ do: 'Fix it.', idea: way }]);
    expect(v.route).toEqual([{ did: 'Fixed it.', idea: null, instead: null }]);
    expect(v.leftOut).toEqual([{ idea: way, step: 2, why: 'No screen.' }]);
    // It was asked, and showed nothing: a page says so.
    expect(v.evidence).toEqual([]);
  });

  it('are built when the last review is what it is stuck on', () => {
    const endedAt = '2026-12-23T10:00:00.000Z';
    const rounds = [
      aRound({
        endedAt,
        report: aDone(),
        checks: [aCheck()],
        review: aReview([aFinding()]),
      }),
    ];
    const at = (over: Partial<Build>) =>
      states(view({ step: 'build', rounds, ...over })).slice(2, 4);
    expect(at({ state: 'stuck' })).toEqual(['done', 'failed']);
    expect(at({ state: 'taken-over' })).toEqual(['done', 'failed']);
    // The next round is about to begin.
    expect(at({ state: 'waiting', waitsFor: 'person' })).toEqual([
      'yours',
      'todo',
    ]);
    // Of before the last Try again.
    expect(at({ state: 'taken-over', roundsBefore: 1 })).toEqual([
      'stopped',
      'todo',
    ]);
  });

  it('tell a review that found something from one that was not done', () => {
    const last = (over: Partial<Build>) =>
      view({ step: 'review', state: 'stuck', ...over }).rounds.at(-1)?.review;
    expect(last({ rounds: [aRound({ report: aDone() })] })).toMatchObject({
      state: 'failed',
      finished: false,
    });
    expect(
      last({ rounds: [aRound({ review: aReview([aFinding()]) })] }),
    ).toMatchObject({ state: 'failed', finished: true });
  });

  it('of a round are its building, its check and its review', () => {
    const round = (b: Partial<Build>, f: Partial<BuildFacts> = {}) => {
      const r = view(b, f).rounds.at(-1);
      return [r?.build.state, r?.check.state, r?.review.state];
    };
    const going = { going: true };
    expect(round({ rounds: [aRound()] }, going)).toEqual([
      'busy',
      'todo',
      'todo',
    ]);
    const built = aRound({ report: aDone() });
    expect(round({ rounds: [built] }, going)).toEqual(['done', 'busy', 'todo']);
    const checked = { ...built, checks: [aCheck()] };
    expect(round({ step: 'review', rounds: [checked] }, going)).toEqual([
      'done',
      'done',
      'busy',
    ]);
    const endedAt = '2026-12-23T10:00:00.000Z';
    expect(
      round({
        rounds: [{ ...built, endedAt, checks: [aCheck({ state: 'failed' })] }],
      }),
    ).toEqual(['done', 'failed', 'todo']);
    expect(
      round({
        rounds: [{ ...checked, endedAt, review: aReview([aFinding()]) }],
      }),
    ).toEqual(['done', 'done', 'failed']);
    expect(round({ rounds: [aRound({ endedAt, usedUp: 'time' })] })).toEqual([
      'failed',
      'todo',
      'todo',
    ]);
    expect(round({ state: 'taken-over', rounds: [aRound()] })).toEqual([
      'stopped',
      'todo',
      'todo',
    ]);
  });

  it('has what was set aside, also when only staged work was', () => {
    const aside = {
      repo: 'shop-api',
      ref: 'refs/shellie/aside/b1/r1',
      files: [],
      gone: [],
      more: 0,
      loose: 0,
    };
    const tidy = aTidy({
      at: 'over',
      came: 'time',
      aside: [{ ...aside, repoId: 'r1', commit: 'c9' }],
    });
    expect(view({ rounds: [aRound()], tidy }).aside).toEqual([aside]);
  });

  it('has the tidying up as a part of building, with its time', () => {
    const rounds = [
      aRound({ report: aDone(), checks: [aCheck()], workedMs: 1000 }),
    ];
    const at = { step: 'review' as const, rounds };
    const going = { going: true };
    const v = view({ ...at, tidy: aTidy() }, going);
    expect(v.steps).toMatchObject({ build: 'busy', review: 'todo' });
    expect(v.tidying).toBe('working');
    expect(v.rounds[0]).toMatchObject({
      check: { state: 'done' },
      review: { state: 'todo' },
      tidy: { workedMs: 60_000, says: null },
    });
    expect(v.used.workedMs).toBe(61_000);
    expect(taskWork(aBuild({ ...at, tidy: aTidy() }), facts(going))?.says).toBe(
      'Bot is building',
    );
    const over = view(
      { ...at, tidy: aTidy({ at: 'over', came: 'tests' }) },
      going,
    );
    expect(over.steps).toMatchObject({ build: 'done', review: 'busy' });
    expect(over.tidying).toBeNull();
    expect(over.rounds[0].tidy?.says).toBe(
      'Tidying up broke the tests: back to the version before',
    );
    expect(
      view({ ...at, tidy: aTidy({ at: 'over' }) }, going).rounds[0].tidy?.says,
    ).toBe('Tidying up was stopped before it was done');
    expect(view(at, going).rounds[0].tidy).toBeNull();
  });

  it('count the rounds anew after a Try again', () => {
    const v = view({
      rounds: [aRound(), aRound(), aRound()],
      roundsBefore: 2,
    });
    expect(v.round).toEqual({ now: 1, of: 3 });
    expect(v.rounds.map((r) => [r.number, r.earlier])).toEqual([
      [1, true],
      [2, true],
      [1, false],
    ]);
  });
});

describe('what was found', () => {
  it.each([
    [aCheck(), 'ok'],
    [aCheck({ state: 'failed', test: aTest({ result: 'failed' }) }), 'failed'],
    [
      aCheck({
        state: 'as-before',
        redBefore: true,
        test: aTest({ result: 'failed' }),
      }),
      'red-before',
    ],
    [
      aCheck({
        state: 'skipped',
        test: aTest({ result: 'no-command', command: null }),
      }),
      'no-command',
    ],
    [
      aCheck({ state: 'skipped', test: aTest({ result: 'not-run' }) }),
      'not-run',
    ],
    [
      aCheck({ state: 'failed', test: aTest({ result: 'timed-out' }) }),
      'timed-out',
    ],
    [aCheck({ what: 'committed', state: 'skipped' }), 'skipped'],
  ])('by Shellie itself %#', (check, came) => {
    const [found] = view({ rounds: [aRound({ checks: [check] })] }).rounds[0]
      .check.found;
    expect(found.came).toBe(came);
    expect(found.mustFix).toBe(check.state === 'failed');
  });

  it('keeps what commands printed of the last round only', () => {
    const checks = [aCheck({ test: aTest({ output: 'long' }) })];
    const v = view({ rounds: [aRound({ checks }), aRound({ checks })] });
    expect(v.rounds.map((r) => r.check.found[0].test?.output)).toEqual([
      null,
      'long',
    ]);
  });

  it('for each point says what the builder and the reviewer say, of the last round', () => {
    const v = view({
      rounds: [aRound({ report: aDone(), review: aReview() })],
    });
    expect(v.criteria[0]).toEqual({
      text: 'The total is right.',
      from: 'the item',
      built: { did: 'Recalculates the total.', proof: 'A new test.' },
      reviewed: { met: true, says: 'It does.', shows: [], noLines: true },
    });
    const next = view({
      rounds: [aRound({ report: aDone(), review: aReview() }), aRound()],
    });
    expect(next.criteria[0]).toMatchObject({ built: null, reviewed: null });
  });

  it('is left open: the notes of the last review, and what the builder answered instead of fixing', () => {
    const fixed = aFinding({ id: 'r1-1' });
    const refused = aFinding({ id: 'r1-2', says: 'Rename it.' });
    const note = aFinding({ id: 'r2-1', kind: 'note', says: 'Twice.' });
    const v = view({
      state: 'ready',
      rounds: [
        aRound({ report: aDone(), review: aReview([fixed, refused]) }),
        aRound({
          report: aDone({
            answers: [{ finding: 'r1-2', reason: 'The name is public.' }],
          }),
          review: aReview([note]),
        }),
      ],
    });
    expect(v.leftOpen.map((f) => [f.id, f.answer])).toEqual([
      ['r1-2', 'The name is public.'],
      ['r2-1', null],
    ]);
  });
});

it('names the branch by what the build calls the repository, and whether it has a change', () => {
  const v = view({
    repositories: ['shop-api', 'shop-web'],
    baseline: [aTest({ repo: 'shop-api', repoId: 'r1' })],
    rounds: [aRound({ checks: [aCheck({ what: 'committed' })] })],
  });
  expect(v.repositories).toEqual([
    {
      name: 'shop-api',
      workspaceId: 'home',
      branch: 'fix/7-item',
      changed: true,
    },
    { name: 'shop-web', workspaceId: null, branch: null, changed: null },
  ]);
});

it('adds up what was used, by builder and reviewer', () => {
  const rounds = [
    aRound({
      tokens: 100,
      eur: 1,
      reviewTokens: 30,
      reviewEur: 0.25,
      workedMs: 5,
      reviewMs: 2,
    }),
    aRound({ tokens: 50, eur: 0.5, callAt: '2026-12-23T10:00:00.000Z' }),
  ];
  expect(view({ rounds }, { going: true }).used).toEqual({
    tokens: 150,
    eur: 1.5,
    builder: { tokens: 120, eur: 1.25 },
    reviewer: { tokens: 30, eur: 0.25 },
    workedMs: 7,
    since: '2026-12-23T10:00:00.000Z',
    peaks: {},
  });
  expect(view({ rounds }).used.since).toBeNull();
  expect(view({ rounds: [aRound({ eur: null })] }).used.eur).toBeNull();
});

it('has the largest context of each part over all rounds', () => {
  const rounds = [
    aRound({ peaks: { understand: 40, build: 90, review: 20 } }),
    aRound({ peaks: { build: 70, review: 30 } }),
    aRound(),
  ];
  expect(view({ rounds }).used.peaks).toEqual({
    understand: 40,
    build: 90,
    review: 30,
  });
});

it('tells pull requests that were opened from those that were linked', () => {
  const pull = (id: number) => ({
    id,
    url: `https://example.com/${id}`,
    repositoryId: 'secret-id',
    project: 'Shop',
    repo: 'shop-api',
    status: 'active' as const,
    isDraft: false,
  });
  expect(
    view({
      state: 'opened',
      pulls: [pull(1), pull(2)],
      linkedPulls: ['https://example.com/2'],
    }).pulls.map((p) => p.how),
  ).toEqual(['opened', 'linked']);
});

it('knows a pull request as the task does', () => {
  const pull = (id: number) => ({
    id,
    url: `https://example.com/${id}`,
    repositoryId: 'r',
    project: 'Shop',
    repo: 'shop-api',
    status: 'active' as const,
    isDraft: false,
  });
  const task = {
    id: 't1',
    workspaces: [
      {
        id: 'home',
        repoId: 'r1',
        name: 'Shop API',
        branch: 'x',
        pull: { url: 'https://example.com/1', status: 'completed' as const },
      },
    ],
  };
  const v = view({ state: 'opened', pulls: [pull(1), pull(2)] }, { task });
  expect(v.pulls.map((p) => p.status)).toEqual(['completed', 'active']);
});

it('has the tags people gave the item, without the bot’s own', () => {
  const itemTags = [
    'triaged',
    'size-s',
    'Implementer-Clear',
    'implementer-checking-3fa9c1',
  ];
  expect(view({ itemTags }).itemTags).toEqual(['triaged', 'size-s']);
  expect(view({}).itemTags).toEqual([]);
});

it('says how the tab of a take over goes on', () => {
  const rounds = [aRound({ session: 's1' })];
  const b = {
    state: 'taken-over' as const,
    agent: 'claude' as const,
    model: 'claude-code:sonnet',
    rounds,
  };
  expect(view(b).tabNote).toBe(
    'The tab goes on in the bot’s conversation, with the bot’s model (Sonnet).',
  );
  expect(view({ ...b, agent: 'opencode', model: 'lab/m1' }).tabNote).toBe(
    'The tab goes on in the bot’s conversation, with the bot’s model (lab/m1) and your own OpenCode settings.',
  );
  expect(view({ ...b, rounds: [] }).tabNote).toBe(
    'The tab starts a new conversation.',
  );
  expect(view({ ...b, state: 'opened' }).tabNote).toBeNull();
});

it('says that the tab has a conversation of its own when the bot’s is not there, or was not when it opened', () => {
  const b = { state: 'ready' as const, rounds: [aRound({ session: 's1' })] };
  const GOES_ON = expect.stringContaining('goes on in the bot’s conversation');
  const NEW = 'The tab starts a new conversation.';
  expect(view(b).tabNote).toEqual(GOES_ON);
  expect(view(b, { sessionGone: () => true }).tabNote).toBe(NEW);
  expect(view(b, { sessionGone: () => false }).tabNote).toEqual(GOES_ON);
  const tabs = (...own: boolean[]) => ({
    ...b,
    steers: [aSteer({ tabs: own.map((x, i) => ({ id: `t${i}`, own: x })) })],
  });
  expect(view(tabs(false)).tabNote).toEqual(GOES_ON);
  expect(view(tabs(false, true)).tabNote).toBe(NEW);
});

it('looks whether the bot’s conversation is gone only when the tab note is shown', () => {
  const sessionGone = vi.fn(() => true);
  const b = { rounds: [aRound({ session: 's1' })] };
  expect(view({ ...b, state: 'opened' }, { sessionGone }).tabNote).toBeNull();
  expect(view({ state: 'ready', rounds: [] }, { sessionGone }).tabNote).toBe(
    NEW_CONVERSATION,
  );
  expect(sessionGone).not.toHaveBeenCalled();
  expect(view({ ...b, state: 'ready' }, { sessionGone }).tabNote).toBe(
    NEW_CONVERSATION,
  );
  expect(sessionGone).toHaveBeenCalledTimes(1);
});

it('shows the comment and the tags only of a build that wrote them', () => {
  const stuck = {
    state: 'stuck' as const,
    stuck: { reason: 'No API.', question: null },
  };
  const f = { comment: 'I built this but could not finish it.' };
  expect(view(stuck, f)).toMatchObject({
    stuck: { comment: f.comment },
    tags: ['implementer-check-failed'],
  });
  expect(view({ ...stuck, practising: true }, f)).toMatchObject({
    stuck: { comment: null },
    tags: [],
  });
  expect(view({ state: 'ready' }).tags).toEqual(['implementer-working']);
});

describe('the task’s row', () => {
  const work = (b: Partial<Build>, f: Partial<BuildFacts> = {}) => {
    const w = taskWork(aBuild(b), facts(f));
    return w && [w.state, w.yours, w.says];
  };
  it('says what the bot does there', () => {
    expect(work({}, { going: true })).toEqual([
      'busy',
      false,
      'Bot is building',
    ]);
    expect(work({ state: 'ready' })).toEqual([
      'waiting',
      true,
      'Bot is done, your turn',
    ]);
    expect(work({ state: 'stuck' })).toEqual(['stuck', true, 'Bot is stuck']);
    expect(work({ state: 'waiting', waitsFor: 'person' })).toEqual([
      'waiting',
      true,
      'Bot needs you',
    ]);
    expect(work({ state: 'waiting' }, { wait: 'paused' })).toEqual([
      'waiting',
      false,
      'Bot is paused',
    ]);
    for (const state of ['opened', 'taken-over', 'let-go', 'failed'] as const)
      expect(work({ state })).toBeNull();
  });
});

it('has how long each step took, and null for a build from before that was kept', () => {
  const round = aRound({ checkMs: 5000 });
  const v = view({ setupMs: 1000, beforeMs: 2000, rounds: [round] });
  expect(v.took).toEqual({ setupMs: 1000, beforeMs: 2000 });
  expect(v.rounds[0].check.workedMs).toBe(5000);
  const old = view({ rounds: [aRound()] });
  expect(old.took).toEqual({ setupMs: null, beforeMs: null });
  expect(old.rounds[0].check.workedMs).toBeNull();
});
