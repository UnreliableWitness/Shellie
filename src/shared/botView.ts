import type { Instead } from './secondModel';
import type { LookEnvironment } from './botLook';
import type { KindRecord } from './botRecord';
import type { PastView } from './botPast';
import type { StartableBot } from './botStart';
import type { DayLimit, Used } from './dayLimit';
import type { FixResult } from './botFix';
import type { ImplementResult } from './botImplement';
import type { PrResult } from './botPr';
import type { WikiChange, WikiRowResult } from './botWiki';
import type { CustomResult } from './botCustom';
import type { BotDraft } from './botAsk';
import type { Audit, AuditPart, Every, Finding } from './botAudit';
import type { BotFigures, BotJudged } from './botFigures';
import type { KeeperProposal, KeeperQuestion, KeeperReply } from './botKeeper';
import type { BotCreature, BotLimit, BotPage, BotsSettings } from './bots';
import type { BotReport } from './bots';
import type { BotRisk, BotSize } from './botTags';
import type { BuildingView, BuildView } from './buildView';

/** Why no bot starts now on this computer (the scheduler's reasons, in the order they are checked). */
export type BotWait =
  | 'off'
  | 'switched-off'
  | 'team-paused'
  | 'paused'
  | 'no-brain'
  | 'no-bot'
  | 'needs-tick'
  /** No bot that may run here has a model to run with. */
  | 'model-missing'
  /** Every bot that may run here is held, and not all for want of a model (`BotHold`). */
  | 'held'
  | 'computer-limit'
  | 'limit'
  | 'backing-off'
  | 'agents-busy'
  | 'battery'
  | 'dream-running'
  | 'running'
  | 'nothing-new'
  | 'error';

/**
 * Why one bot starts nothing on this computer while the others may, in the order they are checked: no model that was
 * tested, OpenCode's list not read yet, a model it does not list, its model switched off after failing, its model waiting an hour after
 * failing twice, a model without a price under a limit in euros, the bot's own limit for the day, and an hour's rest
 * after none of the repositories it needs could be read.
 */
export type BotHold =
  | 'no-model'
  | 'models-unread'
  | 'model-gone'
  | 'agent-off'
  | 'agent-waits'
  | 'no-price'
  | 'bot-limit'
  | 'budget'
  /** Today's share of the monthly budget is used: it goes on tomorrow. */
  | 'budget-today'
  /** Its agent reached the limit of the person's own plan. */
  | 'plan-limit'
  | 'repository-unread';

/**
 * `not-on`: this computer does not run the project's bots. `needs-tick`: new, or it may write more than was agreed.
 * `elsewhere`: the Security auditor where its page does not name this computer; it asks nothing of this person.
 */
export type BotCardState =
  | 'on'
  | 'off-here'
  | 'needs-tick'
  | 'not-on'
  | 'elsewhere';

export type BotCard = {
  bot: BotPage;
  /** Of the bot that is being made (`bot.id` is `NEW_BOT`): the id it would get, which names its marks. */
  asId?: string;
  creature: BotCreature;
  state: BotCardState;
  /** Whose computer runs the Security auditor; absent for another bot, and when its page names none. */
  runner?: { name: string; me: boolean };
  /** The person's OK stands for the bot as it is now, whether or not bots are on here. */
  allowed: boolean;
  /** The model picked for this bot on this computer, null when it follows the default; and the one it runs with. */
  agent: { own: string | null; model: string | null };
  /** Why it starts nothing here while the others may, with the reason in a sentence; null when nothing holds it. */
  hold: { why: BotHold; reason: string | null } | null;
  /** Why its second model cannot take over, a budget aside; null when it can, or there is none. */
  secondHold?: string | null;
  /** Its own daily limit on this computer, null without one, and what its runs and tries used today. */
  limit: { own: DayLimit | null; used: Used };
  /** Why its last look for work on this computer failed (a token without Build read); the other bots still run. */
  lookFailed?: string;
  /** Why the last press on the Security auditor started nothing, a sentence; it is no failure. */
  didNothing?: string;
  /** A sentence per repository its last look left alone ("Not for web: this repository has no wiki."); it runs on the others. */
  notFor?: string;
  /** Who last changed the bot's page in the brain, and when. */
  changed: { by: string; at: string } | null;
  /** What it did and cost in the last seven days on this computer. */
  figures: BotFigures;
  /** What was said of its practice runs here, as far as runs are kept. */
  judged: BotJudged;
  /** How many practice runs it began today on this computer: at `SHADOW_PER_DAY` it is not looked for until tomorrow. */
  practiceToday: number;
  /** A Brain keeper's numbers: the week on this computer, and the team's answers as the brain has them. */
  keeper?: {
    checked: number;
    proposed: number;
    /** Items the brain already covered, or that had nothing left to read. */
    covered: number;
    asked: number;
    accepted: number;
    declined: number;
  };
  /**
   * What was asked about the bot on this computer, and the draft the asks left (`text`, null when the bot is as
   * its page says). Null when nothing was ever asked.
   */
  draft: BotDraft | null;
};

