import type { Looked } from './botLook';
import { ASKED_KEPT, openAsked } from './botAsked';
import type { DayLimit, Used as DayUse } from './dayLimit';
import {
  answeredFindings,
  BUILD_LIMITS,
  failedChecks,
  holdsLane,
  isOpenBuild,
  isUnderstanding,
  mustFix,
  openTidy,
  personHas,
  roundsOf,
  steersOf,
  tidyWords,
  type Build,
  type BuildIdea,
  type BuildRound,
  type PeakPart,
  type BuildState,
  type CheckOutcome,
  type Evidence,
  type Finding,
  type TestOutcome,
} from './botBuild';
import { IMPLEMENTER_MARKS, IMPLEMENTER_TAGS } from './botTags';
import { botModelName } from './bots';
import type { BotWait } from './botView';
import type { PullRequestRef } from './types';

/**
 * What the pages show of a build of the Implementer, made from its record (`Build`) and from what its lane does now.
 * It holds no absolute path, no session and no environment, and of what commands printed only what the record keeps.
 */

/** What a person can do with a build. The window's calls are refused by the same words (`buildRefusal`). */
export type BuildAct =
  | 'openPulls'
  | 'takeOver'
  | 'stop'
  | 'tryAgain'
  | 'letGo'
  | 'goOn'
  /** The task's tab again, while a person has the build and after they kept it; the call is `build:takeOver`. */
  | 'openTab'
  /** The bot goes on with a build that a person took over for a while. */
  | 'handBack'
  /** The task is the person's for good. */
  | 'keep';

/** Why the build that holds the lane does not go on (the lane's `LaneWait`). */
export type BuildWait =
  | BotWait
  /** The bot was put back to practising, and the build is a real one. */
  | 'practising'
  | 'build-limit'
  | 'tracker'
  | 'later'
  | 'no-connection';

/** What the lane knows of a build that its record does not. */
export type BuildFacts = {
  /** A step of it runs now. */
  going: boolean;
  /** Why it does not go on; null for a build that does not hold the lane. */
  wait: BuildWait | null;
  /** A build holds the lane, this one or another. */
  laneTaken: boolean;
  /** Its task, when it is on this computer. */
  task: {
    id: string;
    /** It was finished, so no tab opens in it. */
    done?: boolean;
    workspaces: {
      id: string;
      repoId: string;
      name: string;
      branch: string;
      /** Its pull request, as last heard. */
      pull?: Pick<PullRequestRef, 'url' | 'status'> | null;
    }[];
  } | null;
  /** Folders of this computer, and what a page calls them. */
  folders: Folder[];
  /** The comment of a build that is stuck, as it is on the item. */
  comment: string | null;
  /** Why the item does not show yet how the build ended. */
  owed: string | null;
  /** It waits for the bot to be switched on again, or is paused for long (`LaneState.standsStill`). */
  standsStill?: boolean;
  /** Its setup failed and nothing is built in its repository until a person does something (`setupFails.ts`). */
  holdsRepository?: boolean;
  /**
   * The conversation of its last session is not there any more, so a tab begins one of its own. It looks on the disk,
   * so it is asked only for a tab note that is shown.
   */
  sessionGone?: () => boolean;
  /** The agent in the tab of its conversation works now. */
  working?: boolean;
  /** A person has it, and nothing was done in its task for long (`LaneState.forgotten`). */
  forgotten?: boolean;
};
export type Folder = { path: string; as: string };

/**
 * `waiting`: it goes on by itself. `yours`: it waits for a person. `stopped`: the build ended here without it.
 */
export type BuildStepState =
  | 'todo'
  | 'busy'
  | 'waiting'
  | 'yours'
  | 'done'
  | 'failed'
  | 'stopped';

/** Why a build does not go on now. */
export type BuildWaits = {
  why: 'person' | 'limit' | 'paused' | 'connection' | 'computer' | 'restart';
  says: string;
  /** Nothing happens until the person does something. */
  yours: boolean;
  /** That nothing else is built meanwhile, and what ends that: when it is the person's, or stands still. */
  holds?: string;
  /** It goes on by itself, but not before a person switches the bot on, or ends a pause that is long already. */
  standsStill?: true;
};

export type BuildTestView = {
  repo: string;
  command: string | null;
  result: TestOutcome['result'];
  passed: number | null;
  failed: number | null;
  /** The failing tests by name, at most `TESTS_SHOWN`; null when they are not known. */
  failing: string[] | null;
  /** The end of what the command printed, without secrets; null in a round that is not the last. */
  output: string | null;
};

export type BuildCheckView = {
  repo: string;
  what: CheckOutcome['what'];
  /**
   * `red-before`: the tests are red, as they were before the change. `no-command`, `not-run` and `timed-out` are of
   * tests only. `skipped`: there was nothing to check, as in a repository the build did not change.
   */
  came:
    | 'ok'
    | 'failed'
    | 'red-before'
    | 'no-command'
    | 'not-run'
    | 'timed-out'
    | 'skipped';
  /** Another round is needed for it. */
  mustFix: boolean;
  /** With tests that were red before: whether they were red in the same way is known. */
  compared: boolean;
  says: string;
  /** For `clean`: the files that are not committed, at most `FILES_SHOWN`, and how many more there are. */
  files: string[];
  moreFiles: number;
  test: BuildTestView | null;
};

export type BuildFindingView = Finding & {
  /** Why the builder did not follow it; null when it said nothing of it. */
  answer: string | null;
};

