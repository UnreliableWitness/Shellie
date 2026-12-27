import type { Build, Steer } from '../../shared/botBuild';
import type { BuildLive, BuildLogLine, BuildNow } from '../../shared/buildLive';
import {
  buildView,
  type BotWork,
  type BuildFacts,
  type BuildingView,
  type BuildView,
  type BuildWait,
  taskWork,
  YOU_HAVE_IT,
  YOU_STOPPED,
} from '../../shared/buildView';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aTest,
  anUnderstanding,
} from '../../main/test-helpers/build';
import { implementerCard, implementRun, botsView } from './botFixtures';

/**
 * Builds as the pages get them, one for each state of the mockups and the others there are. They are made by the
 * function main uses, so what a fixture says it can do is what a real build in that state can.
 */

const AT = (time: string) => `2026-12-23T${time}:00.000Z`;
const MIN = 60_000;

/** The task the sample builds work in. */
export const BUILD_TASK = 'task-1423';

type Sample = { build: Build; facts: BuildFacts };

const REPOS = [
  { id: 'home', repoId: 'r-api', name: 'shop-api' },
  { id: 'web', repoId: 'r-web', name: 'shop-web' },
];

const sample = (
  over: Partial<Build>,
  facts: Partial<BuildFacts> = {},
): Sample => {
  const build = aBuild({
    id: 'b1423',
    project: 'c1',
    // The run of `implementRun`, so its page is the build's.
    runId: 'im1',
    item: {
      repo: null,
      itemId: 1423,
      type: 'Bug',
      title: 'Discount is lost when the basket is edited',
      url: 'https://dev.azure.com/shop/Shop/_workitems/edit/1423',
    },
    model: 'claude-code:sonnet',
    itemTags: ['triaged', 'size-s', 'implementer-clear'],
    taskId: BUILD_TASK,
    criteria: [
      {
        text: 'Changing a quantity keeps the discount and recalculates the total',
        from: 'the item',
      },
      {
        text: 'Removing a product recalculates the discount over what is left',
        from: 'a comment',
      },
      {
        text: 'An expired code is taken off, with the message the checkout uses',
        from: 'Discounts (brain page)',
      },
    ],
    repositories: ['shop-api', 'shop-web'],
    approach: 'Keep the code with the basket, as the checkout does.',
    baseline: [
      aTest({ repoId: 'r-api', passed: 412 }),
      aTest({ repo: 'shop-web', repoId: 'r-web', passed: 88 }),
    ],
    startedAt: AT('14:12'),
    ...over,
  });
  const holds = build.state === 'running' || build.state === 'waiting';
  return {
    build,
    facts: {
      going: build.state === 'running',
      wait: null,
      laneTaken: holds,
      task: {
        id: BUILD_TASK,
        workspaces: REPOS.filter((r) =>
          build.repositories.includes(r.name),
        ).map((r) => ({ ...r, branch: 'fix/1423-discount-lost' })),
      },
      folders: [],
      comment: null,
      owed: null,
      ...facts,
    },
  };
};