/** What a Brain keeper's run came to. */
export type KeeperResult =
  | 'skipped'
  | 'nothing'
  | 'proposal'
  | 'question'
  | 'duplicate';

/** A proposal that waits for an answer, with what the card needs beside it. */
export type KeeperProposalView = KeeperProposal & {
  pageTitle: string | null;
  /** Null when the connection has no tracker to link with. */
  itemUrl: string | null;
  /** Whether the change still fits the page as it is now; when not, it can only be declined. */
  fits: boolean;
};
export type KeeperQuestionView = KeeperQuestion & { itemUrl: string | null };

/** A colleague's answer to a proposal or a question. */
export type KeeperAnswer =
  | { accept: true; after?: string }
  | { accept: false; reason?: string };
export type KeeperQuestionAnswer = { answer: string } | { dismiss: true };

export type BotOutcome =
  | 'running'
  | 'posted'
  | 'tried'
  | 'failed'
  | 'lost-claim'
  | 'stopped';

/** One run on this computer, as a row. */
export type BotRunRow = {
  id: string;
  botId: string;
  /** The bot's name as it was when it ran, for a bot that was removed since; absent on older runs. */
  botName?: string;
  itemId: number;
  /** The repository the item's number counts in (`BotTarget.repo`); absent or null on Azure DevOps. */
  repo?: string | null;
  itemTitle: string;
  startedAt: string;
  endedAt: string | null;
  outcome: BotOutcome;
  reason: string | null;
  /** The model it ran with. */
  model: string;
  /** It ran on the bot's second model: why. */
  instead?: Instead;
  tokens: number | null;
  /** What it cost; null when that is not known. */
  eur: number | null;
  size: BotSize | null;
  risk: BotRisk | null;
  feedback: { right: boolean; note: string } | null;
  /** There on a failed run whose target a newer run took care of, or is at: it cannot be tried again. */
  newer?: true;
  /** There on a run of the Implementer whose Try again is a person's try (`BotRunView.byTry`). */
  byTry?: true;
  /** A Brain keeper's run: what it came to; null for another bot's, or while it runs. */
  keeper: KeeperResult | null;
  /** What became of its proposal or question; absent when it made none, or the brain's record cannot be read. */
  keeperAnswer?: KeeperReply;
  /** A run of a bot made of blocks: whether it had nothing to say, and the tags of its own it set; else null. */
  custom: CustomResult | null;
  /**
   * An Implementer's run: what its check came to, and the questions; absent for another bot's, or while it runs.
   * `asked` is true once the questions are on the item.
   */
  implement?: Omit<ImplementResult, 'given'>;
  /** A try with a draft of the bot: what it said is not the team's bot's, and it cannot be posted. */
  draft: boolean;
  /** A run of the bot in shadow: on real work, nothing posted unless a person posted it. */
  shadow: boolean;
  /** A run on a pull request (`itemId` is then its number under `prKey`); else null. */
  pr: PrResult | null;
  /** A run on a failed build (`itemId` is then its number under `buildKey`): the fix, without its diff; else null. */
  fix: Omit<FixResult, 'diff'> | null;
  /** A run on a merged pull request (`itemId` is then its number under `prKey`): the wiki change, without its text; else null. */
  wiki: WikiRowResult | null;
};