export type BuildRoundView = {
  /** Counted from 1, and after a Try again from 1 anew. */
  number: number;
  /** From before the last Try again. */
  earlier: boolean;
  startedAt: string;
  endedAt: string | null;
  tokens: number;
  eur: number | null;
  build: {
    state: BuildStepState;
    workedMs: number;
    /** The builder's own words of what it changed, or of why it is stuck. */
    says: string | null;
    /** Why the round ended without a report. */
    failed: string | null;
  };
  check: {
    state: BuildStepState;
    /** How long it took; null while that is not known. */
    workedMs: number | null;
    found: BuildCheckView[];
  };
  /** The agent tidied up its change in this round; null when it did not. `says`: what it came to, once it is over. */
  tidy: { workedMs: number; says: string | null } | null;
  review: {
    state: BuildStepState;
    workedMs: number;
    /** It came to a report; false also for one that was begun and not done. */
    finished: boolean;
    findings: BuildFindingView[];
    /** The findings that were left out, as outside the change. */
    dropped: { mustFix: number; notes: number };
  };
};

export type BuildCriterionView = {
  text: string;
  from: string;
  /** What the builder says it did for it and what proves it; null until it reported. */
  built: { did: string; proof: string } | null;
  /**
   * What the reviewer, who did not write it, says of it; null until it was reviewed. `noLines`: it named no line that
   * shows it, so nothing but these words does.
   */
  reviewed: {
    met: boolean;
    says: string | null;
    shows: { repo: string; file: string; line: number | null }[];
    noLines: boolean;
  } | null;
};

type Used = { tokens: number; eur: number | null };

export type BuildUnderstandingView = {
  /** It came to nothing in its time or its reports, and the build went on without; null while it goes on. */
  came: NonNullable<Build['understanding']>['came'];
  cause: string | null;
  saw: Evidence[];
  /** `idea`: the way of working the part came from; null for the builder's own way. */
  plan: { do: string; idea: BuildIdea | null }[];
  /** How long it took, over all rounds, without the call that is going. */
  workedMs: number;
};

export type BuildView = {
  id: string;
  bot: string;
  /** The run that found the item clear: its page is the build's page too. */
  runId: string;
  item: {
    /** The repository the item's number counts in; null on Azure DevOps. */
    repo: string | null;
    itemId: number;
    type: string;
    title: string;
    url: string | null;
  };
  /** The model it builds and reviews with (`botModelLabel`). */
  model: string;
  /** Nothing leaves this computer until a person opens the pull requests, and the item does not change. */
  practising: boolean;
  state: BuildState;
  /** Why a build that holds the lane does not go on; null while it does. */
  waits: BuildWaits | null;
  /** The last round of what people asked on its pull requests; null while nobody did. */
  asked: {
    state: 'working' | 'answered' | 'person' | 'seen';
    round: number;
    comments: number;
    /** Why a person is needed. */
    reason: string | null;
  } | null;
  /** A person took it over for a while, and has it still; null when nobody has. */
  has: {
    since: string;
    /** The agent in the tab of the bot's conversation works now: handing it back stops that. */
    working: boolean;
    /** Nothing else is built on this computer meanwhile. */
    holdsLane: boolean;
    /** Nothing was done in the task for an hour. */
    forgotten: boolean;
  } | null;
  /** The times a person steered it and handed it back, oldest first. */
  steers: {
    /** When they took it over, and for how long they had it. */
    at: string;
    ms: number;
    /** What they decided, as the bot wrote it down; null when that is nothing, or not known (yet). */
    direction: string | null;
    /** What they wrote as they handed it back. */
    note: string | null;
  }[];
  /** Why it failed or was let go, or for one that is ready why the pull requests were not opened. */
  reason: string | null;
  steps: Record<
    'clear' | 'task' | 'build' | 'review' | 'pullRequest',
    BuildStepState
  > & {
    /** Left out of a build from before there was such a step. */
    understand?: BuildStepState;
  };
  /** What it found before it built; null before that, and when it did not look. */
  understanding: BuildUnderstandingView | null;
  /** What it saw in the log of the running app; null when it did not look. */
  looked: Looked | null;
  /** The round it is in, of at most so many; 0 before the first. */
  round: { now: number; of: number };
  rounds: BuildRoundView[];
  /** What the tidying up had done and git keeps, for a person to get back; empty when nothing was put aside. */
  aside: Omit<
    NonNullable<Build['tidy']>['aside'][number],
    'repoId' | 'commit'
  >[];
  /** How far the tidying up is that goes on, or waits; null while there is none. It is a part of building. */
  tidying: 'working' | 'check' | 'back' | null;
  /** The task's home first. */
  repositories: {
    name: string;
    /** For `tasks:gitSummary`, which tells the files that changed; null when the task has no worktree of it. */
    workspaceId: string | null;
    branch: string | null;
    /** The branch has a commit of its own, so there is a pull request to open; null until that was checked. */
    changed: boolean | null;
  }[];
  approach: string | null;
  criteria: BuildCriterionView[];
  /** The tests before anything was changed. */
  before: BuildTestView[];
  /** The project's setup is done, and with it the task. */
  setUp: boolean;
  /** How long the setup (so far, while it is not done) and those tests took; null when that is not known. */
  took: { setupMs: number | null; beforeMs: number | null };
  /** What changed and why, in the builder's words; may have more than one line. */
  summary: string | null;
  /** What the builder ran and saw that shows the change works; null in a report from before that was asked. */
  evidence: Evidence[] | null;
  /** How it came from the item to the change; empty when it did not say. */
  route: { did: string; idea: BuildIdea | null; instead: string | null }[];
  /** The steps of a pinned way it did not walk, and why. */
  leftOut: { idea: BuildIdea; step: number; why: string }[];
  /** What the builder could not check. */
  unchecked: string[];
  /** What nobody fixed: the notes of the last review, and before them what the builder answered instead of fixing. */
  leftOpen: BuildFindingView[];
  /** There when it is stuck. `comment`: as colleagues see it on the item, null for a build that practises. */
  stuck: {
    reason: string;
    question: string | null;
    tried: string | null;
    comment: string | null;
  } | null;
  /** What people answered on the item before the last Try again. */
  answers: string[];
  pulls: (Pick<PullRequestRef, 'id' | 'url' | 'repo' | 'status'> & {
    /** `linked`: it was there already. */
    how: 'opened' | 'linked';
  })[];
  /** The tags the build has on the item; empty for one that practises or let go. */
  tags: string[];
  /** The other tags of the item, as the bot last read them; empty for a build from before they were kept. */
  itemTags: string[];
  /** Why the item does not show yet how the build ended; it is tried again. */
  owed: string | null;
  /** Building and reviewing; the check before it is not in it. */
  used: Used & {
    builder: Used;
    reviewer: Used;
    /** How long the agents worked, without the call that is going, which began at `since`. */
    workedMs: number;
    since: string | null;
    /** The largest context an agent had in each part, over all rounds; a part is absent when it is not known. */
    peaks: NonNullable<BuildRound['peaks']>;
  };
  /** Its task, when that is still on this computer. */
  taskId: string | null;
  /**
   * What becomes of the task of a build that was let go: it goes by itself a little later, it was finished, or it
   * stays, as there is work in it or that cannot be told. Null when it is gone, and for any other build.
   */
  taskAfter: 'later' | 'finished' | 'stays' | null;
  /** It failed, and nothing is built in this repository until a person does something; null when that is not so. */
  holdsRepository: string | null;
  startedAt: string;
  endedAt: string | null;
  canOpenPulls: boolean;
  canTakeOver: boolean;
  canStop: boolean;
  canTryAgain: boolean;
  canLetGo: boolean;
  canGoOn: boolean;
  canHandBack: boolean;
  /** For good: while a person has it, and while the bot still makes its task. */
  canKeep: boolean;
  /** "Open the task's tab": a person has it or kept it, and its task is there. The call is `build:takeOver`. */
  canOpenTab: boolean;
  /** How the tab of Take over, `canKeep` or `canOpenTab` goes on; null when none is possible. */
  tabNote: string | null;
  /** Why Try again is not possible now though the build has ended: another build is going, or its task is gone. */
  tryAgainLater: string | null;
};

