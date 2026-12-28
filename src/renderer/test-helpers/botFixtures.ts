import {
  BOT_KINDS,
  botGrant,
  defaultBots,
  defaultModelOf,
  readyBot,
} from '../../shared/bots';
import { botFigures, botJudged } from '../../shared/botFigures';
import type { AuditPart, Finding } from '../../shared/botAudit';
import type { FixResult } from '../../shared/botFix';
import { renderQuestions } from '../../shared/botImplement';
import type {
  AuditView,
  BotCard,
  BotFixCard,
  BotRunDetail,
  BotRunRow,
  BotsView,
  BotTeam,
  KeeperProposalView,
  KeeperQuestionView,
} from '../../shared/botView';

export const MODEL = 'opencode/glm-5.3';

/** What a card says of its agent when the bot follows this computer's default, and nothing holds or limits it. */
const onDefault: Pick<BotCard, 'agent' | 'hold' | 'limit'> = {
  agent: { own: null, model: MODEL },
  hold: null,
  limit: { own: null, used: { tokens: 0, eur: 0 } },
};

/** The OK a card's older state goes with, and no runs in its figures. */
const noRuns = (
  over: Partial<BotCard>,
): Pick<BotCard, 'allowed' | 'figures' | 'judged' | 'practiceToday'> => ({
  allowed: over.state !== 'needs-tick' && over.state !== 'not-on',
  figures: botFigures([], Date.parse('2026-12-05T10:00:00.000Z')),
  judged: botJudged([]),
  practiceToday: 0,
});

export const botCard = (over: Partial<BotCard> = {}): BotCard => ({
  bot: {
    id: 'triage',
    name: 'Triage',
    kind: 'triage',
    since: '2026-12-01T09:00:00.000Z',
    job: BOT_KINDS.triage.defaultJob,
  },
  draft: null,
  creature: 'octopus',
  state: 'on',
  ...onDefault,
  ...noRuns(over),
  changed: { by: 'Anna Peeters', at: '2026-12-02T10:00:00.000Z' },
  ...over,
});

export const botRow = (over: Partial<BotRunRow> = {}): BotRunRow => ({
  id: 'r1',
  botId: 'triage',
  itemId: 417,
  itemTitle: 'Rotate the storage keys without downtime',
  startedAt: '2026-12-05T09:11:12.000Z',
  endedAt: '2026-12-05T09:12:00.000Z',
  outcome: 'posted',
  reason: null,
  model: MODEL,
  tokens: 9400,
  eur: 0.03,
  size: 'm',
  risk: 'high',
  feedback: null,
  keeper: null,
  custom: null,
  draft: false,
  shadow: false,
  pr: null,
  fix: null,
  wiki: null,
  ...over,
});

/** The Brain keeper, a week in: it checked seven closed items here and proposed two changes. */
export const keeperCard = (over: Partial<BotCard> = {}): BotCard => ({
  bot: {
    id: 'keeper',
    name: 'Brain keeper',
    kind: 'keeper',
    since: '2026-12-03T09:00:00.000Z',
    job: BOT_KINDS.keeper.defaultJob,
  },
  draft: null,
  creature: 'snail',
  state: 'on',
  ...onDefault,
  ...noRuns(over),
  changed: { by: 'Dries Hoebeke', at: '2026-12-03T09:00:00.000Z' },
  keeper: {
    checked: 7,
    proposed: 2,
    covered: 4,
    asked: 1,
    accepted: 3,
    declined: 1,
  },
  ...over,
});

/** Scope guard, the first bot made of blocks: added from the ready-made ones, ticked here. */
export const guardCard = (over: Partial<BotCard> = {}): BotCard => {
  const ready = readyBot('scope-guard');
  if (!ready?.blocks) throw new Error('Scope guard is not ready-made');
  return {
    bot: {
      id: ready.id,
      name: ready.name,
      kind: 'custom',
      since: '2026-12-06T09:00:00.000Z',
      job: ready.job,
      blocks: ready.blocks,
    },
    draft: null,
    creature: ready.blocks.creature,
    state: 'on',
    ...onDefault,
    ...noRuns(over),
    changed: { by: 'Dries Hoebeke', at: '2026-12-06T09:00:00.000Z' },
    ...over,
  };
};

