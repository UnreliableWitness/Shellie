import type { Instead } from '../../shared/secondModel';
import { errorMessage } from '../../shared/errors';
import { dayStart } from '../../shared/time';
import { usedOf, type DayLimit, type Used } from '../../shared/dayLimit';
import { randomBytes } from 'node:crypto';
import type { Build } from '../../shared/botBuild';
import { BOT_REFUSALS, type BotHold, type BotWait } from '../../shared/botView';
import type { NotBuilt } from '../../shared/botImplement';
import {
  noBuildWords,
  STARTABLE,
  YOU_STOPPED,
  type BotWish,
  type StartableBot,
  type StartableKind,
} from '../../shared/botStart';
import { isAuditKey } from '../../shared/botAudit';
import {
  auditLimitOf,
  blocksOf,
  botModelOf,
  NO_PRICE,
  botsOf,
  NEW_BOT,
  mayBuild,
  unrecordedSince,
  waitingForTick,
  withoutBot,
  type BotBlocks,
  type BotLimit,
  type BotPage,
  type BotsAll,
  type BotsSettings,
  ownLimitOf,
  notHere,
  runsOn,
} from '../../shared/bots';
import type { BudgetStop } from '../../shared/unattended';
import { goesOffWithOthers, SHADOW_PER_DAY } from '../../shared/bots';
import { kindTags } from '../../shared/botTags';
import {
  jobKey,
  withRepo,
  type BotFound,
  type BotTarget,
} from '../../shared/botTracker';
import type { MarksPart } from '../trackers/Tracker';
import { TrackerError, TrackerRateLimited } from '../trackers/TrackerError';
import { dayWindow } from '../dreams/limit';
import { auditFailure, auditTurns, type AuditCalls } from './audit/turn';
import {
  noFailures,
  type BotRun,
  type BotStore,
  type ModelSetup,
} from './BotStore';
import { BOT_USED_UP } from './ceiling';
import { postedHere } from './implement/clear';
import type { lookTriaged } from './implement/look';
import { implementerTurns, isPractised } from './implement/turns';
import { goneBots, isGone, type BotPages } from './pages';
import { WRONG_MODEL, type BotJob, type BotResult } from './run/driver';
import { STALE_CLAIM_MS } from './run/itemLock';

/**
 * When bots run on this computer. Every minute it asks, per project, whether a bot may start (`nextStep`), looks in
 * Azure DevOps at most every five minutes, and runs one item. One run at a time for the whole computer; projects
 * take turns. A bot that cannot run for a reason of its own (`BotHold`: its model, its price, its limit) is held alone,
 * and the others run. Nothing here knows how a triage is done (`triage.ts`); nothing there knows when.
 */
export const TICK_MS = 60_000;
export const LOOK_MS = 5 * 60_000;
/** An item whose runs end used up this many times in a row lets the others go first. */
const USED_UP_MAX = 3;
/** How long this computer leaves an item it failed on, or that the person stopped. */
export const ITEM_SKIP_MS = 60 * 60_000;
const SETUP_BACKOFF_AFTER = 2;
export const SETUP_BACKOFF_MS = 60 * 60_000;
/** How long a bot rests after none of the repositories it needs could be read. */
const UNREAD_REST_MS = 60 * 60_000;

export type { BotWait };

export type BotFacts = {
  settings: BotsSettings;
  /** The project's own failures (the tracker, git); an agent's are its model's (`hold`). */
  setup: ModelSetup;
  /** A colleague paused the bots for the whole team (the brain's pause file). */
  teamPaused?: boolean;
  hasBrain: boolean;
  /** The bot pages of the brain that could be read. */
  bots: BotPage[];
  /** Why the bot itself cannot start now; asked of the bots the colleague ticked only. */
  hold: (bot: BotPage) => BotHold | null;
  hasRoom: boolean;
  /** This computer's limit for all projects is not reached (true when left out). */
  computerHasRoom?: boolean;
  agentWorking: boolean;
  onBattery: boolean;
  dreamRunning: boolean;
  botRunning: boolean;
  now: number;
};

/** Enough failures in a row, the last less than an hour ago. */
const backsOff = (setup: ModelSetup, now: number): boolean =>
  setup.failures >= SETUP_BACKOFF_AFTER &&
  setup.lastAt !== null &&
  now - Date.parse(setup.lastAt) < SETUP_BACKOFF_MS;

/** Why one bot cannot start now, whatever the others do; null when nothing of its own is in the way. */
export function holdOf(o: {
  model: string | null;
  /** Claude Code or OpenCode has the model; null while OpenCode's list was not read yet. */
  known: boolean | null;
  /** The failures of the model on this computer. */
  setup: ModelSetup;
  /** Shellie has a price for the model. */
  priced: boolean;
  /** The project's limit. */
  limit: BotLimit;
  /** What the bot used today, and its own limit; null when it has none. */
  used: Used;
  own: DayLimit | null;
  /** The monthly budget its model is paid from, or today's share of it, is used up: nothing starts by itself. */
  budget?: BudgetStop | null;
  now: number;
}): Exclude<BotHold, 'repository-unread'> | null {
  if (o.model === null) return 'no-model';
  if (o.known === null) return 'models-unread';
  if (!o.known) return 'model-gone';
  if (o.setup.off !== null) return 'agent-off';
  if (backsOff(o.setup, o.now)) return 'agent-waits';
  if (o.limit.kind === 'eur' && !o.priced) return 'no-price';
  if (o.own && usedOf(o.own, o.used) >= o.own.perDay) return 'bot-limit';
  if (o.budget === 'month') return 'budget';
  if (o.budget === 'today') return 'budget-today';
  if (o.budget === 'plan') return 'plan-limit';
  return null;
}

/** The hold in words, for a try that is refused and for the screens. */
const holdReason = (
  hold: Exclude<BotHold, 'repository-unread'>,
  setup: ModelSetup,
): string => {
  switch (hold) {
    case 'no-model':
      return 'Choose a model first';
    case 'models-unread':
      return 'Shellie could not read OpenCode’s models yet. Try again in a moment';
    case 'model-gone':
      return 'OpenCode does not list this model now';
    case 'agent-off':
      return setup.off ?? 'Its agent kept failing';
    case 'agent-waits':
      return 'Its agent failed the last times; it is tried again within an hour';
    case 'no-price':
      return NO_PRICE;
    case 'bot-limit':
      return BOT_USED_UP;
    case 'budget':
      return 'The monthly budget is used up';
    case 'budget-today':
      return 'Today’s share of the monthly budget is used';
    case 'plan-limit':
      return 'Its agent has reached the limit of your plan';
  }
};

/** Per bot that is held, why. */
type Held = Record<string, BotHold>;

/** The bots that may run now, in the brain's order; or why none may. With both, the ticked bots that are held. */
export function nextStep(
  f: BotFacts,
): { run: BotPage[]; held: Held } | { wait: BotWait; held: Held } {
  const held: Held = {};
  const s = f.settings;
  if (!s.enabled) return { wait: 'off', held };
  if (f.setup.off !== null) return { wait: 'switched-off', held };
  // The team's brake, from this computer's copy of the brain: no bot starts on any computer that has it.
  if (f.teamPaused) return { wait: 'team-paused', held };
  if (s.paused) return { wait: 'paused', held };
  if (!f.hasBrain) return { wait: 'no-brain', held };
  const on = f.bots.filter((b) => !s.off.includes(b.id));
  if (on.length === 0) return { wait: 'no-bot', held };
  // A bot the colleague has not ticked yet (new, may write more, or reaches back further) never runs here; the
  // others carry on (owner, 2026-12-07). With none ticked, as at the first switch-on, nothing runs.
  const waiting = new Set(waitingForTick(s, on).map((b) => b.id));
  const mine = on.filter((b) => !waiting.has(b.id));
  if (mine.length === 0) return { wait: 'needs-tick', held };
  for (const b of mine) {
    const hold = f.hold(b);
    if (hold) held[b.id] = hold;
  }
  const run = mine.filter((b) => !held[b.id]);
  if (run.length === 0)
    return {
      wait: Object.values(held).every(
        (h) => h === 'no-model' || h === 'model-gone',
      )
        ? 'model-missing'
        : 'held',
      held,
    };
  // The computer's limit over all projects stops every bot here, whatever the project's own limit says.
  if (f.computerHasRoom === false) return { wait: 'computer-limit', held };
  if (!f.hasRoom) return { wait: 'limit', held };
  if (backsOff(f.setup, f.now)) return { wait: 'backing-off', held };
  if (s.when === 'agents-idle' && f.agentWorking)
    return { wait: 'agents-busy', held };
  if (s.mainsOnly && f.onBattery) return { wait: 'battery', held };
  if (f.dreamRunning) return { wait: 'dream-running', held };
  if (f.botRunning) return { wait: 'running', held };
  return { run, held };
}

/**
 * What stops a build that is under way: a person said so. All else, as an agent at work or the battery, only keeps
 * one from beginning a step.
 */
const STOPS_BUILD: BotWait[] = [
  'off',
  'team-paused',
  'paused',
  'no-bot',
  'needs-tick',
];
/** Why a build may not go on now, and whether one that is under way stops for it. */
export type BuildBlock = {
  /** `practising`: the bot practises now, and the build is a real one. */
  wait: BotWait | 'practising';
  stops: boolean;
};

type BotStatus = {
  wait: BotWait;
  /** Bot pages that cannot be run, and why. */
  broken: { id: string; reason: 'unreadable' | 'newer-shellie' }[];
  /** Bots whose own last look failed (a token without Build read), and why; the others still run. */
  lookFailed: { id: string; reason: string }[];
  /** The Security auditor, after a press that started nothing, and why. */
  didNothing: { id: string; reason: string }[];
  /** Bots whose last look left some repositories alone, with a sentence for each; they run on the others. */
  notFor: { id: string; reason: string }[];
  /** Ticked bots that start nothing for a reason of their own; the others still run. */
  held: { id: string; hold: BotHold; reason: string | null }[];
};
type Status = Omit<BotStatus, 'lookFailed' | 'didNothing' | 'notFor'>;
/** What a bot's last look has to say: it failed (or left work alone), or it was not for some repositories. */
type LookNote = { kind: 'lookFailed' | 'notFor'; reason: string };

/** A bot as its hold is asked for: by its id alone where only that is known, such as the bot being made. */
type BotRef = Pick<BotPage, 'id'> & Partial<Pick<BotPage, 'kind' | 'runner'>>;