/** What the Implementer's lane on this computer does, for one project; null while nothing is built. */
export type BuildingView = {
  /** By bot: the tokens its builds may use a day in this project on this computer, and used today. */
  limits: Record<string, { limit: DayLimit; used: DayUse }>;
  /** The build that holds the lane: there is one at a time over all projects. */
  current: {
    id: string;
    /** The project's name, and whether it is the one of this view. */
    project: string;
    here: boolean;
    itemId: number;
    itemTitle: string;
    /** A step of it runs now. */
    going: boolean;
    waits: BuildWaits | null;
  } | null;
  /** The project's repositories in which no build starts for a while, after a task could not be set up there. */
  resting: {
    repository: string;
    says: string;
    /** Null: until a person does something about the build that failed, whose run this is. */
    until: string | null;
    runId: string | null;
  }[];
  /** The project has a build only a newer Shellie can read; until that ends it starts no other. */
  newer: string | null;
  /** Why the OpenCode of this computer cannot build; null when it can. */
  opencode: string | null;
  /** Why nothing is built here though the bot could: the builds on this computer could not be read. */
  unread?: string;
};

/** What a bot does in a task, for the task's row and page. */
export type TaskBotWork = {
  /** `waiting`: it goes on by itself, or it is done and waits for the person (`yours`). */
  state: 'busy' | 'waiting' | 'stuck';
  yours: boolean;
  /** "Bot is building"; the windows get it with the bot's own name (`bot`) in it. */
  says: string;
  bot?: string;
  /** The connection of its project, and the build: a page of it needs both. */
  project: string;
  buildId: string;
};
/** By task id. */
export type BotWork = Record<string, TaskBotWork>;

/** How a person's action ended, with the reason in plain words when it did not go. */
export type BuildActed =
  | {
      ok: true;
      /** What could not be done with it. */
      note?: string;
    }
  | { ok: false; reason: string };
export type BuildTakenOver =
  | {
      ok: true;
      taskId: string;
      /** The tab to show; null when it could not be opened, and `tabError` says why. */
      terminalId: string | null;
      /** The tab goes on in a conversation that is there: the bot's, or the one begun before. False: a new one began. */
      goesOn: boolean;
      tabError: string | null;
      /** What could not be done with it. */
      note?: string;
    }
  | { ok: false; reason: string };

export const TESTS_SHOWN = 20;
export const FILES_SHOWN = 20;
/** How long lines come after a window asked for them. */
export const FOLLOW_MS = 60_000;

export const YOU_STOPPED = 'You stopped it.';
/** Why a build waits that a person took over for a while. */
export const YOU_HAVE_IT = 'You have it.';

/**
 * Why a person cannot finish the task of a build that goes on; one that waits is not called working. `isMaking`: the bot
 * still makes the task, which can be kept then and not be taken over.
 */
export const finishWaitsWords = (
  bot: string,
  isWorking: boolean,
  isMaking = false,
): string => {
  const first = isMaking ? 'Keep the task' : 'Take the task over';
  return isWorking
    ? `The ${bot} is working here. ${first} first, or wait until it is done.`
    : `The ${bot} is not done here. ${first}, or let go of the item, first.`;
};

/** What a call about builds refuses with, beside `buildRefusal`; the screens show these words as they are. */
export const BUILD_REFUSALS = {
  off: 'The Implementer does not build on this computer.',
  gone: 'This build is no longer there.',
  limit: 'Use between 1 and 200 million tokens, or between €1 and €500.',
  bot: 'Only the Implementer builds.',
  has: 'You have this build. Hand it back or keep it first.',
  notYours: 'You do not have this build.',
  making: 'The bot is still making this task. You can keep it.',
  notTaken: 'Take this build over first. Then you can keep it.',
  note: `Keep the note under ${BUILD_LIMITS.note} characters.`,
  noRecord: 'The bot has no record for this kind of work that allows it.',
} as const;