const OPEN_ROUND = aRound({
  session: 'session-of-the-builder',
  startedAt: AT('14:16'),
  callAt: AT('14:16'),
  tokens: 1_900_000,
  eur: 1.4,
});
const REPORT = aDone({
  criteria: [
    {
      criterion: 1,
      did: 'The basket keeps its code.',
      proof: 'New test in basket.test.ts',
    },
    {
      criterion: 2,
      did: 'The discount is worked out again.',
      proof: 'New test in basket.test.ts',
    },
    {
      criterion: 3,
      did: 'The code is taken off.',
      proof: 'Read in the code, no test',
    },
  ],
  evidence: [
    {
      ran: 'npx vitest run src/basket.test.ts',
      saw: 'The new test failed before the change (discount null) and passes now, with 12 others.',
    },
  ],
  route: [
    {
      did: 'Wrote a test that fails first.',
      idea: 'wiki/way-basket.md',
      instead: null,
    },
    {
      did: 'Kept the code on the basket and worked the discount out there.',
      idea: null,
      instead: 'The way fixes the screen; the total is wrong in the API too.',
    },
  ],
  leftOut: [
    { idea: 'wiki/way-money.md', step: 3, why: 'There is no invoice here.' },
  ],
  summary:
    'The discount was dropped because editing a line made a new basket without its code. The basket now keeps the code and works the discount out again.',
  unchecked: [
    'The message for an expired code was not looked at in a browser.',
  ],
});
const GREEN = ['shop-api', 'shop-web'].flatMap((repo, i) => [
  aCheck({ repo, what: 'committed', says: '2 commits.' }),
  aCheck({
    repo,
    says: 'The tests pass.',
    test: aTest({ repo, passed: i === 0 ? 414 : 88 }),
  }),
]);
const NOTE = aFinding({
  id: 'r2-1',
  kind: 'note',
  file: 'src/totals.ts',
  line: 31,
  says: 'The same rounding is written twice.',
});
const REVIEW = {
  ...aReview([NOTE]),
  criteria: [
    {
      criterion: 1,
      met: true,
      says: 'The new test shows it.',
      shows: [{ repo: 'shop-api', file: 'src/basket.test.ts', line: 40 }],
      noLines: false,
    },
    {
      criterion: 2,
      met: true,
      says: 'The new test shows it.',
      shows: [{ repo: 'shop-api', file: 'src/basket.test.ts', line: 62 }],
      noLines: false,
    },
    {
      criterion: 3,
      met: true,
      says: 'It reads right, and no test runs it.',
      shows: [],
      noLines: true,
    },
  ],
};
const ROUNDS = [
  aRound({
    startedAt: AT('14:16'),
    endedAt: AT('14:44'),
    tokens: 2_000_000,
    eur: 1.6,
    reviewTokens: 300_000,
    reviewEur: 0.2,
    workedMs: 22 * MIN,
    reviewMs: 5 * MIN,
    report: REPORT,
    checks: GREEN,
    review: aReview([aFinding({ says: 'An empty basket throws.' })]),
  }),
  aRound({
    startedAt: AT('14:44'),
    endedAt: AT('15:00'),
    tokens: 1_100_000,
    eur: 0.8,
    reviewTokens: 200_000,
    reviewEur: 0.1,
    workedMs: 16 * MIN,
    reviewMs: 5 * MIN,
    report: REPORT,
    checks: GREEN,
    review: REVIEW,
  }),
];
const LOOKED: Partial<Build> = {
  ideas: [
    {
      page: 'wiki/way-money.md',
      when: 'an amount changes',
      as: 'rule',
      ended: 0,
      good: 0,
    },
    {
      page: 'wiki/way-basket.md',
      when: 'the basket shows a wrong total',
      as: 'worked',
      ended: 6,
      good: 5,
    },
  ],
  understanding: anUnderstanding({
    cause: 'Editing a line makes a new basket, and its code is not copied.',
    saw: [
      {
        ran: 'src/basket.ts',
        saw: 'editLine() returns a basket without code.',
      },
    ],
    plan: [
      { do: 'Prove it with a test.', idea: 'wiki/way-basket.md' },
      { do: 'Keep the code on the basket.', idea: null },
    ],
  }),
};
const READY: Partial<Build> = {
  ...LOOKED,
  step: 'pull-request',
  state: 'ready',
  rounds: ROUNDS,
  endedAt: AT('15:00'),
};
const PULLS: Build['pulls'] = REPOS.map((r, i) => ({
  id: 318 + i,
  url: `https://dev.azure.com/shop/Shop/_git/${r.name}/pullrequest/${318 + i}`,
  repositoryId: r.repoId,
  project: 'Shop',
  repo: r.name,
  status: 'active',
  isDraft: false,
}));

const aSteer = (over: Partial<Steer>): Steer => ({
  from: AT('14:20'),
  until: null,
  was: { state: 'waiting', waitsFor: 'restart', reason: null },
  left: [],
  note: null,
  commits: [],
  files: [],
  changed: false,
  told: false,
  refused: null,
  direction: null,
  ...over,
});

const waiting = (
  waitsFor: Build['waitsFor'],
  wait: BuildWait | null = null,
  reason: string | null = null,
) =>
  sample(
    {
      state: 'waiting',
      waitsFor,
      reason,
      rounds: [{ ...OPEN_ROUND, callAt: null, workedMs: 22 * MIN }],
    },
    { wait },
  );

