import type { Build } from '../../shared/botBuild';
import {
  buildView,
  type BotWork,
  type BuildFacts,
  type BuildingView,
  type BuildView,
  type BuildWait,
  taskWork,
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
      doing: null,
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
const DOING: BuildFacts['doing'] = {
  says: 'Editing basket/discount.ts',
  before: ['Running npm test', 'Reading basket/basket.ts'],
};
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
const READY: Partial<Build> = {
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

const SAMPLES = {
  /** Board 1 and 4. */
  building: () => sample({ rounds: [OPEN_ROUND] }, { doing: DOING }),
  settingUp: () =>
    sample({ step: 'task', setUp: false, started: false, baseline: [] }),
  reviewing: () =>
    sample(
      {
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
      },
      { doing: { says: 'Reading src/basket.ts', before: [] } },
    ),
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
    limits: { implementer: { perDay: 20_000_000, used: 1_900_000 } },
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

/** A build of a newer Shellie: it cannot be shown, and nothing else is built. */
export const newerBuilding = (): BuildingView =>
  sampleBuilding([], {
    newer:
      'A newer Shellie began a build here that this one cannot read. Update Shellie to see it; until then nothing else is built.',
  });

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