const TASK_GONE =
  'Its task is gone. Let it go, and the bot can take the item again.';
/** A finished task is no place to work in any more. */
const openTask = (f: Pick<BuildFacts, 'task'>) =>
  f.task && !f.task.done ? f.task : null;
/** Past making its task a build only goes on in that one: gone or finished, there is nothing to go on in. */
const lostTask = (
  b: Pick<Build, 'step'>,
  f: Pick<BuildFacts, 'task'>,
): boolean => b.step !== 'task' && !openTask(f);

/** The person kept its task for good, also when it is over for the bot because its pull requests are open. */
export const isKept = (b: Pick<Build, 'state' | 'asked'>): boolean =>
  b.state === 'taken-over' ||
  (b.state === 'opened' && b.asked?.at(-1)?.reason === ASKED_KEPT);

/** Why the action is not possible with the build as it is now, in plain words; null when it is. */
export function buildRefusal(
  act: BuildAct,
  b: Pick<Build, 'state' | 'waitsFor' | 'step' | 'steers' | 'asked'>,
  f: Pick<BuildFacts, 'laneTaken' | 'task'>,
): string | null {
  const has = personHas(b) !== null;
  if (act === 'openTab') {
    if (!isKept(b) && !has) return 'This build was not taken over.';
    if (!f.task) return 'Its task is gone.';
    return f.task.done ? 'Its task was finished.' : null;
  }
  switch (b.state) {
    case 'opened':
      return 'Its pull requests are open already.';
    case 'taken-over':
      return 'This build was taken over already.';
    case 'let-go':
      return 'The bot has let go of this item already.';
  }
  if (has && ['openPulls', 'stop', 'tryAgain', 'goOn'].includes(act))
    return BUILD_REFUSALS.has;
  const holds = holdsLane(b);
  const isYours = b.state === 'waiting' && b.waitsFor === 'person';
  switch (act) {
    case 'openPulls':
      if (b.state !== 'ready')
        return holds
          ? 'This build is not done yet.'
          : 'This build did not come to a pull request.';
      return openTask(f) ? null : 'Its task is gone.';
    case 'takeOver':
    case 'keep':
      if (!openTask(f) || b.state === 'failed')
        return 'There is no task to take over.';
      // Before the first round there is no conversation to steer.
      if (act === 'takeOver')
        return b.step === 'task' ? BUILD_REFUSALS.making : null;
      return has || b.step === 'task' ? null : BUILD_REFUSALS.notTaken;
    case 'handBack':
      if (!has) return BUILD_REFUSALS.notYours;
      return lostTask(b, f) ? TASK_GONE : null;
    case 'stop':
      if (!holds) return 'The bot is not working on this build.';
      return isYours ? 'This build waits for you already.' : null;
    case 'tryAgain':
      if (holds) return 'This build is going already.';
      if (lostTask(b, f)) return TASK_GONE;
      return f.laneTaken
        ? 'Another build is going on this computer. Try again when it is done.'
        : null;
    case 'letGo':
      return null;
    case 'goOn':
      if (!isYours) return 'This build does not wait for you.';
      return lostTask(b, f) ? TASK_GONE : null;
  }
}

/** The waits that only a person ends, beside those the build itself names. */
const YOURS: BuildWait[] = ['practising', 'no-connection'];

const WAITS: Record<BuildWait, Omit<BuildWaits, 'yours'>> = {
  practising: {
    why: 'person',
    says: 'The bot is back to practising, and this build is a real one. It goes on when the bot is live again.',
  },
  'no-connection': {
    why: 'person',
    says: 'The project’s connection is not in Shellie any more.',
  },
  'build-limit': {
    why: 'limit',
    says: 'Its tokens for today are used up. It goes on tomorrow, or when you raise its limit.',
  },
  tracker: {
    why: 'connection',
    says: 'Shellie cannot read the work item now. It goes on when the connection is back.',
  },
  later: {
    why: 'computer',
    says: 'Shellie tries it again by itself in a while.',
  },
  off: {
    why: 'paused',
    says: 'The bots are off for this project on this computer. It goes on when they are on again.',
  },
  'switched-off': {
    why: 'paused',
    says: 'Shellie switched the bots off here. It goes on when they are on again.',
  },
  'team-paused': {
    why: 'paused',
    says: 'The bots are paused for the whole team. It goes on when they are resumed.',
  },
  paused: {
    why: 'paused',
    says: 'The bots are paused here. It goes on when you resume them.',
  },
  'no-brain': {
    why: 'paused',
    says: 'The project’s brain cannot be read here now. It goes on when it can.',
  },
  'no-bot': {
    why: 'paused',
    says: 'The Implementer is not in the project any more, or is off here.',
  },
  'needs-tick': {
    why: 'paused',
    says: 'The Implementer needs your OK again before it goes on.',
  },
  'model-missing': {
    why: 'paused',
    says: 'The Implementer has no model to go on with. Choose one on its page.',
  },
  held: {
    why: 'paused',
    says: 'The Implementer cannot start now; its page says why.',
  },
  'computer-limit': {
    why: 'limit',
    says: 'The bots’ tokens for today are used up on this computer.',
  },
  limit: { why: 'limit', says: 'The bots’ tokens for today are used up.' },
  'backing-off': {
    why: 'computer',
    says: 'The bots rest for a while after something failed.',
  },
  'agents-busy': {
    why: 'computer',
    says: 'An agent of yours is working. It goes on when that is done.',
  },
  battery: {
    why: 'computer',
    says: 'This computer runs on its battery. It goes on when it is plugged in.',
  },
  'dream-running': {
    why: 'computer',
    says: 'A dream is running. It goes on after it.',
  },
  running: { why: 'computer', says: 'Another bot is running.' },
  'nothing-new': { why: 'computer', says: 'It goes on by itself in a moment.' },
  error: {
    why: 'computer',
    says: 'Something went wrong on this computer. Shellie tries again by itself.',
  },
};