const RED = aTest({
  result: 'failed',
  exitCode: 1,
  passed: 413,
  failed: 1,
  failing: ['checkout > an order with two codes'],
  output: 'checkout > an order with two codes\nexpected 80 to be 72',
});
const STUCK_REASON =
  'The checkout test expects the old total for an order with two codes. I could not tell which of the two is right.';
const STUCK_QUESTION =
  'Do two codes on one order add up, or does the best one win?';

const stuck = () =>
  sample(
    {
      state: 'stuck',
      endedAt: AT('15:31'),
      stuck: { reason: STUCK_REASON, question: STUCK_QUESTION },
      rounds: [0, 1, 2].map((i) =>
        aRound({
          startedAt: AT(`14:${16 + i * 15}`),
          endedAt: AT(`14:${31 + i * 14}`),
          tokens: i === 0 ? 2_000_000 : 1_600_000,
          eur: 1.3,
          workedMs: 25 * MIN,
          report: REPORT,
          checks: [
            aCheck({ what: 'committed', says: '1 commit.' }),
            aCheck({
              state: 'failed',
              says: '1 of 414 tests fails.',
              test: RED,
            }),
          ],
        }),
      ),
    },
    {
      comment: `I built this but could not finish it. Two of the three points work. ${STUCK_REASON}\n\n${STUCK_QUESTION}\n\nThe work is in a task on the computer it ran on. No pull request was made.\n\nImplementer, by Shellie`,
    },
  );

const TIDYING: NonNullable<Build['tidy']> = {
  round: 1,
  at: 'working',
  came: null,
  begun: true,
  workedMs: 0,
  left: null,
  shared: false,
  stayed: null,
  free: false,
  files: 0,
  aside: [],
};