export const keeperProposal = (
  over: Partial<KeeperProposalView> = {},
): KeeperProposalView => ({
  id: 'p1',
  itemId: 402,
  itemTitle: 'Reorder a past order',
  prs: [318],
  page: 'wiki/orders.md',
  pageTitle: 'Orders',
  section: 'Reordering',
  before:
    'A customer can order a past order again. Reordering copies every line of the past order into a new one.',
  after:
    'A customer can order a past order again. Reordering copies only the lines that can still be ordered into a new one. Lines of discontinued products are left out, and the customer sees which ones before confirming.',
  why: 'Decided on the customer call of 3 December and built in pull request 318; the page still says every line is copied.',
  evidence: [
    {
      kind: 'item',
      by: 'Tom Maes',
      quote:
        'We agreed: only lines that are still orderable are copied, and we show what was left out.',
    },
    { kind: 'pr', id: 318 },
    { kind: 'file', repo: 'shop', file: 'src/reorder.ts', lines: [4, 7] },
  ],
  by: 'Anna Peeters',
  at: '2026-12-05T14:20:00.000Z',
  state: 'open',
  answered: null,
  itemUrl: 'https://dev.azure.com/fenix/Fenix/_workitems/edit/402',
  fits: true,
  ...over,
});

export const keeperQuestion = (
  over: Partial<KeeperQuestionView> = {},
): KeeperQuestionView => ({
  id: 'q1',
  itemId: 396,
  itemTitle: 'Invoices for quotes that were never ordered',
  question:
    'Does a quote that was never ordered keep its prices when the price list changes?',
  by: 'Bram Claes',
  at: '2026-12-04T11:05:00.000Z',
  state: 'open',
  answered: null,
  itemUrl: 'https://dev.azure.com/fenix/Fenix/_workitems/edit/396',
  ...over,
});

/** The Implementer, live; `shadow` on its page makes it practise. */
export const implementerCard = (over: Partial<BotCard> = {}): BotCard => ({
  bot: {
    id: 'implementer',
    name: 'Implementer',
    kind: 'implementer',
    since: '2026-12-22T09:00:00.000Z',
    job: BOT_KINDS.implementer.defaultJob,
  },
  draft: null,
  creature: 'jelly',
  state: 'on',
  ...onDefault,
  ...noRuns(over),
  changed: { by: 'Robin Peeters', at: '2026-12-22T09:00:00.000Z' },
  ...over,
});

/** The Security auditor, on this computer unless `runner` says otherwise. */
export const auditorCard = (over: Partial<BotCard> = {}): BotCard => ({
  bot: {
    id: 'security-auditor',
    name: 'Security auditor',
    kind: 'auditor',
    since: '2026-12-20T09:00:00.000Z',
    job: BOT_KINDS.auditor.defaultJob,
  },
  draft: null,
  creature: 'angler',
  state: 'on',
  runner: { name: 'Dries Hoebeke', me: true },
  ...onDefault,
  ...noRuns(over),
  changed: { by: 'Dries Hoebeke', at: '2026-12-20T09:00:00.000Z' },
  ...over,
});

export const auditFinding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  title: 'Anyone signed in can download every order',
  severity: 'high',
  repo: 'shop-api',
  file: 'src/orders/export.ts',
  line: 41,
  wrong:
    'The export looks up an order by its number and does not check whose it is. A customer who changes the number in the address gets the order of somebody else, with their name and address.',
  fix: 'Ask for the order by its number and by the customer who is signed in, and answer “not found” when that gives nothing.',
  state: 'open',
  foundAt: '2026-12-21T09:00:00.000Z',
  seenAt: '2026-12-21T09:00:00.000Z',
  ...over,
});

/** A part of the plan that was looked at in the round `auditOf` is in. */
export const auditPart = (
  n: number,
  over: Partial<AuditPart & { open: number }> = {},
): AuditPart & { open: number } => ({
  n,
  name: `Part ${n}`,
  repo: 'shop-api',
  weight: 'normal',
  why: '',
  folders: [`src/part${n}`],
  look: {
    at: '2026-12-21T09:00:00.000Z',
    round: 2,
    trees: {},
    pages: {},
    more: false,
  },
  open: 0,
  ...over,
});

type AuditHere = Extract<AuditView, { unreadable: false }>;
/** What `bot:audit` gives: the second round, with one part looked at and one that was not. */
export const auditOf = (over: Partial<AuditHere> = {}): AuditHere => ({
  here: true,
  unreadable: false,
  every: 'week',
  nextAt: Date.now() - 1,
  round: 2,
  planned: true,
  looked: 1,
  parts: [
    auditPart(1, { name: 'Orders and export', weight: 'high', open: 1 }),
    auditPart(2, { name: 'Status page', weight: 'low', look: undefined }),
  ],
  uncovered: [],
  findings: [auditFinding()],
  ...over,
});