const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

/** Takes the folders of this computer out of a text: each becomes what a page calls it. */
export function hiding(folders: Folder[]): (text: string) => string {
  const rules = folders
    .filter((f) => f.path.length > 1)
    .toSorted((a, b) => b.path.length - a.path.length)
    .map((f) => ({
      // Either slash, also doubled as JSON writes it.
      at: new RegExp(
        `${f.path
          .split(/[\\/]+/)
          .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[\\\\/]+')}(?![\\w-])`,
        'gi',
      ),
      as: f.as,
    }));
  return (text) => rules.reduce((t, r) => t.replace(r.at, () => r.as), text);
}

/** The button that gives the person the task, in a list after "go on": none without a task. */
const takeWords = (
  b: Pick<Build, 'step'>,
  f: Pick<BuildFacts, 'task'>,
): string => {
  if (!openTask(f)) return '';
  return b.step === 'task' ? ', keep the task' : ', take over';
};

const holdsWords = (
  b: Pick<Build, 'step'>,
  f: Pick<BuildFacts, 'task' | 'wait'>,
): string => {
  if (lostTask(b, f))
    return 'Its task is gone. Nothing else is built on this computer until you let it go.';
  // While its task is made it can only be kept, and so it is when no page can show it.
  const take =
    b.step === 'task' || f.wait === 'no-connection'
      ? 'keep the task or '
      : 'take it over or ';
  return `Nothing else is built on this computer until it goes on, or you ${openTask(f) ? take : ''}let it go.`;
};

/** Why the build does not go on now; null when it does, or has ended. */
export function buildWaits(
  b: Pick<Build, 'state' | 'waitsFor' | 'reason' | 'step' | 'steers'>,
  f: Pick<BuildFacts, 'going' | 'wait' | 'folders' | 'task' | 'standsStill'>,
): BuildWaits | null {
  if (!holdsLane(b) || f.going) return null;
  if (personHas(b) && !lostTask(b, f))
    return {
      why: 'person',
      says: YOU_HAVE_IT,
      yours: true,
      holds:
        'Nothing else is built on this computer until you hand it back or keep it.',
    };
  const reason = b.reason === null ? null : hiding(f.folders)(b.reason);
  if (b.state === 'waiting' && b.waitsFor === 'person')
    return {
      why: 'person',
      says: sentence(reason ?? 'It needs you before it can go on'),
      yours: true,
      holds: lostTask(b, f)
        ? 'Its task is gone. Nothing else is built on this computer until you let it go.'
        : `Nothing else is built on this computer until you go on${takeWords(b, f)} or let it go.`,
    };
  if (f.wait !== null && YOURS.includes(f.wait))
    return {
      ...WAITS[f.wait],
      yours: true,
      holds: holdsWords(b, f),
    };
  const by = (w: Omit<BuildWaits, 'yours'>) => ({
    ...w,
    yours: false,
    ...(w.why === 'paused' ? { holds: holdsWords(b, f) } : {}),
    ...(f.standsStill ? { standsStill: true as const } : {}),
  });
  // What keeps the lane now says more than what ended the last step.
  if (f.wait === null)
    return by({ why: 'restart', says: 'It goes on by itself in a moment.' });
  if (f.wait !== 'later') return by(WAITS[f.wait]);
  // It is tried again after a while: why, is what ended the last step.
  switch (b.waitsFor) {
    case 'limit':
      return by({
        why: 'limit',
        says: 'A usage limit was reached. Shellie tries again by itself in a while.',
      });
    default:
      return by({
        why: 'computer',
        says: reason
          ? `${sentence(reason)} Shellie tries again by itself.`
          : WAITS.later.says,
      });
  }
}

/** How the bot stands in the project of a build, for the page of another project: "The bot is …". */
const STANDS: Partial<Record<BuildWait, string>> = {
  off: 'is off',
  'switched-off': 'was switched off',
  'team-paused': 'is paused for the whole team',
  paused: 'is paused',
  'no-brain': 'cannot read the brain',
  'no-bot': 'is gone or off',
  'needs-tick': 'needs your OK again',
  'model-missing': 'has no model to go on with',
  held: 'cannot start',
  practising: 'is back to practising',
};

/** The same on the page of another project, which shows nothing else of the build: which one, where and why. */
export function elsewhere(
  waits: BuildWaits | null,
  b: Pick<Build, 'item' | 'step' | 'steers'>,
  project: string,
  wait: BuildWait | null,
  f: Pick<BuildFacts, 'task'>,
): BuildWaits | null {
  if (!waits) return null;
  const item = `#${b.item.itemId} ${b.item.title}`;
  const half = b.step === 'task' ? 'begun' : 'half built';
  const says = (): string => {
    if (personHas(b))
      return lostTask(b, f)
        ? `You had ${item} in ${project}, but its task is gone. Let it go there.`
        : `You have ${item} in ${project}. Hand it back or keep it there.`;
    if (wait === 'no-connection')
      return `The bot has ${item} ${half}, and its project is not in Shellie any more. Keep it or let it go in its task.`;
    const stands = wait && STANDS[wait];
    if (stands)
      return `The bot ${stands} in ${project}, with ${item} ${half}. Go on${takeWords(b, f)} or let it go there.`;
    if (waits.yours)
      return `The bot waits for you on ${item} in ${project}. ${waits.says}`;
    return `This computer builds one item at a time, and ${item} in ${project} has its turn. It waits: ${waits.says}`;
  };
  return { ...waits, says: says() };
}