const SAMPLES = {
  /** Board 1 and 4. */
  building: () => sample({ rounds: [OPEN_ROUND] }),
  /** It looks for the cause; nothing is built yet. */
  understanding: () =>
    sample({
      ...LOOKED,
      understanding: anUnderstanding({
        at: 'working',
        came: null,
        cause: null,
        saw: [],
        plan: [],
      }),
      rounds: [OPEN_ROUND],
    }),
  settingUp: () =>
    sample({ step: 'task', setUp: false, started: false, baseline: [] }),
  /** Its setup was cut off by a pause after some minutes, and goes on. */
  settingUpAgain: () =>
    sample({
      step: 'task',
      setUp: false,
      setupMs: 7 * MIN,
      started: false,
      baseline: [],
    }),
  /** Its task is made; the tests before the change run. */
  testingBefore: () =>
    sample({ step: 'task', setupMs: 7 * MIN, baseline: [], before: [] }),
  /** The builder says it is done, and Shellie looks for itself. */
  checking: () =>
    sample({
      setupMs: 7 * MIN,
      beforeMs: 4 * MIN,
      rounds: [
        {
          ...OPEN_ROUND,
          callAt: null,
          workedMs: 22 * MIN,
          report: REPORT,
        },
      ],
    }),
  /** The agent goes over its own change once more, after a good check. */
  tidying: () =>
    sample({
      setupMs: 7 * MIN,
      beforeMs: 4 * MIN,
      step: 'review',
      tidy: TIDYING,
      rounds: [
        {
          ...OPEN_ROUND,
          callAt: AT('14:40'),
          workedMs: 22 * MIN,
          checkMs: 2 * MIN,
          report: REPORT,
          checks: GREEN,
        },
      ],
    }),
  /** It did not end well: back to the version before, with what was there kept. */
  tidiedBack: () =>
    sample({
      step: 'review',
      tidy: {
        ...TIDYING,
        at: 'over',
        came: 'time',
        aside: [
          {
            repo: 'shop-api',
            repoId: 'r-api',
            ref: 'refs/shellie/aside/b1423/r-api',
            commit: '3f1c2ab',
            files: ['basket/discount.ts', 'basket/my notes.txt'],
            gone: ['basket/old-money.ts'],
            more: 0,
            loose: 2,
          },
        ],
      },
      rounds: [
        {
          ...OPEN_ROUND,
          workedMs: 22 * MIN,
          checkMs: 2 * MIN,
          callAt: AT('14:40'),
          report: REPORT,
          checks: GREEN,
        },
      ],
    }),
  reviewing: () =>
    sample({
      step: 'review',
      rounds: [
        {
          ...OPEN_ROUND,
          workedMs: 22 * MIN,
          callAt: AT('14:40'),
          report: REPORT,
          checks: GREEN,
        },
      ],
    }),
  /** Board 2, in two repositories. */
  ready: () => sample(READY),
  /** Board 3. */
  stuck,
  /** Its item could not be told yet that it is stuck. */
  stuckUntold: () => {
    const s = stuck();
    return {
      ...s,
      facts: {
        ...s.facts,
        owed: 'The work item does not show this yet: The connection was lost. Shellie tries again by itself.',
      },
    };
  },
  /** Every round was built well, and the review found something to fix each time. */
  stuckOnReview: () =>
    sample({
      state: 'stuck',
      endedAt: AT('15:20'),
      stuck: {
        reason:
          'Not done after 3 rounds. src/basket.ts: An empty basket throws.',
        question: null,
      },
      rounds: [ROUNDS[0], ROUNDS[0], ROUNDS[1]].map((r, i) => ({
        ...r,
        startedAt: AT(`14:${16 + i * 20}`),
        review: {
          ...REVIEW,
          findings: [aFinding({ id: `r${i + 1}-1` })],
        },
      })),
    }),
  /** The review of its second round ran into the limit twice. */
  reviewNotDone: () =>
    sample({
      step: 'review',
      state: 'stuck',
      endedAt: AT('15:20'),
      stuck: {
        reason:
          'The review used up a whole limit twice and was not done. This item is too big for the limit.',
        question: null,
      },
      rounds: [ROUNDS[0], { ...ROUNDS[1], review: null }],
    }),
  waitsForLimit: () => waiting('limit', 'build-limit'),
  waitsPaused: () => waiting('paused', 'paused'),
  /** Its bot was switched off with the build half done. */
  waitsOff: () => {
    const s = waiting('paused', 'off');
    return { ...s, facts: { ...s.facts, standsStill: true } };
  },
  /** Its bot was put back to practising. */
  waitsPractising: () => waiting('paused', 'practising'),
  waitsForConnection: () => waiting('restart', 'tracker'),
  waitsForPerson: () =>
    waiting(
      'person',
      null,
      'shop-api: The test command waits for your yes in the repository’s settings.',
    ),
  /** A person pressed Stop. */
  stopped: () => waiting('person', null, YOU_STOPPED),
  waitsForComputer: () =>
    waiting('computer', 'later', 'Claude Code went quiet.'),
  /** One repository, that has no test command. */
  noTestCommand: () => {
    const none = aTest({
      command: null,
      result: 'no-command',
      exitCode: null,
      passed: null,
      failed: null,
      failing: null,
      output: '',
    });
    return sample({
      ...READY,
      repositories: ['shop-api'],
      baseline: [{ ...none, repoId: 'r-api' }],
      rounds: [
        {
          ...ROUNDS[1],
          checks: [
            aCheck({ what: 'committed', says: '1 commit.' }),
            aCheck({
              state: 'skipped',
              says: 'Shellie knows no test command here.',
              test: none,
            }),
          ],
        },
      ],
    });
  },
  /** The tests were red before the change, in the same way. */
  redBefore: () =>
    sample({
      ...READY,
      repositories: ['shop-api'],
      baseline: [{ ...RED, repoId: 'r-api' }],
      rounds: [
        {
          ...ROUNDS[1],
          checks: [
            aCheck({ what: 'committed', says: '1 commit.' }),
            aCheck({
              state: 'as-before',
              redBefore: true,
              compared: true,
              says: 'The same test failed before the change.',
              test: RED,
            }),
          ],
        },
      ],
    }),
  practising: () => sample({ ...READY, practising: true, started: false }),
  /** One of its two pull requests could not be opened. */
  halfOpened: () =>
    sample({
      ...READY,
      pulls: PULLS.slice(0, 1),
      reason: 'The connection was lost.',
    }),
  /** After a Try again, with what was answered. */
  secondTry: () => {
    const { build } = stuck();
    return sample({
      rounds: [...build.rounds, OPEN_ROUND],
      roundsBefore: build.rounds.length,
      replies: ['The best one wins.'],
    });
  },
  /** One was there already. */
  opened: () =>
    sample({
      ...READY,
      state: 'opened',
      pulls: PULLS,
      linkedPulls: [PULLS[1].url],
    }),
  /** One of its two pull requests is merged. */
  oneMerged: () =>
    sample({
      ...READY,
      state: 'opened',
      pulls: [{ ...PULLS[0], status: 'completed' }, PULLS[1]],
    }),
  /** Built and reviewed, and then its task was removed. */
  readyNoTask: () => sample(READY, { task: null }),
  stuckNoTask: () => {
    const { build, facts } = stuck();
    return { build, facts: { ...facts, task: null } };
  },
  /** A person took it over while it built, and its agent works for them now. */
  youHaveIt: () => {
    const { build, facts } = waiting('person', null, YOU_HAVE_IT);
    return {
      build: { ...build, steers: [aSteer({ from: AT('14:40') })] },
      facts: { ...facts, working: true },
    };
  },
  /** Taken over when it was ready, and forgotten: other builds go on. */
  youHaveReady: () =>
    sample(
      {
        ...READY,
        steers: [
          aSteer({
            from: AT('15:40'),
            was: { state: 'ready', waitsFor: null, reason: null },
          }),
        ],
      },
      { forgotten: true },
    ),
  /** Handed back once with a word for the bot, and once with only a changed file. */
  steered: () =>
    sample({
      rounds: [
        { ...OPEN_ROUND, endedAt: AT('14:32') },
        { ...OPEN_ROUND, startedAt: AT('14:32'), callAt: AT('14:32') },
      ],
      roundsBefore: 1,
      steers: [
        aSteer({
          from: AT('14:20'),
          until: AT('14:32'),
          told: true,
          note: 'The export page is not part of this.',
          direction:
            'Use the exporter that is there instead of a new one.\nLeave the CSV columns as they are.',
        }),
        aSteer({
          from: AT('14:36'),
          until: AT('14:38'),
          told: true,
          changed: true,
          files: ['shop-api/export.ts'],
        }),
      ],
    }),
  takenOver: () =>
    sample({
      state: 'taken-over',
      rounds: [OPEN_ROUND],
      reason: 'A person took it over.',
      endedAt: AT('14:40'),
    }),
  letGo: () =>
    sample(
      {
        state: 'let-go',
        rounds: [OPEN_ROUND],
        reason: 'The work item is assigned to somebody else now.',
        endedAt: AT('14:40'),
      },
      { task: null },
    ),
  failed: () =>
    sample(
      {
        step: 'task',
        state: 'failed',
        setUp: false,
        started: false,
        baseline: [],
        reason: 'npm ci ended with 1.',
        endedAt: AT('14:15'),
      },
      { task: null },
    ),
  /** The second in a row whose setup failed. */
  failedAgain: () =>
    sample(
      {
        step: 'task',
        state: 'failed',
        setUp: false,
        started: false,
        baseline: [],
        reason: 'npm ci ended with 1.',
        endedAt: AT('14:15'),
      },
      { task: null, holdsRepository: true },
    ),
} satisfies Record<string, () => Sample>;