/** What a check came to: by default two questions, on the item. */
export const implementSaid = (
  over: Partial<NonNullable<BotRunRow['implement']>> = {},
): NonNullable<BotRunRow['implement']> => ({
  result: 'asked',
  criteria: [
    {
      text: 'Changing a quantity keeps the discount and recalculates the total',
      from: 'the item',
    },
    {
      text: 'An expired code is taken off, with the message the checkout uses',
      from: 'Discounts (brain page)',
    },
  ],
  repositories: ['shop-api', 'shop-web'],
  approach: 'Keep the code with the basket, as the checkout does.',
  questions: [
    {
      question: 'Should a discount code stay on the basket?',
      why: 'It decides where the code is kept.',
      otherwise: 'I keep it, as the checkout already does.',
    },
    {
      question: 'Does this also hold for baskets saved before today?',
      why: 'If so, saved baskets need a one-time update.',
      otherwise: 'Only new baskets.',
    },
  ],
  round: 1,
  asked: true,
  ...over,
});

/** The ready-made Pull request reviewer, on on this computer. */
export const reviewerCard = (over: Partial<BotCard> = {}): BotCard => {
  const ready = readyBot('pr-reviewer');
  if (!ready?.blocks) throw new Error('The reviewer is not ready-made');
  return {
    ...guardCard(),
    bot: {
      id: ready.id,
      name: ready.name,
      kind: 'custom',
      since: '2026-12-06T09:00:00.000Z',
      job: ready.job,
      blocks: ready.blocks,
    },
    creature: ready.blocks.creature,
    ...noRuns(over),
    ...over,
  };
};

export const wikiKeeperCard = (over: Partial<BotCard> = {}): BotCard => {
  const ready = readyBot('wiki-keeper');
  if (!ready?.blocks) throw new Error('The Wiki keeper is not ready-made');
  return {
    ...guardCard(),
    bot: {
      id: ready.id,
      name: ready.name,
      kind: 'custom',
      since: '2026-12-16T09:00:00.000Z',
      job: ready.job,
      blocks: ready.blocks,
    },
    creature: ready.blocks.creature,
    ...noRuns(over),
    ...over,
  };
};

export const fixerCard = (over: Partial<BotCard> = {}): BotCard => {
  const ready = readyBot('ci-fixer');
  if (!ready?.blocks) throw new Error('The CI fixer is not ready-made');
  return {
    ...guardCard(),
    bot: {
      id: ready.id,
      name: ready.name,
      kind: 'custom',
      since: '2026-12-06T09:00:00.000Z',
      job: ready.job,
      blocks: ready.blocks,
    },
    creature: ready.blocks.creature,
    ...noRuns(over),
    ...over,
  };
};

export const FIX_DIFF = `diff --git a/src/upload.ts b/src/upload.ts
index 3b1f2aa..9c0d4e1 100644
--- a/src/upload.ts
+++ b/src/upload.ts
@@ -11,7 +11,7 @@ export async function uploadWithRetry(
   upload: Upload,
 ): Promise<void> {
-  for (let tries = 0; tries < 2; tries += 1) {
+  for (let tries = 0; tries < 3; tries += 1) {
     if (await send(upload)) return;
   }
   throw new Error('upload failed');
`;

export const botFix = (over: Partial<FixResult> = {}): FixResult => ({
  buildId: 31,
  buildNumber: '20261206.3',
  pipeline: 'CI',
  repo: 'api',
  repoId: 'r1',
  branch: 'feature/retry-uploads',
  prId: 9,
  url: 'https://ado.example/build/31',
  step: 'Run tests',
  why: 'The test "retries three times" failed: the loop stopped after two tries. The brain says a customer was promised three, so the code was wrong and the test right. The loop now runs three times.',
  base: 'a'.repeat(40),
  commit: 'b'.repeat(40),
  files: ['src/upload.ts'],
  left: [],
  diff: FIX_DIFF,
  state: 'waiting',
  ...over,
});

export const fixCard = (over: Partial<BotFixCard> = {}): BotFixCard => ({
  ...botFix(),
  runId: 'f1',
  botId: 'ci-fixer',
  at: '2026-12-06T11:04:00.000Z',
  ...over,
});