/** The builder's last session, which a tab can go on in. */
export const lastSession = (b: Pick<Build, 'rounds'>): string | null =>
  b.rounds.findLast((r) => r.session)?.session ?? null;

/** `tabNote` of a build without a conversation to go on in: the bot does not hear what is said in the tab. */
export const NEW_CONVERSATION = 'The tab starts a new conversation.';
const tabNote = (b: Build, f: Pick<BuildFacts, 'sessionGone'>): string =>
  lastSession(b) === null ||
  personHas(b)?.tabs?.at(-1)?.own === true ||
  f.sessionGone?.() === true
    ? NEW_CONVERSATION
    : `The tab goes on in the bot’s conversation, with the bot’s model (${botModelName(b.model)})${b.agent === 'opencode' ? ' and your own OpenCode settings' : ''}.`;

/** Where the step the build is at stands. */
function stateNow(b: Build, waits: BuildWaits | null): BuildStepState {
  switch (b.state) {
    case 'running':
    case 'waiting':
      return waits ? (waits.yours ? 'yours' : 'waiting') : 'busy';
    case 'ready':
      return 'yours';
    case 'opened':
      return 'done';
    case 'stuck':
    case 'failed':
      return 'failed';
    default:
      return 'stopped';
  }
}

const cameOf = (c: CheckOutcome): BuildCheckView['came'] => {
  const result = c.test?.result;
  if (result === 'no-command' || result === 'not-run' || result === 'timed-out')
    return result;
  if (c.state === 'as-before' || (c.redBefore && c.state !== 'ok'))
    return 'red-before';
  return c.state;
};

const lessOf = (all: number | null, part: number | null): number | null =>
  all === null || part === null ? null : Math.max(0, all - part);
const sum = (xs: number[]): number => xs.reduce((n, x) => n + x, 0);
const sumEur = (xs: (number | null)[]): number | null =>
  xs.some((x) => x === null) ? null : sum(xs as number[]);

const PEAK_PARTS: PeakPart[] = ['understand', 'build', 'tidy', 'review'];

/** The largest context of each part over the rounds. */
function peaksOf(rounds: BuildRound[]): NonNullable<BuildRound['peaks']> {
  const peaks: NonNullable<BuildRound['peaks']> = {};
  for (const part of PEAK_PARTS) {
    const most = Math.max(0, ...rounds.map((r) => r.peaks?.[part] ?? 0));
    if (most > 0) peaks[part] = most;
  }
  return peaks;
}

/** The tags the build has on its item, as far as Shellie set them. */
function tagsOf(b: Build): string[] {
  if (b.practising || b.state === 'let-go' || b.state === 'failed') return [];
  // The item was done when its pull request opened, and stays so while that is changed.
  if (openAsked(b)) return [IMPLEMENTER_TAGS.done];
  if (b.state === 'stuck') return [IMPLEMENTER_TAGS.failed];
  return b.state === 'opened' || b.state === 'taken-over'
    ? [IMPLEMENTER_TAGS.done]
    : [IMPLEMENTER_MARKS.working];
}

/** Tags and marks the Implementer sets itself. */
const BOTS_OWN = /^implementer-/i;

/**
 * Before its first round works: also while an agent reads the log first, whose session no round has. A build from before
 * there was such a step has none of it.
 */
const isBeforeFirst = ({ rounds: [first, ...later], looked }: Build): boolean =>
  later.length === 0 &&
  (!first ||
    (first.session === null &&
      first.workedMs === 0 &&
      (looked !== undefined || first.callAt !== null)));

