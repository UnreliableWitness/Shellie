import type {
  Build,
  BuildReport,
  BuildRound,
  CheckOutcome,
  Finding,
  ReviewReport,
  Steer,
  TestOutcome,
  Understanding,
} from '../../shared/botBuild';

/** A build of the Implementer for tests: running, at its build step, without a round. */
export const aBuild = (over: Partial<Build> = {}): Build => ({
  id: 'b1',
  project: 'p1',
  bot: 'implementer',
  runId: 'r1',
  item: { repo: null, itemId: 7, type: 'Bug', title: 'Item 7', url: null },
  agent: 'claude',
  model: 'claude-code:haiku',
  practising: false,
  taskId: 't1',
  step: 'build',
  state: 'running',
  waitsFor: null,
  reason: null,
  assignedTo: null,
  marks: [],
  setUp: true,
  started: true,
  fullLimits: 0,
  failures: null,
  criteria: [
    { text: 'The total is right.', from: 'the item' },
    { text: 'The code stays.', from: 'a comment' },
  ],
  repositories: ['shop-api'],
  approach: 'Keep the code on the basket.',
  baseline: [],
  before: [],
  rounds: [],
  roundsBefore: 0,
  replies: [],
  stuck: null,
  pulls: [],
  linkedPulls: [],
  startedAt: '2026-12-23T09:00:00.000Z',
  endedAt: null,
  ...over,
});

export const aTidy = (
  over: Partial<NonNullable<Build['tidy']>> = {},
): NonNullable<Build['tidy']> => ({
  round: 1,
  at: 'working',
  came: null,
  begun: true,
  workedMs: 60_000,
  left: null,
  shared: false,
  stayed: null,
  free: false,
  files: 0,
  aside: [],
  ...over,
});

/** A person has the build, which was cut off for it. */
export const aSteer = (over: Partial<Steer> = {}): Steer => ({
  from: '2026-12-23T10:00:00.000Z',
  until: null,
  was: { state: 'waiting', waitsFor: 'restart', reason: null },
  left: null,
  note: null,
  commits: [],
  files: [],
  changed: false,
  told: false,
  refused: null,
  direction: null,
  ...over,
});

export const aRound = (over: Partial<BuildRound> = {}): BuildRound => ({
  session: null,
  startedAt: '2026-12-23T09:05:00.000Z',
  endedAt: null,
  tokens: 0,
  eur: 0,
  reviewTokens: 0,
  reviewEur: 0,
  report: null,
  refused: null,
  usedUp: null,
  workedMs: 0,
  reviewMs: 0,
  callAt: null,
  failedResumes: 0,
  recheck: false,
  checks: [],
  review: null,
  reviewSession: null,
  reviewRefused: null,
  ...over,
});

export const aDone = (
  over: Partial<Extract<BuildReport, { result: 'done' }>> = {},
): BuildReport => ({
  result: 'done',
  criteria: [
    { criterion: 1, did: 'Recalculates the total.', proof: 'A new test.' },
    { criterion: 2, did: 'Keeps the code.', proof: 'A new test.' },
  ],
  asked: [],
  commands: ['npm test'],
  evidence: [{ ran: 'npm test', saw: 'All 4 tests pass.' }],
  route: [],
  leftOut: [],
  unchecked: [],
  summary: 'The basket keeps its code.',
  answers: [],
  leftAlone: [],
  ...over,
});

/** What the builder's report says of what it found, before it builds. */
export const FOUND = {
  result: 'understood',
  cause: 'The mapper drops the code when the basket is empty.',
  saw: [{ ran: 'npm test', saw: 'The code is null.' }],
  plan: [{ do: 'Keep the code.', idea: null }],
};
/** That, as the build keeps it. */
export const anUnderstanding = (
  over: Partial<Understanding> = {},
): Understanding => ({
  at: 'over',
  came: 'understood',
  round: 1,
  refused: null,
  cause: FOUND.cause,
  saw: FOUND.saw,
  plan: FOUND.plan,
  ...over,
});

export const aFinding = (over: Partial<Finding> = {}): Finding => ({
  id: 'r1-1',
  kind: 'must-fix',
  criterion: null,
  repo: 'shop-api',
  file: 'src/basket.ts',
  line: 12,
  says: 'An empty basket throws.',
  ...over,
});

export const aReview = (findings: Finding[] = []): ReviewReport => ({
  criteria: [
    { criterion: 1, met: true, says: 'It does.', shows: [], noLines: true },
    { criterion: 2, met: true, says: 'It does.', shows: [], noLines: true },
  ],
  findings,
  dropped: { mustFix: 0, notes: 0 },
});

/** Tests that pass. */
export const aTest = (over: Partial<TestOutcome> = {}): TestOutcome => ({
  repo: 'shop-api',
  repoId: 'r1',
  commit: null,
  command: 'npm test',
  result: 'passed',
  exitCode: 0,
  passed: 3,
  failed: 0,
  failing: [],
  breaks: [],
  person: false,
  output: 'ok',
  ...over,
});

/** A check that found nothing wrong. */
export const aCheck = (over: Partial<CheckOutcome> = {}): CheckOutcome => ({
  repo: 'shop-api',
  what: 'tests',
  state: 'ok',
  computer: false,
  redBefore: false,
  compared: false,
  files: [],
  moreFiles: 0,
  moreFolders: [],
  wrote: [],
  says: 'Fine.',
  test: null,
  ...over,
});