/** One run with everything kept of it. Nothing of this leaves the computer. */
export type BotRunDetail = BotRunRow & {
  /** The fix's diff, cut. */
  fixDiff: string | null;
  /** The wiki change with its passages. */
  wikiChange: WikiChange | null;
  report: (BotReport & { dropped: number }) | null;
  /** The comment as it was, or would be, posted (markdown). */
  comment: string | null;
  notes: string[];
  read: string[];
  posted: boolean;
};

export type BotRunning = {
  runId: string | null;
  botId: string | null;
  itemId: number;
  /** The repository the item's number counts in (`BotTarget.repo`); absent or null on Azure DevOps. */
  repo?: string | null;
  itemTitle: string | null;
  startedAt: string | null;
  kind: 'run' | 'try';
  /** What the agent is doing, in plain words. */
  step: string | null;
};

/** Everything the bot screens show of one project that this computer knows by itself (`bot:get`). */
export type BotsView = {
  /** The Azure DevOps project's name. */
  project: string;
  /** There for a GitHub project, whose screens say GitHub and issue; absent on Azure DevOps. */
  provider?: 'github';
  brain: { id: string; name: string; shared: boolean } | null;
  /** The project has a brain, written by a newer Shellie than this one: `brain` is null and a new brain is no answer. */
  brainOutdated: boolean;
  settings: BotsSettings;
  /** The Implementer's tests on items people finished. */
  past: PastView;
  /** The Implementer's record per kind of work, by its id. */
  records: Record<string, KindRecord[]>;
  /** The Azure environments of the brain, and which of them the Implementer may look at, by its id. */
  looks: Record<string, LookEnvironment[]>;
  /** The ways the Implementer goes by between Shellie's check and the review: the brain's rules for that; none: it does nothing then. */
  beforeReview: string[];
  /** Whether every bot that is on here has a model Shellie has a price for, so the limit can be in euros. */
  euroLimitOffered: boolean;
  wait: BotWait;
  /** Epoch ms: when this computer last looked for work for the project's bots; null when it never did. */
  lastLook: number | null;
  /** Why bots switched themselves off on this computer; null when they did not. */
  off: string | null;
  /**
   * A colleague paused the bots for the whole team: who (empty when the brain's file cannot be read by this Shellie),
   * when (ISO, empty when not known) and why, in a line. Null when the team's bots are not paused.
   */
  teamPause: {
    by: string;
    at: string;
    reason: string | null;
    /** This computer paused them. */
    me: boolean;
  } | null;
  /** Bot pages that cannot be run. */
  broken: { id: string; reason: 'unreadable' | 'newer-shellie' }[];
  bots: BotCard[];
  /** The computers whose owners let them take work. */
  runners: { name: string; since: string; me: boolean }[];
  running: BotRunning | null;
  /** A try that waits for the run that is going. */
  queuedTry: { itemId: number; repo?: string | null } | null;
  /** The last try that ended, until the next one starts. */
  tried: {
    itemId: number;
    repo?: string | null;
    runId: string | null;
    reason: string | null;
  } | null;
  /** The ask about a bot that is being worked on, or waits for the run that is going. */
  asking: {
    botId: string;
    ask: string;
    quote: string | null;
    /** Epoch ms: when it was sent, or when the agent started on it. */
    startedAt: number;
    waits: boolean;
  } | null;
  /** Today's use on this computer; `eur` null when a model that was used has no price. */
  usage: { tokens: number; eur: number | null; limit: BotLimit };
  /** What bots used today on this computer over all projects, and this computer's limit for all of them. */
  computer: { used: Used; limit: DayLimit };
  /** What a run with the chosen model cost on this computer so far, on average; null with fewer than three priced runs. */
  modelCost: { runs: number; eur: number } | null;
  /** This computer's runs, newest first, at most 50. */
  runs: BotRunRow[];
  /** Whose name a comment from this computer carries. */
  signedInAs: string | null;
  /**
   * The bot that is being made on this computer (`NEW_BOT`): as its draft has it, under the id it would get, or
   * blank when nothing is drafted (`draft.text` null). Null when the project has no brain.
   */
  making: BotCard | null;
  /** The ready-made bots (`READY_BOTS`) the project does not have yet, by id. */
  addable: string[];
  /** What the Brain keeper proposes and asks, still open, oldest first. Any colleague may answer. */
  proposals: KeeperProposalView[];
  questions: KeeperQuestionView[];
  /** The fixes that wait on this computer (or went stale here), oldest first. Only this colleague sees them. */
  fixes: BotFixCard[];
  /** The Implementer's practising runs with questions this colleague can post, newest first, one per item. */
  asks: BotRunRow[];
  /**
   * The Implementer's builds on this computer, newest first: all that are not over, and of the others the latest. An
   * older one comes with its run (`BotRunView.build`). Empty while nothing is built.
   */
  builds: BuildView[];
  building: BuildingView | null;
  /**
   * How many findings of the Security auditor are open; only on the computer that runs it. What they say is in
   * `AuditView` alone. `unreadable`: its file cannot be read, so the count is none.
   */
  audit?: { botId: string; open: number; unreadable?: true };
  /** The keeper's file in the brain was written by a newer Shellie: this one shows and runs no keeper work. */
  keeperUnreadable: boolean;
};