export type BuildSample = keyof typeof SAMPLES;
export const BUILD_SAMPLES = Object.keys(SAMPLES) as BuildSample[];

/** A build as a page gets it. `over` changes the view alone. */
export const sampleBuild = (
  name: BuildSample,
  over: Partial<BuildView> = {},
): BuildView => {
  const { build, facts } = SAMPLES[name]();
  return { ...buildView(build, facts), ...over };
};

/** What `bot:work` says while the sample is the only build. */
export const sampleWork = (name: BuildSample): BotWork => {
  const { build, facts } = SAMPLES[name]();
  const work = taskWork(build, facts);
  return work ? { [BUILD_TASK]: work } : {};
};

/** The lane beside `builds`: 1.9 million of the day's 20 million tokens used. */
export const sampleBuilding = (
  builds: BuildView[] = [],
  over: Partial<BuildingView> = {},
): BuildingView => {
  const b = builds.find((x) => x.state === 'running' || x.state === 'waiting');
  return {
    limits: {
      implementer: {
        limit: { kind: 'tokens', perDay: 20_000_000 },
        used: { tokens: 1_900_000, eur: 3 },
      },
    },
    current: b
      ? {
          id: b.id,
          project: 'Shop',
          here: true,
          itemId: b.item.itemId,
          itemTitle: b.item.title,
          going: b.state === 'running',
          waits: b.waits,
        }
      : null,
    resting: [],
    newer: null,
    opencode: null,
    ...over,
  };
};