export const botRun = (over: Partial<BotRunDetail> = {}): BotRunDetail => ({
  ...botRow(),
  wikiChange: null,
  report: {
    size: 'm',
    risk: 'high',
    summary:
      'Exports that are running when the key changes will fail unless the old key keeps working for a while.',
    brain: [
      {
        page: 'wiki/retry.md',
        says: 'An export must never fail halfway for a customer.',
      },
    ],
    code: [
      {
        repo: 'fenix-export',
        file: 'src/storage/keys.ts',
        lines: [12, 40],
        says: 'The key is read once, when an export starts.',
      },
    ],
    closeTo: [{ id: 381, why: 'That key ran out; this change is planned.' }],
    missing: ['How long the old key stays valid after the switch.'],
    dropped: 1,
  },
  comment:
    '**Size M, risk high.** Exports that are running when the key changes will fail.\n\n**Missing**\n\n- How long the old key stays valid after the switch.\n\nTriage, by Shellie, on Dries’s computer.',
  notes: [],
  read: ['brain/wiki/retry.md', 'repos/fenix-export/src/storage/keys.ts'],
  posted: true,
  fixDiff: null,
  ...over,
});

/** A run of the Implementer; the comment follows from what it came to, as main makes it. */
export const implementRun = (
  said: Partial<NonNullable<BotRunRow['implement']>> = {},
  over: Partial<BotRunDetail> = {},
): BotRunDetail => {
  const implement = implementSaid(said);
  return botRun({
    id: 'im1',
    botId: 'implementer',
    itemId: 1423,
    itemTitle: 'Discount is lost when the basket is edited',
    size: null,
    risk: null,
    tokens: 84_000,
    eur: 0.06,
    report: null,
    read: [],
    comment:
      implement.result === 'asked' || implement.result === 'too-big'
        ? renderQuestions(implement)
        : null,
    implement,
    ...over,
  });
};

/** The settings and the cards agree as main has them: a bot without a model of its own runs with the default. */
const following = (v: BotsView): BotsView => {
  const model = defaultModelOf(v.settings);
  const of = (b: BotCard): BotCard =>
    b.agent.own !== null ? b : { ...b, agent: { own: null, model } };
  // One that is off here by itself is in the settings as such.
  const off = v.bots.filter((b) => b.state === 'off-here').map((b) => b.bot.id);
  return {
    ...v,
    settings: { ...v.settings, off: [...new Set([...v.settings.off, ...off])] },
    bots: v.bots.map(of),
    making: v.making && of(v.making),
  };
};

/** A project with the Triage bot, switched on on this computer, three computers taking work. */
export const botsView = (over: Partial<BotsView> = {}): BotsView =>
  following({
    project: 'Fenix Logistics',
    brain: { id: 'b1', name: 'Fenix Logistics', shared: true },
    brainOutdated: false,
    euroLimitOffered: false,
    settings: {
      ...defaultBots(),
      enabled: true,
      model: MODEL,
      testedModel: MODEL,
      accepted: { triage: botGrant('triage') },
    },
    beforeReview: [],
    past: { tests: [], going: null },
    records: {},
    looks: {},
    wait: 'nothing-new',
    lastLook: null,
    off: null,
    teamPause: null,
    broken: [],
    asking: null,
    making: null,
    bots: [botCard()],
    runners: [
      { name: 'Dries Hoebeke', since: '2026-12-01T09:00:00.000Z', me: true },
      { name: 'Anna Peeters', since: '2026-12-01T10:00:00.000Z', me: false },
      { name: 'Bram Claes', since: '2026-12-02T10:00:00.000Z', me: false },
    ],
    running: null,
    queuedTry: null,
    tried: null,
    usage: {
      tokens: 41_200,
      eur: 0.15,
      limit: { kind: 'tokens', perDay: 500_000 },
    },
    computer: {
      used: { tokens: 60_000, eur: 0.2 },
      limit: { kind: 'tokens', perDay: 1_000_000 },
    },
    modelCost: null,
    runs: [botRow()],
    signedInAs: 'Dries Hoebeke',
    addable: ['keeper'],
    proposals: [],
    fixes: [],
    asks: [],
    questions: [],
    builds: [],
    building: null,
    keeperUnreadable: false,
    ...over,
  });

/** Bots not switched on on this computer, nothing set up. */
export const botsOff = (over: Partial<BotsView> = {}): BotsView =>
  botsView({
    settings: defaultBots(),
    // No bot is on here, so none lacks a price.
    euroLimitOffered: true,
    wait: 'off',
    bots: [botCard({ state: 'not-on' })],
    runs: [],
    usage: { tokens: 0, eur: 0, limit: { kind: 'tokens', perDay: 500_000 } },
    ...over,
  });

export const botTeam = (over: Partial<BotTeam> = {}): BotTeam => ({
  claims: [],
  triaged: [],
  waiting: 0,
  ...over,
});