export function buildView(b: Build, f: BuildFacts): BuildView {
  const hide = hiding(f.folders);
  const hidden = (s: string | null) => (s === null ? null : hide(s));
  const waits = buildWaits(b, f);
  const asked = b.asked?.at(-1);
  const now = stateNow(b, waits);
  const last = b.rounds.at(-1);
  const tidying = openTidy(b)?.at;
  const answered = answeredFindings(b.rounds);
  const answers = new Map(answered.map((a) => [a.finding.id, a.reason]));

  const testView = (t: TestOutcome, withOutput: boolean): BuildTestView => ({
    repo: t.repo,
    command: hidden(t.command),
    result: t.result,
    passed: t.passed,
    failed: t.failed,
    failing: t.failing?.slice(0, TESTS_SHOWN).map(hide) ?? null,
    output: withOutput ? hide(t.output) : null,
  });
  const checkView = (c: CheckOutcome, isLast: boolean): BuildCheckView => ({
    repo: c.repo,
    what: c.what,
    came: cameOf(c),
    mustFix: c.state === 'failed',
    compared: c.compared,
    says: hide(c.says),
    files: c.files.slice(0, FILES_SHOWN).map(hide),
    moreFiles: c.moreFiles + Math.max(0, c.files.length - FILES_SHOWN),
    test: c.test && testView(c.test, isLast),
  });
  const findingView = (x: Finding): BuildFindingView => ({
    ...x,
    says: hide(x.says),
    answer: hidden(answers.get(x.id) ?? null),
  });
  const roundView = (r: BuildRound, i: number): BuildRoundView => {
    const isLast = r === last;
    const isOpen = isLast && r.endedAt === null;
    const earlier = i < b.roundsBefore;
    // It did not begin to build: what stopped it is said at the step before.
    const looks = isLast && isUnderstanding(b);
    const build: BuildStepState = looks
      ? 'todo'
      : r.report
        ? r.report.result === 'done'
          ? 'done'
          : 'failed'
        : r.usedUp
          ? 'failed'
          : isOpen
            ? now
            : 'stopped';
    const check: BuildStepState =
      r.checks.length > 0 && !r.recheck
        ? failedChecks(r).length > 0
          ? 'failed'
          : 'done'
        : isOpen && build === 'done' && b.step === 'build'
          ? now
          : 'todo';
    const review: BuildStepState = r.review
      ? mustFix(r.review).length > 0
        ? 'failed'
        : 'done'
      : isLast && b.step === 'review' && !tidying
        ? now
        : 'todo';
    return {
      number: earlier ? i + 1 : i - b.roundsBefore + 1,
      earlier,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      tokens: r.tokens,
      eur: r.eur,
      build: {
        state: build,
        workedMs: r.workedMs,
        says: r.report
          ? hide(
              r.report.result === 'done' ? r.report.summary : r.report.reason,
            )
          : null,
        failed:
          r.usedUp === 'time'
            ? 'The builder was not done in the time it has.'
            : r.usedUp === 'refused'
              ? `The builder’s report was not taken: ${hide(r.refused ?? 'it could not be read.')}`
              : null,
      },
      check: {
        state: check,
        workedMs: r.checkMs ?? null,
        found: r.checks.map((c) => checkView(c, isLast)),
      },
      tidy:
        b.tidy?.round === i + 1
          ? {
              workedMs: b.tidy.workedMs,
              says: b.tidy.at === 'over' ? tidyWords(b.tidy) : null,
            }
          : null,
      review: {
        state: review,
        workedMs: r.reviewMs,
        finished: r.review !== null,
        findings: r.review?.findings.map(findingView) ?? [],
        dropped: r.review?.dropped ?? { mustFix: 0, notes: 0 },
      },
    };
  };

  const report = last?.report?.result === 'done' ? last.report : null;
  const said = last?.report?.result === 'stuck' ? last.report : null;
  const review = last?.review ?? null;
  // After a review that found something the record is back at building; one that ended there ended on that review.
  const isOnReview =
    !holdsLane(b) &&
    b.step === 'build' &&
    b.rounds.length > b.roundsBefore &&
    review !== null &&
    mustFix(review).length > 0;
  const at = isOnReview
    ? 2
    : tidying
      ? 1
      : ['task', 'build', 'review', 'pull-request'].indexOf(b.step);
  const step = (n: number): BuildStepState =>
    n < at ? 'done' : n > at ? 'todo' : isOnReview ? 'failed' : now;
  const looked = b.understanding;
  const looks =
    isUnderstanding(b) || (!looked && b.step === 'build' && isBeforeFirst(b));
  const understand: BuildStepState | undefined = looks
    ? now
    : looked
      ? looked.came === 'understood'
        ? 'done'
        : 'stopped'
      : b.step === 'task' && holdsLane(b)
        ? 'todo'
        : undefined;
  const idea = (page: string | null) =>
    b.ideas?.find((i) => i.page === page) ?? null;
  const evidence = (xs: Evidence[]) =>
    xs.map((e) => ({ ran: hide(e.ran), saw: hide(e.saw) }));
  const committed = last?.checks.filter((c) => c.what === 'committed') ?? [];
  const nameOf = (w: { repoId: string; name: string }) =>
    b.baseline.find((t) => t.repoId === w.repoId)?.repo ?? w.name;
  const can = (act: BuildAct) => buildRefusal(act, b, f) === null;
  const has = personHas(b);
  const isDone = !has && !holdsLane(b) && buildRefusal('letGo', b, f) === null;

  return {
    id: b.id,
    bot: b.bot,
    runId: b.runId,
    item: {
      repo: b.item.repo,
      itemId: b.item.itemId,
      type: b.item.type,
      title: b.item.title,
      url: b.item.url,
    },
    model: b.model,
    practising: b.practising,
    state: b.state,
    waits,
    has: has && {
      since: has.from,
      working: f.working === true,
      holdsLane: holdsLane(b),
      forgotten: f.forgotten === true,
    },
    steers: steersOf(b).map((s) => ({
      at: s.from,
      ms: Math.max(0, Date.parse(s.until ?? s.from) - Date.parse(s.from)),
      direction: hidden(s.direction),
      note: hidden(s.note),
    })),
    reason: holdsLane(b) ? null : hidden(b.reason),
    asked: asked
      ? {
          state:
            asked.end === null
              ? 'working'
              : asked.end === 'person' && asked.seen
                ? 'seen'
                : asked.end,
          round: b.asked?.length ?? 0,
          comments: asked.asks.length,
          reason: hidden(asked.reason),
        }
      : null,
    steps: {
      clear: 'done',
      task: step(0),
      ...(understand ? { understand } : {}),
      build: looks ? 'todo' : step(1),
      review: step(2),
      pullRequest: step(3),
    },
    looked: b.looked
      ? {
          ...b.looked,
          found: hidden(b.looked.found),
          why: hidden(b.looked.why),
        }
      : null,
    understanding: looked
      ? {
          came: looked.came,
          cause: hidden(looked.cause),
          saw: evidence(looked.saw),
          plan: looked.plan.map((p) => ({
            do: hide(p.do),
            idea: idea(p.idea),
          })),
          workedMs: sum(b.rounds.map((r) => r.understandMs ?? 0)),
        }
      : null,
    round: { now: b.rounds.length - b.roundsBefore, of: roundsOf(b) },
    rounds: b.rounds.map(roundView),
    aside: (b.tidy?.aside ?? []).map(
      ({ repo, ref, files, gone, more, loose }) => ({
        repo,
        ref,
        files,
        gone,
        more,
        loose,
      }),
    ),
    tidying: tidying && tidying !== 'over' ? tidying : null,
    repositories: b.repositories.map((name) => {
      const w = f.task?.workspaces.find((x) => nameOf(x) === name);
      const check = committed.find((c) => c.repo === name);
      return {
        name,
        workspaceId: w?.id ?? null,
        branch: w?.branch ?? null,
        changed: check ? check.state === 'ok' : null,
      };
    }),
    approach: hidden(b.approach),
    criteria: b.criteria.map((c, i) => {
      const built = report?.criteria.find((x) => x.criterion === i + 1);
      const seen = review?.criteria.find((x) => x.criterion === i + 1);
      return {
        text: hide(c.text),
        from: hide(c.from),
        built: built
          ? { did: hide(built.did), proof: hide(built.proof) }
          : null,
        reviewed: seen
          ? {
              met: seen.met,
              says: hidden(seen.says),
              shows: seen.shows,
              noLines: seen.noLines,
            }
          : null,
      };
    }),
    before: b.baseline.map((t) => testView(t, true)),
    setUp: b.setUp,
    took: { setupMs: b.setupMs ?? null, beforeMs: b.beforeMs ?? null },
    summary: report ? hide(report.summary) : null,
    // One that looked for the cause was asked for it, also when it showed nothing.
    evidence:
      report && (looked || report.evidence.length > 0)
        ? evidence(report.evidence)
        : null,
    route:
      report?.route.map((p) => ({
        did: hide(p.did),
        idea: idea(p.idea),
        instead: hidden(p.instead),
      })) ?? [],
    leftOut:
      report?.leftOut.flatMap((l) => {
        const way = idea(l.idea);
        return way ? [{ idea: way, step: l.step, why: hide(l.why) }] : [];
      }) ?? [],
    unchecked: report?.unchecked.map(hide) ?? [],
    leftOpen: review
      ? [
          ...answered.flatMap(({ finding: x }) =>
            x.kind === 'must-fix' ? [x] : [],
          ),
          ...review.findings.filter((x) => x.kind === 'note'),
        ].map(findingView)
      : [],
    stuck:
      b.state === 'stuck'
        ? {
            reason: hide(b.stuck?.reason ?? 'It could not go on.'),
            question: hidden(b.stuck?.question ?? null),
            tried: hidden(said?.tried ?? null),
            comment: b.practising ? null : hidden(f.comment),
          }
        : null,
    answers: b.replies.map(hide),
    pulls: b.pulls.map((p) => ({
      id: p.id,
      url: p.url,
      repo: p.repo,
      status:
        f.task?.workspaces.find((w) => w.pull?.url === p.url)?.pull?.status ??
        p.status,
      how: b.linkedPulls.includes(p.url) ? 'linked' : 'opened',
    })),
    tags: tagsOf(b),
    itemTags: (b.itemTags ?? []).filter((t) => !BOTS_OWN.test(t.trim())),
    owed: hidden(f.owed),
    used: {
      tokens: sum(b.rounds.map((r) => r.tokens)),
      eur: sumEur(b.rounds.map((r) => r.eur)),
      builder: {
        tokens: sum(b.rounds.map((r) => r.tokens - r.reviewTokens)),
        eur: sumEur(b.rounds.map((r) => lessOf(r.eur, r.reviewEur))),
      },
      reviewer: {
        tokens: sum(b.rounds.map((r) => r.reviewTokens)),
        eur: sumEur(b.rounds.map((r) => r.reviewEur)),
      },
      workedMs:
        sum(
          b.rounds.map((r) => (r.understandMs ?? 0) + r.workedMs + r.reviewMs),
        ) + (b.tidy?.workedMs ?? 0),
      since: f.going ? (last?.callAt ?? null) : null,
      peaks: peaksOf(b.rounds),
    },
    taskId: f.task?.id ?? null,
    taskAfter:
      b.state !== 'let-go' || !f.task
        ? null
        : f.task.done
          ? 'finished'
          : b.taskLeaves || f.owed !== null
            ? 'later'
            : 'stays',
    holdsRepository: f.holdsRepository ? (b.repositories[0] ?? null) : null,
    startedAt: b.startedAt,
    endedAt: b.endedAt,
    canOpenPulls: can('openPulls'),
    canTakeOver: can('takeOver'),
    canStop: can('stop'),
    canTryAgain: can('tryAgain'),
    canLetGo: can('letGo'),
    canGoOn: can('goOn'),
    canHandBack: can('handBack'),
    canKeep: can('keep'),
    canOpenTab: can('openTab'),
    tabNote:
      can('takeOver') || can('keep') || can('openTab') ? tabNote(b, f) : null,
    tryAgainLater: isDone ? buildRefusal('tryAgain', b, f) : null,
  };
}