/** The bots of a project whose Implementer has these builds, with the runs that found their items clear. */
export const buildingView = (...names: BuildSample[]) => {
  const builds = names.map((n, i) =>
    sampleBuild(
      n,
      i === 0 ? {} : { id: `b1423-${i}`, runId: `im1-${i}`, taskId: null },
    ),
  );
  return botsView({
    project: 'Shop',
    bots: [implementerCard()],
    runs: builds.map((b) => implementRun({ result: 'clear' }, { id: b.runId })),
    builds,
    building: sampleBuilding(builds),
  });
};

const NONE: BuildLive = {
  seq: 1,
  now: null,
  output: null,
  lines: [],
  going: true,
};

/**
 * What goes on in a build, for each part of it: the build with the answer of `build:log`. Its times are before `at`,
 * so that a page counts on from there.
 */
export function liveSamples(at = Date.now()) {
  const ago = (min: number) => new Date(at - min * MIN).toISOString();
  const now = (over: Partial<BuildNow> & Pick<BuildNow, 'what'>): BuildNow => ({
    repo: null,
    round: 0,
    detail: null,
    since: ago(4),
    limitMs: null,
    spoken: true,
    heardAt: ago(0),
    quietMs: null,
    ...over,
  });
  const log = (
    ...lines: [
      min: number,
      line: Omit<BuildLogLine, 'n' | 'at' | 'who'> & Partial<BuildLogLine>,
    ][]
  ): BuildLogLine[] =>
    lines.map(([min, l], i) => ({
      who: 'shellie',
      at: ago(min),
      ...l,
      n: i + 1,
    }));
  type Line = Parameters<typeof log>[number];
  const shift = (by: number, lines: Line[]): Line[] =>
    lines.map(([min, l]) => [min + by, l]);
  const phase = (text: string, over: Partial<BuildLogLine> = {}) => ({
    kind: 'phase' as const,
    text,
    ...over,
  });
  const step = (text: string, ms: number) => ({
    kind: 'step' as const,
    text,
    ms,
  });
  const mark = (text: string, over: Partial<BuildLogLine> = {}) => ({
    kind: 'mark' as const,
    text,
    ...over,
  });
  const did = (text: string) => ({
    who: 'builder' as const,
    kind: 'did' as const,
    text,
  });
  const said = (text: string) => ({
    who: 'builder' as const,
    kind: 'said' as const,
    text,
  });

  const MADE: Line[] = [
    [12, phase('Making the worktree', { ms: 95_000, tone: 'good' })],
    [12, step('Fetch base', 31_000)],
    [11.5, step('Create branch and worktree', 64_000)],
  ];
  const SET_UP: Line[] = [
    [10.4, phase('Running the project’s setup', { ms: 6 * MIN, tone: 'good' })],
    [10.4, step('Copy files', 1200)],
    [10.3, step('npm ci (1 of 2)', 5 * MIN)],
    [5.3, step('npm run build (2 of 2)', 52_000)],
    [4.4, phase('Starting the work item', { ms: 1900, tone: 'good' })],
  ];
  const BEFORE: Line[] = [
    [
      4.3,
      phase('The tests before the change in shop-api: 412 passed', {
        ms: 3 * MIN,
        tone: 'good',
      }),
    ],
    [
      1.3,
      phase('The tests before the change in shop-web: 88 passed', {
        ms: 41_000,
        tone: 'good',
      }),
    ],
  ];
  const BUILDING: Line[] = [
    [0.6, mark('Round 1 of at most 3 begins')],
    [0.6, phase('The builder works', { open: true })],
    [0.5, did('Reading basket/basket.ts')],
    [
      0.4,
      said(
        'The basket makes a new object when a line changes, and leaves the code out.',
      ),
    ],
    [0.3, did('Editing basket/discount.ts')],
    [0.1, did('npm test -- --run basket/discount.test.ts')],
  ];
  const BUILT: Line[] = [
    ...shift(22, [...MADE, ...SET_UP, ...BEFORE]),
    [22.6, mark('Round 1 of at most 3 begins')],
    [22.6, phase('The builder works', { ms: 20 * MIN })],
    [22.5, did('Reading basket/basket.ts')],
    [
      22.4,
      said(
        'The basket makes a new object when a line changes, and leaves the code out.',
      ),
    ],
    [20, did('Editing basket/discount.ts')],
    [4, did('git commit -am "Keep the discount when the basket is edited"')],
    [2.5, mark('The builder says it is done')],
    [2.5, phase('Looking at the commits', { ms: 1400, tone: 'good' })],
  ];

  return {
    worktree: {
      b: sampleBuild('settingUp'),
      live: {
        ...NONE,
        now: now({
          what: 'worktree',
          detail: 'Create branch and worktree',
          since: ago(1.2),
          limitMs: 60 * MIN,
          quietMs: 5 * MIN,
        }),
        // Git shows its progress in a terminal only.
        output: {
          command: null,
          terminalId: null,
          lines: [
            '$ git worktree add -b fix/1423-discount-lost shop-api origin/main',
          ],
        },
        lines: log(
          [1.2, phase('Making the worktree', { open: true })],
          [1.2, step('Fetch base', 31_000)],
          [
            0.7,
            { kind: 'step', text: 'Create branch and worktree', open: true },
          ],
        ),
      },
    },
    setup: {
      b: sampleBuild('settingUp'),
      live: {
        ...NONE,
        now: now({
          what: 'setup',
          detail: 'npm ci (1 of 2)',
          limitMs: 60 * MIN,
          since: ago(6.4),
        }),
        output: {
          command: null,
          terminalId: 'setup-tab',
          lines: [
            '$ npm ci',
            'npm warn deprecated inflight@1.0.6: This module is not supported',
            'npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported',
            'npm warn deprecated rimraf@3.0.2: Rimraf versions prior to v4 are no longer supported',
            '[#########.........] reify:typescript: timing reifyNode:node_modules/typescript',
          ],
        },
        lines: log(
          ...shift(-2.6, MADE),
          [6.4, phase('Running the project’s setup', { open: true })],
          [6.4, step('Copy files', 1200)],
          [6.3, { kind: 'step', text: 'npm ci (1 of 2)', open: true }],
        ),
      },
    },
    /** The setup goes on after a pause: its time so far is known, and it is not done. */
    setupAgain: {
      b: sampleBuild('settingUpAgain'),
      live: {
        ...NONE,
        now: now({
          what: 'setup',
          detail: 'npm ci (1 of 2)',
          limitMs: 53 * MIN,
          since: ago(1.6),
        }),
        output: {
          command: null,
          terminalId: 'setup-tab',
          lines: [
            '$ npm ci',
            'npm warn deprecated inflight@1.0.6: This module is not supported',
          ],
        },
        lines: log(
          ...shift(-1.2, MADE),
          [
            9.2,
            phase('Running the project’s setup, stopped', { ms: 5.4 * MIN }),
          ],
          [
            9.1,
            {
              kind: 'step',
              text: 'npm ci (1 of 2), stopped',
              ms: 5.3 * MIN,
            },
          ],
          [3.8, mark('It was stopped, and goes on later')],
          [1.7, mark('It goes on')],
          [1.6, phase('Running the project’s setup', { open: true })],
          [1.6, { kind: 'step', text: 'npm ci (1 of 2)', open: true }],
        ),
      },
    },
    testsBefore: {
      b: sampleBuild('testingBefore'),
      live: {
        ...NONE,
        now: now({
          what: 'tests-before',
          repo: 'shop-web',
          limitMs: 30 * MIN,
        }),
        output: {
          command: 'npm test',
          terminalId: null,
          lines: Array.from({ length: 24 }, (_, i) =>
            i % 6 === 5
              ? ` ✓ src/checkout/part-${i}.test.ts (${i + 3} tests) 2.1s`
              : ` ✓ src/basket/part-${i}.test.ts (${i + 2} tests) ${i * 17 + 12}ms`,
          ),
        },
        lines: log(
          ...shift(4, [...MADE, ...SET_UP]),
          [
            8.3,
            phase('The tests before the change in shop-api: 412 passed', {
              ms: 4.3 * MIN,
              tone: 'good',
            }),
          ],
          [
            4,
            phase('Running the tests before the change in shop-web', {
              open: true,
            }),
          ],
        ),
      },
    },
    firstRound: {
      b: sampleBuild('building'),
      live: {
        ...NONE,
        now: now({
          what: 'agent',
          round: 1,
          since: ago(0.6),
          limitMs: 60 * MIN,
        }),
        lines: log(...MADE, ...SET_UP, ...BEFORE, ...BUILDING),
      },
    },
    check: {
      b: sampleBuild('checking'),
      live: {
        ...NONE,
        now: now({
          what: 'tests',
          repo: 'shop-api',
          round: 1,
          since: ago(2.4),
          limitMs: 30 * MIN,
        }),
        output: {
          command: 'npm test',
          terminalId: null,
          lines: [
            '> shop-api@4.2.0 test',
            '> vitest run',
            '',
            ' ✓ src/basket.test.ts (62 tests) 812ms',
            ' ✗ src/checkout.test.ts (31 tests | 1 failed) 2204ms',
          ],
        },
        lines: log(...BUILT, [
          2.4,
          phase('Running the tests in shop-api', { open: true }),
        ]),
      },
    },
    review: {
      b: sampleBuild('reviewing'),
      live: {
        ...NONE,
        now: now({
          what: 'review',
          round: 1,
          since: ago(0.3),
          limitMs: 30 * MIN,
          quietMs: 10 * MIN,
          spoken: false,
        }),
        lines: log(
          ...BUILT,
          [
            2.4,
            phase('The tests in shop-api: 414 passed', {
              ms: 2 * MIN,
              tone: 'good',
            }),
          ],
          [0.4, mark('Round 1 passed the check', { tone: 'good' })],
          [0.3, phase('The reviewer reads the change', { open: true })],
        ),
      },
    },
    tidy: {
      b: sampleBuild('tidying'),
      live: {
        ...NONE,
        now: now({
          what: 'tidy',
          round: 1,
          since: ago(1.6),
          limitMs: 20 * MIN,
        }),
        lines: log(
          ...shift(2, BUILT),
          [
            4.4,
            phase('The tests in shop-api: 414 passed', {
              ms: 2 * MIN,
              tone: 'good',
            }),
          ],
          [1.7, mark('Round 1 passed the check', { tone: 'good' })],
          [1.6, phase('Tidying up the change', { open: true })],
          [1.4, did('Reading basket/money.ts')],
          [
            0.8,
            said(
              'There is a helper that rounds amounts already, so the new one can go.',
            ),
          ],
          [0.3, did('Editing basket/discount.ts')],
        ),
      },
    },
    /** The builder said nothing for minutes. */
    quiet: {
      b: sampleBuild('building'),
      live: {
        ...NONE,
        now: now({
          what: 'agent',
          round: 1,
          since: ago(9),
          heardAt: ago(3.2),
          limitMs: 60 * MIN,
          quietMs: 10 * MIN,
        }),
        lines: log(
          ...shift(9, [...MADE, ...SET_UP, ...BEFORE]),
          ...shift(8.4, BUILDING.slice(0, 2)),
          ...shift(3.1, BUILDING.slice(2)),
        ),
      },
    },
  } satisfies Record<string, { b: BuildView; live: BuildLive }>;
}
export type LiveSample = keyof ReturnType<typeof liveSamples>;