export type BotSchedulerDeps = {
  /** This computer, as a page names the one that runs its bot (`BotPage.runner`). */
  installId: string;
  settings: () => BotsAll;
  store: BotStore;
  /** The project behind a connection id; null when the connection is gone. `brainDir` null: no brain. */
  project: (connectionId: string) => {
    place: string;
    brainDir: string | null;
    /** The organization and project the connection points at now (`botsPlace`), as `BotsSettings.onFor` keeps it. */
    onFor: string;
  } | null;
  /** The brain's bot pages, read once per HEAD (`readBotPages`). */
  readPages: (brainDir: string) => Promise<BotPages>;
  /** Whether the brain holds a pause for the whole team. */
  teamPaused?: (brainDir: string) => Promise<boolean>;
  tracker: (connectionId: string) => {
    marks: Pick<
      MarksPart,
      | 'botCandidates'
      | 'staleBotClaims'
      | 'keeperCandidates'
      | 'staleKeeperClaims'
    >;
  } | null;
  /** Whether the model is there; null for an OpenCode model while its list was not read yet. */
  modelKnown: (model: string) => boolean | null;
  /** Reads OpenCode's list, for a try that cannot wait a minute for it. */
  readModels?: () => Promise<unknown>;
  /** Whether Shellie has a price for the model. */
  modelPriced: (model: string) => boolean;
  /** A use that cannot be read throws or rejects: then nothing starts. */
  hasRoom: (connectionId: string) => boolean | Promise<boolean>;
  /** Whether the monthly budget the model is paid from stops work. Not asked for what a person starts. */
  budgetStops?: (model: string | null) => BudgetStop | null;
  /** This computer's limit for all projects is not reached yet. */
  computerHasRoom?: () => boolean | Promise<boolean>;
  agentWorking: () => boolean;
  onBattery: () => boolean;
  dreamRunning: () => boolean;
  triage: (job: BotJob) => Promise<BotResult>;
  /** One Brain keeper run, and its look: the closed items worth one. */
  keeper: (job: BotJob) => Promise<BotResult>;
  /** A Brain keeper's run in shadow: proposes nothing. Other bots in shadow run as their try. */
  shadowKeeper?: (job: BotJob) => Promise<BotResult>;
  keeperLook: (o: {
    project: string;
    place: string;
    since: string;
    skip: string[];
    staleBefore: string;
  }) => Promise<BotFound[]>;
  /** One run of a bot made of blocks, and a try of one. */
  custom: (job: BotJob) => Promise<BotResult>;
  tryCustom: (job: BotJob) => Promise<BotResult>;
  tryItem: (job: BotJob) => Promise<BotResult>;
  /** One run of a bot that starts on a pull request, a try of one, and its look: the pull requests to run on. */
  pr: (job: BotJob) => Promise<BotResult>;
  tryPr: (job: BotJob) => Promise<BotResult>;
  prLook: (o: {
    project: string;
    place: string;
    bot: BotPage;
    skip: string[];
  }) => Promise<BotFound[]>;
  /** The same three for a bot that starts on a merged pull request and changes the wiki. */
  merged: (job: BotJob) => Promise<BotResult>;
  tryMerged: (job: BotJob) => Promise<BotResult>;
  mergedLook: (o: {
    project: string;
    place: string;
    bot: BotPage;
    skip: string[];
  }) => Promise<{
    found: BotFound[];
    note?: string;
    /** A sentence per repository the bot cannot work in, beside the ones it can. */
    notFor?: string;
  }>;
  /** The same three for a bot that starts on a failed build. */
  fix: (job: BotJob) => Promise<BotResult>;
  tryFix: (job: BotJob) => Promise<BotResult>;
  /** The failed builds to run on; with `note` when it left some alone for a reason worth saying (fail closed). */
  fixLook: (o: {
    project: string;
    place: string;
    bot: BotPage;
    skip: string[];
  }) => Promise<BotFound[] | { found: BotFound[]; note?: string }>;
  /**
   * The same three for the Implementer. `tryImplement` is a practising run (`shadow`) and Give it an item. The look
   * also gets what this computer knows of its items, and whether only answers count now.
   */
  implement: (job: BotJob) => Promise<BotResult>;
  tryImplement: (job: BotJob) => Promise<BotResult>;
  implementLook: (
    o: { project: string } & Parameters<typeof lookTriaged>[1],
  ) => ReturnType<typeof lookTriaged>;
  /** The Security auditor's look and run; left out, it does nothing here. */
  audit?: AuditCalls;
  /** `only`: just the runs of this kind that an earlier session left, which asks nothing of the tracker. */
  releaseOwnClaims: (o: {
    project: string;
    place: string;
    only?: 'auditor';
  }) => Promise<void>;
  /**
   * Why this bot cannot take this item now on a person's word, in plain words; null when it can. It throws when the
   * tracker does not answer.
   */
  itemBlocked?: (o: ItemAsked) => Promise<string | null>;
  /** After a start by a person was cut off: puts right the question it asked. It throws when the tracker does not answer. */
  settleStart?: (o: StartLeft) => Promise<void>;
  /** Takes the claim of a start that does not go on off the item. Never throws. */
  freeStart?: (o: StartLeft) => Promise<void>;
  /** Whether the row of a start that ended has nothing to say any more. */
  isRowOver?: (
    o: BotTarget & { project: string; place: string; asked: boolean },
  ) => Promise<boolean>;
  /** Why the bot could not build what it finds clear on a person's word; null when it could. */
  buildGate?: (o: {
    project: string;
    bot: BotPage;
    practising: boolean;
  }) => NotBuilt | null;
  now: () => number;
  /** Calls `fn` every `ms`; returns how to stop. */
  every: (ms: number, fn: () => Promise<void>) => () => void;
  /** Something the screens show changed. */
  changed: () => void;
  /** Records, per bot, the `since` the colleague accepted (`BotsSettings.acceptedSince`). */
  noteSince: (project: string, since: Record<string, string>) => Promise<void>;
  /** Drops everything kept for these bots (`withoutBot`): they are no longer in the brain. */
  forgetBots: (project: string, botIds: string[]) => Promise<void>;
  /** Records the place bots were switched on for (`BotsSettings.onFor`), for a switch-on from before it was kept. */
  notePlace: (project: string, onFor: string) => Promise<void>;
  /** Takes the switch-on and every tick back: the connection points at another project than they were given for. */
  forgetSwitchOn: (project: string) => Promise<void>;
};

type StartLeft = { project: string; place: string; wish: BotWish };

export type ItemAsked = BotTarget & {
  /** The mark of the claims of a start on it (`BotWish.claim`). */
  claim?: string;
  project: string;
  place: string;
  bot: BotPage;
  /** Every bot of the project: whose claim is on the item. */
  bots: BotPage[];
};

/** Why a bot cannot start on a person's word. `ends`: waiting does not help, the person has to do something first. */
type Gate = { why: string; ends: boolean };

/** How long a start waits after a limit stopped it in its run: the limit said that there was room. */
const LIMITED_REST_MS = LOOK_MS;
/** How long the row of a start that could not go keeps saying why, also when its item is done with. */
const WHY_KEPT_MS = 24 * 3_600_000;

const isStartable = (b: BotPage): b is BotPage & { kind: StartableKind } =>
  STARTABLE.some((kind) => kind === b.kind);

type Queued = BotFound & { botId: string };

/**
 * What a bot in shadow already did on this computer: the targets it ran on (never run twice here, as no claim in
 * Azure DevOps keeps another run off them) and how many runs it had today. A run a limit stopped counts for its day,
 * but its target is still to be done, unless it is too big for the limit (`tooBig`). One that had no repository to
 * read (`unread`) counts for neither, and one a person started not for the day.
 */
export function shadowDone(
  store: Pick<BotStore, 'runs'>,
  project: string,
  botId: string,
  now: number,
): { targets: string[]; today: number } {
  const mine = store
    .runs(project)
    .filter((r) => r.shadow === true && r.botId === botId && !r.unread);
  // A day as the person lives it.
  const from = dayStart(new Date(now)).getTime();
  return {
    targets: [...new Set(mine.filter(isPractised).map(jobKey))],
    today: mine.filter(
      (r) => r.wish === undefined && Date.parse(r.startedAt) >= from,
    ).length,
  };
}

/**
 * How a bot that starts on something other than a new or closed work item looks for its work, runs, and is tried (a
 * bot in shadow runs as its try). Its work is pull requests (`prKey`), builds (`buildKey`) or triaged work items. A
 * bot whose start has none is a keeper, a bot made of blocks or Triage, and goes the work-item way.
 */
type StartWiring = {
  look: (o: {
    project: string;
    place: string;
    bot: BotPage;
    skip: string[];
    /** Left alone as new work only: the bot practised on it, and an answer to its question may still come. */
    skipNew?: string[];
    onlyAnswers?: boolean;
  }) => Promise<
    BotFound[] | { found: BotFound[]; note?: string; notFor?: string }
  >;
  run: (job: BotJob) => Promise<BotResult>;
  tryRun: (job: BotJob) => Promise<BotResult>;
};

/** The tracker answers nobody now: its network, or its request limit. */
const answersNobody = (e: unknown): boolean =>
  e instanceof TrackerRateLimited ||
  (e instanceof TrackerError && e.kind === 'unreachable');