/**
 * The Security auditor's plan and findings (`bot:audit`), for its own page: only the computer that runs it has them.
 * `runner`: who does, null when nobody. `unreadable`: its file cannot be read, and is left as it is.
 */
export type AuditView =
  | { here: false; runner: string | null }
  | { here: true; unreadable: true }
  | {
      here: true;
      unreadable: false;
      every: Every;
      /** Epoch ms: when the next look is due, now or earlier for at once. Not whether the bot may run then. */
      nextAt: number;
      round: number;
      planned: boolean;
      /** How many parts were looked at in this round; those left out do not count. */
      looked: number;
      /** `open`: the open findings in the part. */
      parts: (AuditPart & { open: number })[];
      uncovered: Audit['uncovered'];
      findings: FindingView[];
    };
/** What a person chooses from when they make a work item of a finding (`bot:auditItemForm`). */
export type AuditItemForm = {
  types: string[];
  type: string;
  /** Where it can be: GitHub's repositories, or one without a name. `isPublic`: null when the tracker does not say. */
  places: { repo: string | null; isPublic: boolean | null }[];
  repo: string | null;
  /** The bot that can build it; null when the project has none. */
  implementer: Pick<StartableBot, 'botId' | 'name' | 'practising'> | null;
};
/** `decisionStands`: the page that once called an open finding fine, while it is still in the brain. */
export type FindingView = Finding & { decisionStands?: string };

/** What Azure DevOps shows of every computer's bot work (`bot:team`). */
export type BotTeam = {
  /** Items a computer is triaging now, this computer's own run left out. */
  claims: {
    itemId: number;
    repo?: string | null;
    title: string;
    by: string | null;
    since: string;
  }[];
  /** Items triaged in the last 14 days, newest first. `by` is who last changed the item. */
  triaged: {
    itemId: number;
    repo?: string | null;
    title: string;
    by: string | null;
    at: string;
    size: BotSize | null;
    risk: BotRisk | null;
    /** This computer triaged it: a run it keeps says the same. */
    mine?: true;
  }[];
  /** New items no computer has taken for half an hour. */
  waiting: number;
};

/** One thing a bot did on any computer, as Azure DevOps holds it (`bot:teamWeek`). */
export type BotTeamDid = {
  /** ISO: when Azure DevOps says it happened. */
  at: string;
  /** The bot, by its id in the brain; null when Azure DevOps does not say which. */
  botId: string | null;
  kind:
    | 'reviewed'
    | 'merged-read'
    | 'build-read'
    | 'fix-opened'
    | 'item-checked';
  /** What it was about, in a few words: "pull request 12, version 3: Retry uploads", "CI 20261206.3". */
  what: string;
  /** Whose name Azure DevOps holds for it (the status's words, the mark's creator); null when it holds none. */
  by: string | null;
  /** Where to open it in the browser. */
  url: string | null;
  /** This computer did it: a run it keeps says the same. */
  mine?: true;
};