const WAITING_WORDS: Record<BuildWaits['why'], string> = {
  person: 'Bot needs you',
  limit: 'Bot waits for its limit',
  paused: 'Bot is paused',
  connection: 'Bot waits for the connection',
  computer: 'Bot waits, goes on by itself',
  restart: 'Bot goes on in a moment',
};

/** What the task's row says of the build in it; null when the bot has nothing to do with the task any more. */
export function taskWork(b: Build, f: BuildFacts): TaskBotWork | null {
  const of = { project: b.project, buildId: b.id };
  if (personHas(b) && isOpenBuild(b) && !lostTask(b, f))
    return { ...of, state: 'waiting', yours: false, says: 'You have it' };
  if (b.state === 'ready')
    return {
      ...of,
      state: 'waiting',
      yours: true,
      says: 'Bot is done, your turn',
    };
  if (b.state === 'stuck')
    return { ...of, state: 'stuck', yours: true, says: 'Bot is stuck' };
  if (!holdsLane(b)) return null;
  const waits = buildWaits(b, f);
  if (waits)
    return {
      ...of,
      state: 'waiting',
      yours: waits.yours,
      says: WAITING_WORDS[waits.why],
    };
  return {
    ...of,
    state: 'busy',
    yours: false,
    says:
      b.step === 'task'
        ? 'Bot is setting up'
        : b.step === 'review' && !openTidy(b)
          ? 'Bot is reviewing'
          : isUnderstanding(b)
            ? 'Bot is finding out what is going on'
            : 'Bot is building',
  };
}