/** One item of each list in turn: [[a1, a2], [b1]] gives a1, b1, a2. */
function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1)
    for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function startBotScheduler(d: BotSchedulerDeps) {
  const implementer = implementerTurns(d.store);
  const audits = auditTurns(d);
  /** The projects whose Security auditor this computer runs, with its id, as their last turn read it. */
  const audited = new Map<string, string>();
  /** A new start kind is one more entry here, with its three in `BotSchedulerDeps`. */
  const byStart: Partial<Record<BotBlocks['starts'], StartWiring>> = {
    'pull-request': {
      look: (o) => d.prLook(o),
      run: (job) => d.pr(job),
      tryRun: (job) => d.tryPr(job),
    },
    'merged-pull-request': {
      look: (o) => d.mergedLook(o),
      run: (job) => d.merged(job),
      tryRun: (job) => d.tryMerged(job),
    },
    'failed-build': {
      look: (o) => d.fixLook(o),
      run: (job) => d.fix(job),
      tryRun: (job) => d.tryFix(job),
    },
    'triaged-work-item': {
      look: (o) =>
        d.implementLook({ ...o, ...implementer.known(o.project, o.bot) }),
      run: (job) => d.implement(job),
      tryRun: (job) => d.tryImplement(job),
    },
  };
  const wiringOf = (
    bot: Pick<BotPage, 'kind' | 'blocks'>,
  ): StartWiring | undefined => byStart[blocksOf(bot).starts];
  /**
   * What a bot in shadow is done with here (`shadowDone`). `answers`: the items whose answer it may still run on, for
   * a question of its own that a person posted; those stay in its look, for the answer only (`skipNew`).
   */
  const doneInShadow = (
    project: string,
    bot: BotPage,
    now: number,
  ): { targets: string[]; full: boolean; answers: ReadonlySet<string> } => {
    const { targets, today } = shadowDone(d.store, project, bot.id, now);
    const full = today >= SHADOW_PER_DAY;
    return bot.kind === 'implementer'
      ? {
          targets: implementer.done(project, bot.id, targets),
          full,
          answers: postedHere(d.store.runs(project)),
        }
      : { targets, full, answers: new Set() };
  };
  const queues = new Map<string, Queued[]>();
  const statuses = new Map<string, Status>();
  const released = new Set<string>();
  const auditsReleased = new Set<string>();
  const lookAsked = new Set<string>();
  /** When a project last had a run, in this session: projects take turns. */
  const lastRan = new Map<string, number>();
  /**
   * Items left alone for an hour, by `stopKey`: the person stopped them, or the setup failed on them. With `botId`
   * only that bot leaves it: its agent failed, and another bot may have another agent.
   */
  const stopped = new Map<
    string,
    { project: string; botId: string | null; item: string; at: number }
  >();
  const stopKey = (project: string, botId: string | null, item: string) =>
    `${project}:${botId ?? ''}:${item}`;
  const leaveAlone = (project: string, botId: string | null, item: string) =>
    stopped.set(stopKey(project, botId, item), {
      project,
      botId,
      item,
      at: d.now(),
    });
  /** The bots that rest, by project and bot: none of the repositories they need could be read. */
  const resting = new Map<string, { reason: string; at: number }>();
  const restKey = (project: string, botId: string) => `${project}:${botId}`;
  /** What the person gave back and no look was made for yet, by `givenKey`: it waits for its run. */
  const given = new Set<string>();
  const givenKey = (
    project: string,
    botId: string,
    t: { itemId: number; repo?: string | null },
  ) => `${project}:${botId}:${jobKey(t)}`;
  /** Projects whose last look failed: the next look that works takes that failure back. */
  const lookFailed = new Set<string>();
  /** Per project, how many looks it had: which bot's items go first in the next one. */
  const lookTurns = new Map<string, number>();
  /** Per project, the bots whose own last look has something to say. */
  const botLooks = new Map<string, Map<string, LookNote>>();
  const setLookNotes = (project: string, now: Map<string, LookNote>) => {
    const was = botLooks.get(project) ?? new Map<string, LookNote>();
    botLooks.set(project, now);
    if (
      was.size !== now.size ||
      [...now].some(
        ([id, n]) =>
          was.get(id)?.kind !== n.kind || was.get(id)?.reason !== n.reason,
      )
    )
      d.changed();
  };
  let current: {
    project: string;
    /** The bot that has the turn; empty for an ask. */
    botId: string;
    itemId: number;
    repo: string | null;
    abort: AbortController;
    isTry: boolean;
    /** A run of a bot that practises: it posts nothing. */
    practice?: boolean;
    /** A try of the bot that is being made here: the brain has no page of it. */
    isMade?: boolean;
    /** An ask about a bot holds the turn: no item is being worked on. */
    isAsk?: boolean;
    /** A person started it: the id of their wish. */
    wish?: string;
    /** The person stopped it, not sleep or a quit. */
    byPerson?: boolean;
  } | null = null;
  /** Why the starts of a person that wait do so, by their id; one that only waits for its turn has none. */
  const waitsFor = new Map<string, string>();
  /** Starts that a limit stopped in their run, and until when they are left alone. */
  const rests = new Map<string, number>();
  /** The computer went to sleep: nothing starts before the next minute it is awake. */
  let asleep = false;
  /** A person started something while the turn was taken. */
  let kicked = false;
  let busy = false;
  let closed = false;
  let chain: Promise<void> = Promise.resolve();

  const setStatus = (project: string, status: Status) => {
    const was = statuses.get(project);
    statuses.set(project, status);
    if (
      was?.wait !== status.wait ||
      was.broken.length !== status.broken.length ||
      JSON.stringify(was.held) !== JSON.stringify(status.held)
    )
      d.changed();
  };
  /** The model the bot runs with now, and what else decides whether it is held (`holdOf`). */
  const holdFacts = (
    project: string,
    bot: BotRef,
    /** Left out: the bot's own. */
    other?: string,
  ): Parameters<typeof holdOf>[0] => {
    const s = botsOf(d.settings(), project);
    const model = other ?? botModelOf(s, bot.id);
    const now = d.now();
    // An audit takes nothing from the project's limit, so that one's kind says nothing of it either.
    const audit = bot.kind === 'auditor' ? auditLimitOf(s, bot.id) : null;
    return {
      model,
      known: model === null ? false : d.modelKnown(model),
      setup: d.store.modelSetup(project, model ?? ''),
      priced: model !== null && d.modelPriced(model),
      limit: audit ?? s.limit,
      used: d.store.usedBy(project, bot.id, dayWindow(now).day),
      own: audit ?? ownLimitOf(s, bot.id),
      now,
    };
  };
  /** How many times in a row an item's run ended used up, by `givenKey`. */
  const usedUpRuns = new Map<string, number>();
  /** An item that keeps ending used up goes behind the others, so they are not kept waiting. */
  const inLine = (project: string, queue: Queued[]): Queued[] => {
    const isLast = (q: Queued) =>
      (usedUpRuns.get(givenKey(project, q.botId, q)) ?? 0) >= USED_UP_MAX;
    return [...queue.filter((q) => !isLast(q)), ...queue.filter(isLast)];
  };
  /** The run found its agent used up, and the plan's limit holds the model since: it is no failure of the model. */
  const isHeldNow = (result: BotResult, model: string): boolean =>
    result.kind === 'used-up' && d.budgetStops?.(model) === 'plan';
  /** Today's share does not hold a build that has its item: it would keep the lane from every other until tomorrow. */
  const monthStops = (model: string): BudgetStop | null =>
    d.budgetStops?.(model) === 'month' ? 'month' : null;
  /**
   * What the bot runs with when it starts by itself: its model, or its second one while a budget holds the first and
   * nothing holds the second. What a person starts goes by `holdFacts` and keeps the first; only an audit they ask
   * for goes by this too (`byHand`), and then the failures of the last hour do not count.
   */
  const runsWith = (
    project: string,
    bot: BotRef,
    byHand = false,
  ): {
    facts: ReturnType<typeof holdFacts>;
    hold: ReturnType<typeof holdOf>;
    instead?: Instead;
  } => {
    const look = (other?: string) => {
      const facts = holdFacts(project, bot, other);
      if (byHand) facts.setup = { ...facts.setup, failures: 0 };
      const budget = d.budgetStops?.(facts.model) ?? null;
      return { facts, budget, hold: holdOf({ ...facts, budget }) };
    };
    const first = look();
    const second = botsOf(d.settings(), project).seconds?.[bot.id];
    const byBudget =
      first.hold === 'budget' ||
      first.hold === 'budget-today' ||
      first.hold === 'plan-limit';
    if (!byBudget || !first.budget || !second) return first;
    const { facts, hold } = look(second);
    return hold
      ? first
      : { facts, hold, instead: { of: first.facts.model, why: first.budget } };
  };
  const isElsewhere = ({ kind, runner }: BotRef): boolean =>
    kind !== undefined && !runsOn({ kind, runner }, d.installId);
  const holdOfBot = (
    project: string,
    bot: BotRef,
  ): { hold: BotHold | null; reason: string | null } => {
    // What another computer runs is not this person's to put right.
    if (isElsewhere(bot)) return { hold: null, reason: null };
    const { facts, hold } = runsWith(project, bot);
    if (hold) return { hold, reason: holdReason(hold, facts.setup) };
    const rest = resting.get(restKey(project, bot.id));
    return rest && facts.now - rest.at < UNREAD_REST_MS
      ? { hold: 'repository-unread', reason: rest.reason }
      : { hold: null, reason: null };
  };
  /** Why the bot's second model cannot take over, its budget aside. */
  const secondHold = (project: string, bot: BotRef): string | null => {
    const second = botsOf(d.settings(), project).seconds?.[bot.id];
    if (!second || isElsewhere(bot)) return null;
    const facts = holdFacts(project, bot, second);
    const hold = holdOf({ ...facts, budget: null });
    return hold ? holdReason(hold, facts.setup) : null;
  };
  /** Which of these bots are held now, with why. */
  const heldOf = (project: string, bots: BotPage[]): BotStatus['held'] =>
    bots.flatMap((b) => {
      const { hold, reason } = holdOfBot(project, b);
      return hold ? [{ id: b.id, hold, reason }] : [];
    });
  const lastRunOf = (project: string) =>
    Math.max(
      lastRan.get(project) ?? 0,
      // An audit goes when nobody else has work, so it does not cost the project its turn.
      Date.parse(
        d.store.runs(project).find((r) => !isAuditKey(r.itemId))?.startedAt ??
          '',
      ) || 0,
    );
  const stoppedItems = (project: string, botId: string): string[] => {
    const since = d.now() - ITEM_SKIP_MS;
    const out: string[] = [];
    for (const [key, s] of stopped) {
      if (s.at <= since) stopped.delete(key);
      else if (s.project === project && (s.botId ?? botId) === botId)
        out.push(s.item);
    }
    return out;
  };

  async function pages(project: string) {
    const info = d.project(project);
    const read = info?.brainDir
      ? await d.readPages(info.brainDir)
      : { bots: [], broken: [] };
    return { info, ...read, unread: 'failed' in read && !!read.failed };
  }

  type Info = NonNullable<ReturnType<BotSchedulerDeps['project']>>;
  type DayRoom = { own: () => boolean; computer: () => boolean };
  const teamPausedIn = async (info: Info): Promise<boolean> =>
    info.brainDir !== null && (await d.teamPaused?.(info.brainDir)) === true;
  /**
   * Whether the limits of the day leave room, for `stepNow` and `gateNow`, which answer in one go. Read before the
   * pause and all else they look at. A use that could not be read is thrown where it is asked for.
   */
  const roomOf = async (project: string): Promise<DayRoom> => {
    const later = async (ask: () => boolean | Promise<boolean>) => {
      try {
        const room = await ask();
        return () => room;
      } catch (e) {
        return () => {
          throw e;
        };
      }
    };
    const [own, computer] = await Promise.all([
      later(() => d.hasRoom(project)),
      later(() => d.computerHasRoom?.() ?? true),
    ]);
    return { own, computer };
  };
  /**
   * What may start now, of these bots. An audit has a limit of its own, so it has room whatever the others used, and
   * failures of its own (`auditTurns`): what the others fail on, as a refused token, does not stop it.
   */
  const stepNow = (
    project: string,
    info: Info,
    o: { settings: BotsSettings; teamPaused: boolean; bots: BotPage[] },
    /** Null for an audit. */
    room: DayRoom | null,
  ) =>
    nextStep({
      ...o,
      setup: room === null ? noFailures() : d.store.setup(project),
      hasBrain: info.brainDir !== null,
      hold: (b) => holdOfBot(project, b).hold,
      hasRoom: room === null || room.own(),
      computerHasRoom: room === null || room.computer(),
      agentWorking: d.agentWorking(),
      onBattery: d.onBattery(),
      dreamRunning: d.dreamRunning(),
      botRunning: false,
      now: d.now(),
    });

  /** Drops what is kept for bots that are no longer in the brain; gives their ids. */
  async function forgetGone(
    project: string,
    before: BotsSettings,
    read: BotPages | null,
  ): Promise<string[]> {
    const gone = goneBots(before, read);
    if (gone.length > 0) {
      // Tidying up is no reason to run nothing: what is left goes with the next look.
      await d.forgetBots(project, gone).catch(() => undefined);
      d.changed();
    }
    return gone;
  }

  /** What one bot finds to do: new work first, then claims other computers left. */
  async function lookFor(
    project: string,
    bot: BotPage,
    place: string,
    tracker: NonNullable<ReturnType<BotSchedulerDeps['tracker']>>,
    skip: string[],
    staleBefore: string,
    /** Of a bot that practises: `onlyAnswers` to its posted questions, for it had its runs of the day. */
    practice: { onlyAnswers: boolean; skipNew: string[] },
    /** Why the look left some of the bot's work alone, shown with the bot like a look that failed. */
    note: (n: LookNote) => void = () => undefined,
  ): Promise<Queued[]> {
    const mine = (found: BotFound[]) =>
      found.map((q) => ({ ...q, botId: bot.id }));
    if (bot.kind === 'keeper')
      return mine(
        await d.keeperLook({
          project,
          place,
          since: bot.since,
          skip,
          staleBefore,
        }),
      );
    const wiring = wiringOf(bot);
    if (wiring) {
      const looked = await wiring.look({
        project,
        place,
        bot,
        skip,
        ...(practice.onlyAnswers ? { onlyAnswers: true } : {}),
        ...(practice.skipNew.length > 0 ? { skipNew: practice.skipNew } : {}),
      });
      if (Array.isArray(looked)) return mine(looked);
      if (looked.note) note({ kind: 'lookFailed', reason: looked.note });
      else if (looked.notFor) note({ kind: 'notFor', reason: looked.notFor });
      return mine(looked.found);
    }
    // Triage's tags, or the bot's own; new items, or closed ones for a bot that starts there.
    const tags = kindTags(bot);
    const closed = blocksOf(bot).starts === 'closed-work-item';
    const fresh = closed
      ? await tracker.marks.keeperCandidates(place, bot.since, skip, tags)
      : await tracker.marks.botCandidates(place, bot.since, skip, tags);
    const stale = closed
      ? await tracker.marks.staleKeeperClaims(
          place,
          bot.since,
          staleBefore,
          tags,
        )
      : await tracker.marks.staleBotClaims(place, bot.since, staleBefore, tags);
    return [
      ...fresh.map((i) => ({
        itemId: i.id,
        takeOver: false,
        ...withRepo(i.repo),
        botId: bot.id,
      })),
      ...stale
        .filter((i) => !skip.includes(jobKey({ itemId: i.id, repo: i.repo })))
        .map((i) => ({
          itemId: i.id,
          takeOver: true,
          ...withRepo(i.repo),
          botId: bot.id,
        })),
    ];
  }

  /** Once a session, before anything of the project runs: the claims an earlier one left come off. */
  async function releaseOnce(project: string, place: string): Promise<void> {
    if (released.has(project)) return;
    await d.releaseOwnClaims({ project, place });
    released.add(project);
  }

  /** What runs a bot on an item, for real or as practice. */
  const runnerOf = (
    bot: BotPage,
    shadow: boolean,
  ): ((job: BotJob) => Promise<BotResult>) => {
    const wiring = wiringOf(bot);
    const run = shadow
      ? bot.kind === 'keeper'
        ? d.shadowKeeper
        : (wiring?.tryRun ?? (bot.kind === 'custom' ? d.tryCustom : d.tryItem))
      : bot.kind === 'keeper'
        ? d.keeper
        : (wiring?.run ?? (bot.kind === 'custom' ? d.custom : d.triage));
    if (!run) throw new Error('This bot cannot practise here');
    return run;
  };

  /**
   * Why the bot cannot start here on a person's word. They chose, so what only keeps a bot from working by itself (an
   * agent at work, the battery, a dream, failures of the last hour, the runs of a day of practice) does not count.
   */
  async function gateOf(
    project: string,
    bot: BotPage,
    info: Info,
  ): Promise<Gate | null> {
    const room = await roomOf(project);
    const teamPaused = await teamPausedIn(info);
    if (holdFacts(project, bot).known === null)
      await d.readModels?.().catch(() => undefined);
    return gateNow(project, bot, info, teamPaused, room);
  }

  /** The same by what is known at this moment. */
  function gateNow(
    project: string,
    bot: BotPage,
    info: Info,
    teamPaused: boolean,
    room: DayRoom,
  ): Gate | null {
    const s = botsOf(d.settings(), project);
    const ends = (why: string): Gate => ({ why, ends: true });
    const waits = (why: string): Gate => ({ why, ends: false });
    if (!s.enabled || (s.onFor !== null && s.onFor !== info.onFor))
      return ends('Bots are off for this project on this computer.');
    if (s.off.includes(bot.id))
      return ends(`${bot.name} is switched off on this computer.`);
    if (waitingForTick(s, [bot]).length > 0)
      return ends('It needs your OK first. Give it on the bot’s page.');
    const off = d.store.setup(project).off;
    if (off !== null && goesOffWithOthers(bot))
      return waits(`Bots switched themselves off here: ${off}`);
    if (teamPaused)
      return waits('A colleague paused the bots for the whole team.');
    if (s.paused) return waits('Bots are paused on this computer.');
    if (bot.kind === 'auditor') {
      // It has no item that waits for it, so a budget holds it for a person too; the limits of the others do not.
      const { facts, hold } = runsWith(project, bot, true);
      return hold ? waits(`${holdReason(hold, facts.setup)}.`) : null;
    }
    const facts = holdFacts(project, bot);
    const hold = holdOf({ ...facts, setup: { ...facts.setup, failures: 0 } });
    if (hold) return waits(`${holdReason(hold, facts.setup)}.`);
    if (!room.computer())
      return waits('This computer’s limit for bots is used up for today.');
    if (!room.own())
      return waits('The project’s limit for bots is used up for today.');
    if (bot.kind !== 'implementer') return null;
    const no = d.buildGate?.({
      project,
      bot,
      practising: bot.shadow === true,
    });
    if (!no) return null;
    return { why: noBuildWords(no), ends: no.why === 'ok' };
  }

  /** Whether the build of another item is all that is in the way: the start then only waits for its turn. */
  const isBuilding = (project: string, bot: BotPage): boolean =>
    bot.kind === 'implementer' &&
    d.buildGate?.({ project, bot, practising: bot.shadow === true })?.why ===
      'turn';

  /** Ends a wish and says why on its row. */
  async function endWish(
    project: string,
    wish: BotWish,
    why: string | null,
    runId: string | null = null,
  ): Promise<void> {
    await d.store.endWish(project, wish.id, { why, runId });
    waitsFor.delete(wish.id);
    rests.delete(wish.id);
    d.changed();
    if (why !== null) await free(project, wish);
  }
  async function free(project: string, wish: BotWish): Promise<void> {
    const place = d.project(project)?.place;
    if (place !== undefined && !wish.practising)
      await d.freeStart?.({ project, place, wish }).catch(() => undefined);
  }

  /**
   * The starts a person took off while what they left on the item is not put right yet: `asking` while the tracker is
   * asked, `later` when it did not answer. None of them runs any more.
   */
  const leaving = new Map<string, 'asking' | 'later'>();

  /**
   * Forgets a start the person took off, once the question a cut off run of it may have asked is put right: the
   * reply is read by that run. Without the tracker it stays in the line, with why, and is tried again.
   */
  async function takeOff(project: string, wish: BotWish): Promise<void> {
    const place = d.project(project)?.place;
    if (place !== undefined) {
      leaving.set(wish.id, 'asking');
      try {
        await d.settleStart?.({ project, place, wish });
      } catch (e) {
        leaving.set(wish.id, 'later');
        rests.set(wish.id, d.now() + LIMITED_REST_MS);
        waitsFor.set(
          wish.id,
          `It is taken off once the tracker answers, because its question may be on the item: ${errorMessage(e)}`,
        );
        d.changed();
        return;
      }
    }
    await d.store.dropWish(project, wish.id);
    leaving.delete(wish.id);
    waitsFor.delete(wish.id);
    rests.delete(wish.id);
    d.changed();
    // Another bot at work on the item has a claim of this computer's too.
    if (!isAtWork(project, wish)) await free(project, wish);
  }

  const isLeft = (project: string, wish: BotWish): boolean =>
    !leaving.has(wish.id) &&
    d.store.wishes(project).some((w) => w.id === wish.id && !w.ended);

  /** Runs the first start of a person that can go; false when none can. `until`: of those pressed by then. */
  async function serve(until = Infinity): Promise<boolean> {
    for (const { project, wish } of d.store.waiting()) {
      if (closed) return false;
      if (Date.parse(wish.at) > until) continue;
      if ((rests.get(wish.id) ?? 0) > d.now()) continue;
      const left = leaving.get(wish.id);
      if (left === 'later') await takeOff(project, wish);
      if (left) continue;
      const waits = (why: string) => {
        if (waitsFor.get(wish.id) === why) return;
        waitsFor.set(wish.id, why);
        d.changed();
      };
      try {
        if (await serveOne(project, wish, waits)) return true;
      } catch (e) {
        waits(`It could not start yet: ${errorMessage(e)}`);
      }
    }
    return false;
  }

  /** The bot of the wish as its page is now, when it may go; null when the wish ended or waits, which it then says. */
  async function mayGo(
    project: string,
    wish: BotWish,
    waits: (why: string) => void,
  ): Promise<{ bot: BotPage; bots: BotPage[] } | null> {
    const ends = async (why: string) => {
      await endWish(project, wish, why);
      return null;
    };
    const { info, bots, unread } = await pages(project);
    if (!info) return ends('The project is not in Shellie any more.');
    const bot = bots.find((b) => b.id === wish.botId);
    if (!bot || !isStartable(bot)) {
      if (!unread) return ends('The project has no such bot any more.');
      waits('The brain could not be read.');
      return null;
    }
    const practising = bot.shadow === true;
    if (practising !== wish.practising)
      return ends(
        practising
          ? 'The bot practises since you started it. Start it again if that is fine.'
          : 'The bot works for real since you started it. Start it again if that is fine.',
      );
    const gate = await gateOf(project, bot, info);
    if (!gate) return { bot, bots };
    if (gate.ends) return ends(gate.why);
    waits(gate.why);
    return null;
  }

  /** Whether the wish had its run. It throws when the tracker, or the brain, does not answer. */
  async function serveOne(
    project: string,
    wish: BotWish,
    waits: (why: string) => void,
  ): Promise<boolean> {
    const info = d.project(project);
    if (!info) {
      await endWish(project, wish, 'The project is not in Shellie any more.');
      return false;
    }
    const { place } = info;
    await releaseOnce(project, place);
    await d.settleStart?.({ project, place, wish });
    // Shellie was gone between the end of its run and this line.
    const had = d.store
      .runs(project)
      .find(
        (r) =>
          r.wish === wish.id &&
          !['running', 'stopped'].includes(r.outcome) &&
          (!r.limited || r.tooBig),
      );
    if (had) {
      await endWish(project, wish, had.reason, had.id);
      return false;
    }
    const first = await mayGo(project, wish, waits);
    if (!first) return false;
    const target = { itemId: wish.itemId, repo: wish.repo };
    const { claim } = wish;
    const asked = { ...target, ...first, project, place, claim };
    const blocked = await d.itemBlocked?.(asked);
    if (blocked) {
      await endWish(project, wish, blocked);
      return false;
    }
    // Asked again: the tracker took a while, and the person or a colleague may have changed their mind meanwhile. From
    // here on nothing waits before the run.
    const room = await roomOf(project);
    const still = await mayGo(project, wish, waits);
    if (!still || closed || asleep || !isLeft(project, wish)) return false;
    const { bot } = still;
    const practising = bot.shadow === true;
    const model = botModelOf(botsOf(d.settings(), project), bot.id);
    if (model === null || gateNow(project, bot, info, false, room))
      return false;
    waitsFor.delete(wish.id);
    const abort = new AbortController();
    const mine: NonNullable<typeof current> = {
      project,
      botId: bot.id,
      ...target,
      abort,
      isTry: false,
      wish: wish.id,
      ...(practising ? { practice: true } : {}),
    };
    current = mine;
    d.changed();
    let result: BotResult;
    try {
      result = await runnerOf(
        bot,
        practising,
      )({
        project,
        place: info.place,
        bot,
        ...target,
        model,
        signal: abort.signal,
        wish: wish.id,
        claim,
        ...(practising ? { shadow: true } : { takeOver: true }),
      });
    } catch (e) {
      result = { outcome: 'failed', reason: errorMessage(e), runId: null };
    } finally {
      current = null;
    }
    const { outcome, kind, runId } = result;
    if (outcome === 'posted' || outcome === 'tried') {
      await d.store.setupOk(project);
      if (!result.noAgent) await d.store.modelOk(project, model);
      await endWish(project, wish, null, runId);
    } else if (outcome === 'stopped') {
      // Sleep and a quit keep it: it goes again.
      if (mine.byPerson) await endWish(project, wish, YOU_STOPPED, runId);
    } else if (outcome === 'failed' && kind === 'limit') {
      rests.set(wish.id, d.now() + LIMITED_REST_MS);
      waits(`${result.reason ?? 'A limit is used up'}.`);
    } else if (
      outcome === 'failed' &&
      runId !== null &&
      (await isAskedAfterAll(project, wish, runId, waits))
    ) {
      // Its question is on the item: only what came after that failed.
    } else {
      // The bot itself leaves it for a while too. A person's start says nothing of the others: no failure is counted.
      if (outcome === 'failed') leaveAlone(project, null, jobKey(target));
      if (result.reason === WRONG_MODEL)
        await d.store.modelOff(project, model, WRONG_MODEL);
      const lost = async () =>
        (runId !== null && d.store.run(project, runId)?.reason) ||
        (await d.itemBlocked?.(asked).catch(() => null)) ||
        'Another computer took it first.';
      await endWish(
        project,
        wish,
        result.reason ??
          (outcome === 'failed' ? 'It could not run.' : await lost()),
        runId,
      );
    }
    d.changed();
    return true;
  }

  /** Whether the run that failed had asked its question: then the start went well, or is settled at a later try. */
  async function isAskedAfterAll(
    project: string,
    wish: BotWish,
    runId: string,
    waits: (why: string) => void,
  ): Promise<boolean> {
    const place = d.project(project)?.place;
    if (place === undefined || !d.store.run(project, runId)?.implement)
      return false;
    try {
      await d.settleStart?.({ project, place, wish });
    } catch (e) {
      rests.set(wish.id, d.now() + LIMITED_REST_MS);
      waits(`Its question may be on the item already: ${errorMessage(e)}`);
      return true;
    }
    if (d.store.run(project, runId)?.outcome !== 'posted') return false;
    await endWish(project, wish, null, runId);
    return true;
  }

  /** When the rows of a project were last held against its items. */
  const tidied = new Map<string, number>();
  /** Puts away the rows of starts whose item is closed, or whose question was answered and read elsewhere. */
  async function tidyRows(project: string, place: string): Promise<void> {
    if (!d.isRowOver || d.now() - (tidied.get(project) ?? -Infinity) < LOOK_MS)
      return;
    tidied.set(project, d.now());
    for (const w of d.store.wishes(project)) {
      if (!w.ended) continue;
      // Why it could not is there to be read first; the person can clear it sooner.
      if (
        w.ended.why !== null &&
        d.now() - Date.parse(w.ended.at) < WHY_KEPT_MS
      )
        continue;
      const last = d.store
        .runs(project)
        .find((r) => r.implement && !r.try && jobKey(r) === jobKey(w));
      const isOver = await d
        .isRowOver({
          project,
          place,
          itemId: w.itemId,
          repo: w.repo,
          asked: last?.outcome === 'posted' && last.implement?.asked === true,
        })
        .catch(() => false);
      if (!isOver) continue;
      await d.store.dropWish(project, w.id);
      d.changed();
    }
  }

  /** One project's turn; true when it ran an item. */
  async function turn(project: string, read: BotsSettings): Promise<boolean> {
    const info = d.project(project);
    if (!info) {
      setStatus(project, { wait: 'off', broken: [], held: [] });
      return false;
    }
    const found = info.brainDir
      ? await d.readPages(info.brainDir)
      : { bots: [], broken: [] };
    const { broken } = found;
    // The Security auditor has a turn of its own, after everybody's (`auditTurn`).
    const bots = found.bots.filter((b) => b.kind !== 'auditor');
    const auditor = found.bots.find(isAuditHere);
    if (auditor) audited.set(project, auditor.id);
    else {
      audited.delete(project);
      // Pages that could not be read this once say nothing of who runs it.
      if (!('failed' in found && found.failed)) audits.forget(project);
    }
    // Bots are on for the project the colleague switched them on for. A connection saved with another organization
    // or project keeps its id, and with it these settings: nothing runs there until bots are switched on for it.
    if (read.enabled && read.onFor !== null && read.onFor !== info.onFor) {
      await d.forgetSwitchOn(project);
      queues.delete(project);
      released.delete(project);
      setStatus(project, { wait: 'off', broken: [], held: [] });
      d.changed();
      return false;
    }
    if (read.enabled && read.onFor === null)
      await d.notePlace(project, info.onFor);
    const gone = await forgetGone(project, read, info.brainDir ? found : null);
    // A bot accepted before Shellie kept the since it was accepted with: its since as it is now, recorded once and
    // without a tick. From then on a since moved earlier waits for one.
    let s = gone.reduce(withoutBot, read);
    const unrecorded = s.enabled ? unrecordedSince(s, found.bots) : {};
    if (Object.keys(unrecorded).length > 0) {
      await d.noteSince(project, unrecorded);
      s = { ...s, acceptedSince: { ...s.acceptedSince, ...unrecorded } };
    }
    const teamPaused = () => teamPausedIn(info);
    if (bots.length === 0 && auditor) {
      // Alone, what it waits for is what the project waits for.
      const own = stepNow(
        project,
        info,
        { settings: s, teamPaused: await teamPaused(), bots: [auditor] },
        null,
      );
      setStatus(project, {
        wait: 'wait' in own ? own.wait : 'nothing-new',
        broken,
        held: heldOf(project, own.held[auditor.id] ? [auditor] : []),
      });
      return false;
    }
    const room = await roomOf(project);
    const step = stepNow(
      project,
      info,
      { settings: s, teamPaused: await teamPaused(), bots },
      room,
    );
    // The bots this turn is about, as they are held when the status is set: a run may have changed that.
    const about = bots.filter(
      (b) =>
        step.held[b.id] !== undefined ||
        ('run' in step && step.run.includes(b)),
    );
    const say = (wait: BotWait) =>
      setStatus(project, { wait, broken, held: heldOf(project, about) });
    if ('wait' in step) {
      say(step.wait);
      return false;
    }
    const tracker = d.tracker(project);
    if (!tracker) throw new Error('The project’s connection is not there');
    await releaseOnce(project, info.place);
    const now = d.now();
    let queue = queues.get(project) ?? [];
    if (
      lookAsked.delete(project) ||
      now - (d.store.lastLook(project) ?? 0) >= LOOK_MS
    ) {
      const staleBefore = new Date(now - STALE_CLAIM_MS).toISOString();
      // What is given back while this look goes waits for the next one, as does what a held bot was given, or one
      // this look is not for.
      const others = [
        ...Object.keys(step.held),
        ...found.bots.filter((b) => !bots.includes(b)).map((b) => b.id),
      ];
      const lookedFor = [...given].filter(
        (k) =>
          k.startsWith(`${project}:`) &&
          !others.some((id) => k.startsWith(`${project}:${id}:`)),
      );
      // Each bot looks for its own kind of work. A look that fails is that bot's: it waits with its reason and the
      // others carry on. Only when every look fails is it the project's failure. That says something only when every
      // bot looked: beside one that is held, or had its runs of the day, the failure must be one that meets every bot.
      // A refused token is not: Azure DevOps answers a token without one right (Build: Read) the same way.
      const lists: Queued[][] = [];
      const lookNotes = new Map<string, LookNote>();
      const errors: unknown[] = [];
      let allLooked = Object.keys(step.held).length === 0;
      for (const bot of step.run) {
        // A bot in shadow looks only while it has runs left today, and never at what it ran on here. An answer to a
        // question that was posted from here is neither: that run is a real one.
        const shadow = bot.shadow ? doneInShadow(project, bot, now) : null;
        if (shadow?.full && shadow.answers.size === 0) {
          allLooked = false;
          continue;
        }
        const skip = [
          ...new Set([
            ...d.store.skippedItems(project, ITEM_SKIP_MS),
            ...stoppedItems(project, bot.id),
            ...(shadow?.targets ?? []).filter((k) => !shadow?.answers.has(k)),
          ]),
        ];
        // Which of these have a question that is still asked only the look can tell, from their tags.
        const skipNew = (shadow?.targets ?? []).filter((k) =>
          shadow?.answers.has(k),
        );
        try {
          lists.push(
            await lookFor(
              project,
              bot,
              info.place,
              tracker,
              skip,
              staleBefore,
              { onlyAnswers: shadow?.full === true, skipNew },
              (n) => lookNotes.set(bot.id, n),
            ),
          );
        } catch (e) {
          lookNotes.set(bot.id, {
            kind: 'lookFailed',
            reason: errorMessage(e),
          });
          errors.push(e);
        }
      }
      const noneWorked = lists.length === 0 && errors.length > 0;
      if (noneWorked && (allLooked || errors.some(answersNobody)))
        throw errors.find(answersNobody) ?? errors[0];
      setLookNotes(project, lookNotes);
      // Bots take turns in the line, one item each, and the bot that goes first moves on with every look: a bot
      // with many items, or one late in the brain's order, never keeps the others waiting.
      const first = (lookTurns.get(project) ?? 0) % Math.max(lists.length, 1);
      lookTurns.set(project, (lookTurns.get(project) ?? 0) + 1);
      queue = inLine(
        project,
        interleave([...lists.slice(first), ...lists.slice(0, first)]),
      );
      // From here the line says what waits.
      queues.set(project, queue);
      for (const k of lookedFor) given.delete(k);
      await d.store.looked(project);
      // A look that failed once (a laptop waking before its network) is over with the next one that works;
      // only failures in a row may hold the project back.
      if (!noneWorked && lookFailed.delete(project))
        await d.store.setupOk(project);
    }
    // An item of a bot that left the brain, or was switched off here, since the look is dropped; so is one of a bot
    // in shadow that ran on it since, or has no runs left today.
    const blocked = (q: Queued): boolean => {
      const b = step.run.find((x) => x.id === q.botId);
      if (!b) return true;
      if (!b.shadow || q.live) return false;
      const done = doneInShadow(project, b, now);
      return done.full || done.targets.includes(jobKey(q));
    };
    // An item of a bot that is held keeps its place, and the others pass it.
    let at = 0;
    while (at < queue.length)
      if (step.held[queue[at].botId]) at += 1;
      else if (blocked(queue[at])) queue.splice(at, 1);
      else break;
    const next: Queued | undefined = queue.splice(at, 1)[0];
    queues.set(project, queue);
    const looked = step.run.find((b) => b.id === next?.botId);
    if (!next || !looked) {
      say('nothing-new');
      return false;
    }
    // Asked again, not as it was when the turn began: the look took a while, and the person may have switched bots
    // off, paused them, taken back an OK or chosen another model. The team's pause and the bot's page first: from
    // the settings on nothing waits, so nothing changes any more before the run starts.
    const roomNow = await roomOf(project);
    const pausedNow = await teamPaused();
    const { bots: pagesNow } = await pages(project);
    // Asleep or closing since: a stop finds no run to end yet, so none may start. The item keeps its place.
    if (closed || asleep) {
      queue.splice(at, 0, next);
      return false;
    }
    const bot = pagesNow.find((b) => b.id === looked.id);
    // Removed, let go live or put back to practising since: the next look finds what it is to do now.
    if (!bot || (bot.shadow === true) !== (looked.shadow === true)) {
      say('nothing-new');
      return false;
    }
    const fresh = botsOf(d.settings(), project);
    const still = stepNow(
      project,
      info,
      { settings: fresh, teamPaused: pausedNow, bots: [bot] },
      roomNow,
    );
    // The Implementer has no second one: its OK is for one model.
    const { facts, instead } = runsWith(project, bot);
    const { model } = facts;
    if ('wait' in still || model === null) {
      queue.splice(at, 0, next);
      // What stops this one bot is not what stops the project.
      const own: BotWait[] = ['no-bot', 'needs-tick', 'model-missing', 'held'];
      say(
        'wait' in still && !own.includes(still.wait)
          ? still.wait
          : 'nothing-new',
      );
      return false;
    }
    const abort = new AbortController();
    // A bot in shadow runs as its try: no claim, nothing written to Azure DevOps or the brain. All but the answer to
    // a question a person posted from here.
    const shadowRun = bot.shadow === true && next.live !== true;
    current = {
      project,
      botId: bot.id,
      itemId: next.itemId,
      repo: next.repo ?? null,
      abort,
      isTry: false,
      ...(shadowRun ? { practice: true } : {}),
    };
    lastRan.set(project, now);
    say('running');
    let result: BotResult;
    try {
      result = await runnerOf(
        bot,
        shadowRun,
      )({
        project,
        place: info.place,
        bot,
        itemId: next.itemId,
        repo: next.repo ?? null,
        model,
        ...(instead ? { instead } : {}),
        signal: abort.signal,
        ...(shadowRun ? { shadow: true } : { takeOver: next.takeOver }),
        ...(next.cleared ? { cleared: next.cleared } : {}),
      });
    } catch (e) {
      // Thrown before the run could end itself (a claim or a mark the server refused): a setup failure on this
      // item. It is left for an hour, and only a run that posts takes the failure back, not the next look.
      result = {
        outcome: 'failed',
        kind: 'setup',
        reason: errorMessage(e),
        runId: null,
      };
    } finally {
      current = null;
    }
    if (
      result.outcome === 'posted' ||
      (bot.shadow === true && result.outcome === 'tried')
    ) {
      await d.store.setupOk(project);
      // A run without the agent (a closed item with nothing left to read) says nothing about its model.
      if (!result.noAgent) await d.store.modelOk(project, model);
    }
    // The item changed while the agent read: nobody's failure, and the next look takes it as it is then. One that
    // does so again within the hour is left for the rest of an hour, or every look would pay for an agent.
    const lostBefore = (r: BotRun) =>
      r.id !== result.runId &&
      r.botId === bot.id &&
      r.outcome === 'lost-claim' &&
      jobKey(r) === jobKey(next) &&
      Date.parse(r.startedAt) > now - ITEM_SKIP_MS;
    if (
      result.outcome === 'lost-claim' &&
      result.runId !== null &&
      d.store.runs(project).some(lostBefore)
    )
      leaveAlone(project, bot.id, jobKey(next));
    const why = result.reason ?? 'It could not run';
    const key = givenKey(project, bot.id, next);
    if (result.outcome === 'failed' && isHeldNow(result, model))
      usedUpRuns.set(key, (usedUpRuns.get(key) ?? 0) + 1);
    // The day's limit says nothing of it.
    else if (result.kind !== 'limit') usedUpRuns.delete(key);
    if (
      result.outcome === 'failed' &&
      (result.kind === 'limit' || isHeldNow(result, model))
    ) {
      // Nobody's failure: the item is next again as soon as the limit has room, or on the bot's second model. (One
      // that is too big for the limit comes back as the item's own.)
      queues.set(project, inLine(project, [next, ...queue]));
    } else if (result.outcome === 'failed' && result.kind === 'repository') {
      // Only this bot needs them: the others, the item and the project's own count are left as they were.
      resting.set(restKey(project, bot.id), { reason: why, at: d.now() });
    } else if (
      result.outcome === 'failed' &&
      (result.kind === 'agent' || result.kind === 'used-up')
    ) {
      // The agent's, with the model this run went with: every bot that runs with it now would fail the same way.
      queues.set(
        project,
        queue.filter(
          (q) => runsWith(project, { id: q.botId }).facts.model !== model,
        ),
      );
      leaveAlone(project, bot.id, jobKey(next));
      // Another model than the chosen one may cost money the colleague never agreed to: off at once.
      if (why === WRONG_MODEL) await d.store.modelOff(project, model, why);
      else await d.store.modelFailed(project, model, why);
    } else if (result.outcome === 'failed' && result.kind === 'setup') {
      // What is wrong is not the item: the others would fail the same way.
      queues.set(project, []);
      // And the item is left for an hour: if it is this one item that goes badly, the others still get
      // their turn, and a run that posts takes the failure back.
      leaveAlone(project, null, jobKey(next));
      await d.store.setupFailed(project, why);
    }
    say('nothing-new');
    d.changed();
    return true;
  }

  const isAuditHere = (b: BotPage): boolean =>
    d.audit !== undefined && b.kind === 'auditor' && !isElsewhere(b);
  /** What the person gave back to this bot and waits for its run, by `givenKey`. */
  const givenTo = (project: string, botId: string): string[] =>
    [...given].filter((k) => k.startsWith(`${project}:${botId}:`));

  /**
   * The Security auditor's turn in a project; true when it ran. It has no line: what is next is the audit's to say.
   * `byHand`: a person asked for it now. Then only what they would be told holds it (`gateOf`), not its rest.
   */
  async function auditTurn(project: string, byHand: boolean): Promise<boolean> {
    const { info, bots, broken } = await pages(project);
    const bot = bots.find(isAuditHere);
    if (!d.audit || !info || !bot) return false;
    const mayRun = async (page: BotPage): Promise<boolean> => {
      if (byHand) return (await gateOf(project, page, info)) === null;
      const teamPaused = await teamPausedIn(info);
      const settings = botsOf(d.settings(), project);
      const o = { settings, teamPaused, bots: [page] };
      return 'run' in stepNow(project, info, o, null);
    };
    if (!(await mayRun(bot))) return false;
    if (!byHand && !audits.isLookDue(project, LOOK_MS)) return false;
    const again = givenTo(project, bot.id);
    // "Try again" is asked by a person too, so it does not wait for the day the next look is due.
    const asked = byHand || again.length > 0;
    const next = await lookForAudit(project, bot, info.place, asked);
    if (next === 'failed') return false;
    const taken = () => again.forEach((k) => given.delete(k));
    if (!next) {
      taken();
      // A person's press was taken, and only the look showed that nothing is left.
      const why = asked && (await whyNoAudit(project, bot));
      if (why) audits.say(project, bot.id, why);
      return false;
    }
    // Asked again, as in `turn`: the look took a while. From the settings on nothing waits before the run.
    const page = (await pages(project)).bots.find(
      (b) => b.id === bot.id && isAuditHere(b),
    );
    const isHeld = !page || !(await mayRun(page));
    // What a person started meanwhile goes first, but for what they pressed after this one.
    if (isHeld || closed || asleep || (kicked && !byHand)) {
      if (!byHand || again.length > 0) audits.lookNow(project);
      return false;
    }
    const { facts, instead } = runsWith(project, page, byHand);
    const { model } = facts;
    if (model === null) return false;
    taken();
    const abort = new AbortController();
    const target = { itemId: next.itemId, repo: null };
    current = { project, botId: page.id, ...target, abort, isTry: false };
    audits.unpress(project);
    audits.ran(project);
    const was = statuses.get(project) ?? {
      wait: 'nothing-new',
      broken,
      held: [],
    };
    setStatus(project, { ...was, wait: 'running' });
    let result: BotResult;
    try {
      result = await d.audit.run({
        project,
        place: info.place,
        bot: page,
        ...target,
        model,
        ...(instead ? { instead } : {}),
        signal: abort.signal,
      });
    } catch (e) {
      result = {
        outcome: 'failed',
        kind: 'setup',
        reason: auditFailure(e),
        runId: null,
      };
    } finally {
      current = null;
      setStatus(project, was);
    }
    await settleAudit(project, page.id, jobKey(target), model, result);
    d.changed();
    return true;
  }

  /** What the auditor leaves alone now: it failed or was stopped less than an hour ago. */
  const auditSkip = (project: string, bot: BotPage) => {
    const left = new Set([
      ...d.store.skippedItems(project, ITEM_SKIP_MS),
      ...stoppedItems(project, bot.id),
    ]);
    return (itemId: number) => left.has(jobKey({ itemId }));
  };

  /** Why a person's press would start nothing now, for them. */
  const whyNoAudit = (project: string, bot: BotPage): Promise<string | null> =>
    d
      .audit!.whyNot({ project, skip: auditSkip(project, bot) })
      .catch(auditFailure);

  /** What the auditor is to do next, null for nothing. A look that fails is its own failure, never the project's. */
  async function lookForAudit(
    project: string,
    bot: BotPage,
    place: string,
    byHand: boolean,
  ): Promise<BotFound | null | 'failed'> {
    audits.looked(project);
    const skip = auditSkip(project, bot);
    try {
      // Not `releaseOnce`: an audit has no work item, so a refused token or no network is no reason to wait.
      if (!released.has(project) && !auditsReleased.has(project)) {
        await d.releaseOwnClaims({ project, place, only: 'auditor' });
        auditsReleased.add(project);
      }
      const next = await d.audit!.look({
        project,
        byHand,
        skip,
      });
      audits.worked(project, 'look');
      return next;
    } catch (e) {
      audits.failed(project, bot.id, 'look', auditFailure(e));
      return 'failed';
    }
  }

  /**
   * Counts how an audit's run ended. A part's own failure is counted by its run, and one that a limit or a person ended
   * is nobody's; none of them says anything of the project.
   */
  async function settleAudit(
    project: string,
    botId: string,
    item: string,
    model: string,
    result: BotResult,
  ): Promise<void> {
    const why = result.reason ?? 'It could not run';
    if (result.outcome === 'posted') {
      audits.worked(project, 'run');
      if (!result.noAgent) await d.store.modelOk(project, model);
    }
    if (result.outcome !== 'failed' || isHeldNow(result, model)) return;
    if (result.kind === 'repository') {
      resting.set(restKey(project, botId), { reason: why, at: d.now() });
    } else if (result.kind === 'agent' || result.kind === 'used-up') {
      leaveAlone(project, botId, item);
      if (why === WRONG_MODEL) await d.store.modelOff(project, model, why);
      else await d.store.modelFailed(project, model, why);
    } else if (result.kind === 'setup') {
      leaveAlone(project, botId, item);
      audits.failed(project, botId, 'run', why);
    }
  }

  /** `auditTurn`; one that throws is the auditor's failure too, and costs no other project its turn. */
  const tryAudit = (project: string, byHand: boolean): Promise<boolean> =>
    auditTurn(project, byHand).catch((e: unknown) => {
      const id = audited.get(project);
      if (id !== undefined) audits.failed(project, id, 'look', auditFailure(e));
      return false;
    });

  /** Whether an item waits in the project's line for a bot that may run now. */
  async function hasWork(project: string): Promise<boolean> {
    const queue = queues.get(project) ?? [];
    if (queue.length === 0) return false;
    const { info, bots } = await pages(project);
    if (!info) return false;
    const room = await roomOf(project);
    const teamPaused = await teamPausedIn(info);
    const settings = botsOf(d.settings(), project);
    const step = stepNow(project, info, { settings, teamPaused, bots }, room);
    return (
      'run' in step && queue.some((q) => step.run.some((b) => b.id === q.botId))
    );
  }

  /** After a pass in which no bot of any project had anything to do: the first project with something to audit. */
  async function auditPass(projects: string[]): Promise<boolean> {
    const mine = projects.filter((p) => audited.has(p));
    if (mine.length === 0 || kicked) return false;
    for (const project of projects)
      // One that cannot tell cannot run its bots either.
      if (await hasWork(project).catch(() => false)) return false;
    for (const project of audits.inTurn(mine)) {
      if (closed) return false;
      if (await tryAudit(project, false)) return true;
    }
    return false;
  }

  /** What a person started goes first, in the order they pressed; true when anything ran. */
  async function pass(onlyWishes: boolean): Promise<boolean> {
    for (const [project, at] of audits.presses()) {
      if (await serve(at)) return true;
      // One that ran took its press off itself: what is there now was pressed while it went.
      if (await tryAudit(project, true)) return true;
      audits.unpress(project);
    }
    if (await serve()) return true;
    if (onlyWishes) return false;
    const all = d.settings();
    const projects = Object.keys(all.projects)
      .filter((p) => all.projects[p].enabled)
      .sort((a, b) => lastRunOf(a) - lastRunOf(b));
    for (const project of projects) {
      if (closed) return false;
      try {
        if (await turn(project, botsOf(all, project))) return true;
      } catch (e) {
        // A look that threw (a run's error is the run's, above): counted like any setup failure, and the timer goes on.
        lookFailed.add(project);
        await d.store
          .setupFailed(project, errorMessage(e))
          .catch(() => undefined);
        setStatus(project, {
          wait: 'error',
          broken: statuses.get(project)?.broken ?? [],
          held: statuses.get(project)?.held ?? [],
        });
      }
    }
    return auditPass(projects);
  }

  /**
   * A colleague's removal may arrive with a sync while the bot runs here, or their taking it over on their computer:
   * its run or try then stops.
   */
  async function stopGone(): Promise<void> {
    const now = current;
    if (!now || now.isAsk) return;
    const { project, botId } = now;
    const before = botsOf(d.settings(), project);
    const brainDir = d.project(project)?.brainDir;
    if (!brainDir) return;
    const read = await d.readPages(brainDir);
    await forgetGone(project, before, read);
    const isTaken = read.bots.some((b) => b.id === botId && isElsewhere(b));
    if (current === now && (isTaken || isGone(read, botId)))
      await dropBot(project, botId);
  }

  /** The turn is free again: what a person started need not wait for the minute. */
  const after = (ran: boolean) => {
    const again = ran || kicked;
    kicked = false;
    const isAsked = d.store.waiting().length > 0 || audits.presses().length > 0;
    if (again && !closed && !asleep && isAsked) void tick(true);
  };
  /** A person started something, or what it waited for is over. */
  const kick = (): void => {
    if (busy) kicked = true;
    else after(true);
  };
  const tick = (onlyWishes = false): Promise<void> => {
    if (closed) return chain;
    if (busy) {
      if (onlyWishes) return chain;
      void stopGone().catch(() => undefined);
      return chain;
    }
    busy = true;
    chain = pass(onlyWishes)
      .catch(() => false)
      .then((ran) => {
        busy = false;
        after(ran);
      });
    return chain;
  };
  const stopTimer = d.every(TICK_MS, () => {
    asleep = false;
    return tick();
  });

  const abortRun = () => current?.abort.abort();

  /**
   * The bot was removed from the project: its run or try stops, and nothing waits for it any more. The other bots keep
   * their line, and the item it was at is left alone for none of them.
   */
  async function dropBot(project: string, botId: string): Promise<void> {
    const queue = queues.get(project) ?? [];
    // In place: a turn that is going holds this line too.
    queue.splice(0, queue.length, ...queue.filter((q) => q.botId !== botId));
    for (const k of givenTo(project, botId)) given.delete(k);
    if (audited.get(project) === botId) audits.forget(project);
    for (const [k, s] of stopped)
      if (s.project === project && s.botId === botId) stopped.delete(k);
    botLooks.get(project)?.delete(botId);
    resting.delete(restKey(project, botId));
    if (
      current?.project !== project ||
      current.botId !== botId ||
      current.isMade
    )
      return;
    abortRun();
    await chain;
  }

  const AT_WORK = 'A bot is at work on this item already.';
  const isAtWork = (project: string, target: BotTarget): boolean =>
    current !== null &&
    !current.isTry &&
    current.project === project &&
    jobKey(current) === jobKey(target);
  const wishOn = (project: string, target: BotTarget): BotWish | undefined =>
    d.store.wishes(project).find((w) => jobKey(w) === jobKey(target));

  /**
   * The bots of the project a person can start on an item, and why each cannot now. Without an item only their names
   * are given, and nothing is asked of the tracker.
   */
  async function startable(
    project: string,
    target?: BotTarget,
  ): Promise<StartableBot[]> {
    const { info, bots } = await pages(project);
    const s = botsOf(d.settings(), project);
    if (!info || !s.enabled) return [];
    const mine = bots.filter(isStartable);
    // A page with rows opened.
    if (!target) void tidyRows(project, info.place).catch(() => undefined);
    const claim = target && wishOn(project, target)?.claim;
    const why = async (bot: BotPage): Promise<string | null> => {
      if (target && isAtWork(project, target)) return AT_WORK;
      const gate = await gateOf(project, bot, info);
      if (gate && !isBuilding(project, bot)) return gate.why;
      return target
        ? ((await d
            .itemBlocked?.({
              ...target,
              ...(claim === undefined ? {} : { claim }),
              project,
              place: info.place,
              bot,
              bots,
            })
            .catch((e: unknown) => errorMessage(e))) ?? null)
        : null;
    };
    return Promise.all(
      STARTABLE.flatMap((kind) => mine.filter((b) => b.kind === kind)).map(
        async (b) => ({
          botId: b.id,
          name: b.name,
          kind: b.kind,
          practising: b.shadow === true,
          why: target ? await why(b) : null,
        }),
      ),
    );
  }

  return {
    stop(): void {
      closed = true;
      stopTimer();
    },
    status(project: string): BotStatus {
      if (!botsOf(d.settings(), project).enabled)
        return {
          wait: 'off',
          broken: [],
          lookFailed: [],
          didNothing: [],
          notFor: [],
          held: [],
        };
      const said = (kind: LookNote['kind']) =>
        [...(botLooks.get(project) ?? [])]
          .filter(([, n]) => n.kind === kind)
          .map(([id, n]) => ({ id, reason: n.reason }));
      const audit = audits.note(project);
      const ofAudit = (isFailure: boolean) =>
        audit?.isFailure === isFailure
          ? [{ id: audit.id, reason: audit.reason }]
          : [];
      return {
        ...(statuses.get(project) ?? {
          wait: 'nothing-new',
          broken: [],
          held: [],
        }),
        lookFailed: [...said('lookFailed'), ...ofAudit(true)],
        didNothing: ofAudit(false),
        notFor: said('notFor'),
      };
    },
    /** Why this bot starts nothing on this computer, in a word and in a sentence; of the bot being made: `NEW_BOT`. */
    holdOfBot,
    secondHold,
    /**
     * Whether a build of the bot may go on now, by the conditions of every bot but the limits of the short runs, a
     * dream and another bot at work: those have nothing to do with a build. Null when it may.
     */
    async buildBlock({
      project,
      bot: botId,
      model,
      practising,
      person,
    }: Pick<
      Build,
      'project' | 'bot' | 'model' | 'practising' | 'person'
    >): Promise<BuildBlock | null> {
      const { info, bots, unread } = await pages(project);
      const s = botsOf(d.settings(), project);
      const isFor = info && (s.onFor === null || s.onFor === info.onFor);
      if (!info || !isFor) return { wait: 'off', stops: true };
      const now = d.now();
      const bot = bots.find((b) => b.id === botId);
      if (bot?.shadow === true && !practising)
        return { wait: 'practising', stops: true };
      // An OK from before it could build lets it check and ask, not this.
      if (
        s.enabled &&
        bot &&
        !s.off.includes(botId) &&
        !mayBuild(s, bot, model)
      )
        return { wait: 'needs-tick', stops: true };
      const step = nextStep({
        settings: s,
        setup: d.store.setup(project),
        teamPaused:
          info.brainDir !== null && d.teamPaused
            ? await d.teamPaused(info.brainDir)
            : false,
        hasBrain: info.brainDir !== null,
        bots: bots.filter((b) => b.id === botId),
        hold: () =>
          holdOf({
            ...holdFacts(project, { id: botId }),
            // A build keeps the model it began with.
            model,
            known: d.modelKnown(model),
            setup: d.store.modelSetup(project, model),
            priced: d.modelPriced(model),
            own: null,
            budget: person ? null : monthStops(model),
          }),
        hasRoom: true,
        // A person who started it said that it may go now.
        agentWorking: !person && d.agentWorking(),
        onBattery: !person && d.onBattery(),
        dreamRunning: false,
        botRunning: false,
        now,
      });
      if (!('wait' in step)) return null;
      // Nobody took the bot away: its page could not be read this once.
      const isUnread = unread && step.wait === 'no-bot';
      return {
        wait: step.wait,
        stops: STOPS_BUILD.includes(step.wait) && !isUnread,
      };
    },
    running(): {
      project: string;
      /** Known before the run has its record (`runId`). */
      botId: string;
      itemId: number;
      repo: string | null;
      runId: string | null;
      /** There for a run of a bot that practises, which posts nothing. */
      practice?: true;
      /** There when a person started it: the id of their `BotWish`. */
      wish?: string;
    } | null {
      if (!current || current.isAsk) return null;
      const { project, botId, itemId, repo } = current;
      const run = d.store
        .unfinished()
        .find(
          (u) =>
            u.project === project &&
            u.run.itemId === itemId &&
            (u.run.repo ?? null) === repo,
        );
      return {
        project,
        botId,
        itemId,
        repo,
        runId: run?.run.id ?? null,
        ...(current.practice ? { practice: true as const } : {}),
        ...(current.wish !== undefined ? { wish: current.wish } : {}),
      };
    },
    /**
     * The person stops the run: its claim comes off and the item is left for an hour. `pause`: they stopped the bots
     * and not this run, so a start of theirs waits.
     */
    async stopRun(by: 'person' | 'pause' = 'person'): Promise<void> {
      if (current && !current.isTry)
        leaveAlone(current.project, null, jobKey(current));
      if (current && by === 'person') current.byPerson = true;
      abortRun();
      await chain;
    },
    dropBot,
    /** The person gives a target back to the bots: it is not left alone for the rest of its hour. */
    forget(
      project: string,
      botId: string,
      target: { itemId: number; repo: string | null },
    ): void {
      for (const bot of [null, botId])
        stopped.delete(stopKey(project, bot, jobKey(target)));
      implementer.forget(project, botId, jobKey(target));
      // Whoever gives it back may have put the repository right.
      resting.delete(restKey(project, botId));
      given.add(givenKey(project, botId, target));
      usedUpRuns.delete(givenKey(project, botId, target));
      if (isAuditKey(target.itemId)) audits.lookNow(project);
    },
    /** Whether the bot is at work on the target, or has it in line. A person's try is neither. */
    waits(
      project: string,
      botId: string,
      target: { itemId: number; repo: string | null },
    ): boolean {
      const same = (t: {
        botId: string;
        itemId: number;
        repo?: string | null;
      }) => t.botId === botId && jobKey(t) === jobKey(target);
      return (
        given.has(givenKey(project, botId, target)) ||
        (queues.get(project) ?? []).some(same) ||
        (current !== null &&
          !current.isTry &&
          current.project === project &&
          same(current))
      );
    },
    /** Looks at the project now instead of when the five minutes are over. */
    lookNow(project: string): Promise<void> {
      lookAsked.add(project);
      return tick();
    },
    /** The computer goes to sleep: the run stops and its claim comes off, so another computer can take the item. */
    suspend(): void {
      asleep = true;
      abortRun();
    },
    startable,
    /**
     * A person asks for the audit now, not at its time: it goes after what runs now and what they started before, and
     * before all the bots found. A second press while one waits changes nothing.
     */
    async auditNow(
      project: string,
    ): Promise<{ ok: true } | { ok: false; reason: string }> {
      const no = (why: string) => ({ ok: false as const, reason: why });
      if (audits.isPressed(project)) return { ok: true };
      const { info, bots, unread } = await pages(project);
      const bot = bots.find((b) => b.kind === 'auditor');
      if (!info || !bot || !d.audit)
        return no(
          unread
            ? 'The brain could not be read.'
            : 'The project has no Security auditor.',
        );
      if (isElsewhere(bot)) return no(notHere(bot));
      const gate = await gateOf(project, bot, info);
      if (gate) return no(gate.why);
      const why = await whyNoAudit(project, bot);
      if (why) return no(why);
      audits.press(project);
      kick();
      return { ok: true };
    },
    /**
     * A person starts a bot on an item: it goes after what runs now, before all the bots found. A second press is
     * told that it is in line already.
     */
    async start(
      project: string,
      botId: string,
      o: BotTarget & { title: string; id: string },
    ): Promise<{ ok: true } | { ok: false; reason: string }> {
      const no = (why: string) => ({ ok: false as const, reason: why });
      const target = { itemId: o.itemId, repo: o.repo };
      const bot = (await startable(project, target)).find(
        (b) => b.botId === botId,
      );
      if (!bot) {
        const page = (await pages(project)).bots.find((b) => b.id === botId);
        return no(
          page?.kind === 'auditor'
            ? BOT_REFUSALS.noItem
            : 'The project has no such bot any more.',
        );
      }
      if (bot.why) return no(bot.why);
      if (isAtWork(project, target)) return no(AT_WORK);
      const added = await d.store.addWish(project, {
        id: o.id,
        botId,
        bot: bot.name,
        ...target,
        title: o.title,
        at: new Date(d.now()).toISOString(),
        practising: bot.practising,
        // A claim an earlier start left is still known by its mark.
        claim: wishOn(project, target)?.claim ?? randomBytes(3).toString('hex'),
      });
      if (!added) return no('A bot has this item in line already.');
      d.changed();
      kick();
      return { ok: true };
    },
    /** Takes an item out of the line, or puts away how its start ended. One that is at work now stays. */
    async startOff(project: string, target: BotTarget): Promise<void> {
      const wish = wishOn(project, target);
      if (!wish || current?.wish === wish.id) return;
      if (!wish.ended) return takeOff(project, wish);
      await d.store.dropWish(project, wish.id);
      d.changed();
    },
    /** What a person started and still waits, over all projects, in the order it goes. */
    line(): { project: string; wish: BotWish; why: string | null }[] {
      return d.store
        .waiting()
        .filter(({ wish }) => wish.id !== current?.wish)
        .map((w) => ({ ...w, why: waitsFor.get(w.wish.id) ?? null }));
    },
    kick,
    async quit(): Promise<void> {
      closed = true;
      stopTimer();
      abortRun();
      await chain;
    },
    /** Whether a run, a try or an ask has the turn now. */
    busy(): boolean {
      return busy;
    },
    /**
     * Gives `fn` the turn runs and tries take: it waits for what is going, and nothing else starts until it is done.
     * For an ask about a bot, which is the bots' agent at work without an item. `abort` is the caller's: sleep and
     * quit abort it as they abort a run.
     */
    async alone<T>(
      project: string,
      abort: AbortController,
      fn: () => Promise<T>,
    ): Promise<T> {
      while (busy) await chain;
      // Shellie is closing: the ask's turn comes, and it must start nothing.
      if (closed) abort.abort();
      busy = true;
      current = {
        project,
        botId: '',
        itemId: 0,
        repo: null,
        abort,
        isTry: true,
        isAsk: true,
      };
      const run = fn();
      chain = run
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => {
          current = null;
          busy = false;
          d.changed();
          after(false);
        });
      return run;
    },
    /**
     * Runs the bot on any item without posting; waits for a run that is going. With `draft` the bot runs with that
     * name and job instead of its page's: a draft is tried before the team gets it.
     */
    async tryItem(
      project: string,
      botId: string,
      itemId: number,
      draft?: { name: string; job: string; blocks?: BotBlocks },
      /** A bot that is not in the brain yet (it is being made here): tried as it is drafted. */
      fresh?: BotPage,
      /** The repository the item's number counts in (`BotTarget.repo`); null on Azure DevOps. */
      repo: string | null = null,
    ): Promise<BotResult> {
      // What is chosen here and kept for the bot; the one being made has no id of its own yet.
      const kept = fresh ? NEW_BOT : botId;
      const before = holdOfBot(project, { id: kept }).hold;
      if (before === 'models-unread' || before === 'model-gone')
        await d.readModels?.().catch(() => undefined);
      while (busy) await chain;
      if (closed) throw new Error('Shellie is closing');
      busy = true;
      const run = (async () => {
        const { info, bots } = await pages(project);
        const bot = fresh ?? bots.find((b) => b.id === botId);
        if (!info || !bot) throw new Error('That bot is not in the brain');
        if (bot.kind === 'auditor') throw new Error(BOT_REFUSALS.noItem);
        // A try is a run without the post; a keeper has no such run yet.
        if (bot.kind === 'keeper')
          throw new Error('This bot cannot be tried on an item yet');
        // A person may try a bot whose agent failed twice: only then the hour does not count.
        const facts = holdFacts(project, { id: kept });
        const hold = holdOf({
          ...facts,
          setup: { ...facts.setup, failures: 0 },
        });
        if (hold) throw new Error(holdReason(hold, facts.setup));
        const model = facts.model as string;
        const abort = new AbortController();
        current = {
          project,
          botId: bot.id,
          itemId,
          repo,
          abort,
          isTry: true,
          isMade: fresh !== undefined,
        };
        d.changed();
        const tried = draft ? { ...bot, ...draft } : bot;
        return (
          wiringOf(tried)?.tryRun ??
          (tried.kind === 'custom' ? d.tryCustom : d.tryItem)
        )({
          project,
          place: info.place,
          bot: tried,
          itemId,
          repo,
          model,
          signal: abort.signal,
          ...(draft ? { draft: true } : {}),
        });
      })();
      chain = run
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => {
          current = null;
          busy = false;
          d.changed();
          after(false);
        });
      return run;
    },
  };
}
export type BotScheduler = ReturnType<typeof startBotScheduler>;