/** What the bots did on every computer in the last seven days, read from Azure DevOps on demand. */
export type BotTeamWeek = {
  /** Newest first. */
  did: BotTeamDid[];
  /** Parts that could not be read, in plain words ("failed builds"); the rest is shown. */
  unread: string[];
  /** ISO: when it was read (it is kept for a few minutes). */
  readAt: string;
};

/** What a run printed and wrote, as kept on this computer (`bot:log`). */
export type BotRunLog = {
  /** What the run was started with and every line its agent printed; null when nothing was kept. */
  log: string | null;
  /** The log is longer than what is shown: this is its end. */
  truncated: boolean;
  /** `report.json` as the bot wrote it, valid or not; null when it wrote none. */
  output: string | null;
  /** The files the bot left in its `out` folder. */
  outFiles: string[];
};

export type BotRunView = {
  /**
   * On a failed run whose target a newer run has or had (`newerRun`), and on an Implementer's whose item was checked
   * again since: why it cannot be tried again.
   */
  newer?: string;
  /** Try again starts a person's try, which takes nothing off the item, instead of giving it back to the bot. */
  byTry?: true;
  /** On a failed run of the Implementer that was counted: whether its item gets one more run, or is left alone. */
  next?: 'once-more' | 'left';
  /** There when an earlier run of the Implementer, on this computer, asked something on the item. */
  askedBefore?: true;
  run: BotRunDetail;
  /** There on an Implementer's run whose item is, or was, built on this computer. */
  build?: BuildView;
  bot: BotPage | null;
  itemUrl: string | null;
};

/** A triage as Azure DevOps has it: any computer's. */
export type BotTeamRun = {
  itemId: number;
  /** The repository the item's number counts in (`BotTarget.repo`); absent or null on Azure DevOps. */
  repo?: string | null;
  title: string;
  comment: string | null;
  by: string | null;
  at: string | null;
  tags: string[];
  /** The item is closed; left out while it is open. */
  closed?: true;
  itemUrl: string | null;
};

/** A work item to try a bot on. */
/** A fix a failed-build bot made on this computer, as its card shows it. */
export type BotFixCard = FixResult & {
  runId: string;
  botId: string;
  /** The bot's name as it was when it ran, for a bot that was removed since. */
  botName?: string;
  /** When the run ended (ISO). */
  at: string;
};

export type BotPick = {
  id: number;
  /** The repository the item's number counts in (`BotTarget.repo`); absent or null on Azure DevOps. */
  repo?: string | null;
  title: string;
  type: string;
  state: 'new' | 'claimed' | 'triaged' | 'left';
  changedAt: string;
  by: string | null;
  size: BotSize | null;
  risk: BotRisk | null;
  /** A failed build a real run would leave alone: a pull request's, not by a member of the project's team. */
  notTeam?: boolean;
  /** Why nobody counts as team, when the tracker said (GitHub without push access); with `notTeam`. */
  notTeamWhy?: string;
};

export type BotSaved = Pick<BotsSettings, 'limit' | 'when' | 'mainsOnly'>;

/** What a handler refuses with; the screens show these words as they are. */
export const BOT_REFUSALS = {
  tick: 'Say first that you have read what the bot may do',
  model: 'Test the model first',
  euro: 'Shellie has no price for this bot’s model. Keep the limit in tokens.',
  euroSecond:
    'Shellie has no price for this bot’s second model. Keep the limit in tokens.',
  euros:
    'Not every bot that is on here has a model with a price. Keep the limit in tokens.',
  brain: 'This project has no brain yet',
  none: 'The project has no bots yet',
  exists: 'The project already has that bot',
  kind: 'That is not a bot this Shellie knows',
  emptyJob: 'The job cannot be empty',
  gone: 'That bot is not in the brain',
  notAuditor: 'Only the Security auditor can do that',
  noItem: 'This bot goes through the code and works on no item.',
  noPractice: 'This bot does not practise: only you see what it finds.',
  notStarted: 'Bots have not started yet; try again in a moment',
  asking: 'An ask is already being worked on',
  noDraft: 'There is no draft',
  fixed: 'What this bot is made of is fixed; only its name and job can change',
  newerJob:
    'A colleague changed the job since you began. Nothing was saved. Read the newer job, take over what you need, then save again.',
  changed:
    'The bot changed since you read it. Read what it may do again before you allow it.',
} as const;
