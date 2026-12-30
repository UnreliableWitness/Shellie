import { lookEnvironments } from '../../shared/botLook';
import { readAzureConfig } from '../brain/azure/config';
import { kindRecords } from '../../shared/botRecord';
import { readUses } from '../brain/ways/store';
import { NO_PAST } from '../../shared/botPast';
import { beforeReview, TIDY_WORDS } from '../brain/ways/beforeReview';
import { readDayLimit, type DayLimit, type Used } from '../../shared/dayLimit';
import type { BotWork } from '../../shared/buildView';
import {
  buildKey,
  buildMark,
  buildMarks,
  FIX_LIMITS,
  isBuildKey,
  type FixResult,
} from '../../shared/botFix';
import { ITEM_FAILURES, STALE_CLAIM_MS } from './run/itemLock';
import { isPrKey, PR_FAILURES, prKey, prState } from '../../shared/botPr';
import { NEWER_CHECKED, NEWER_GOING, newerRun } from '../../shared/botRetry';
import { mergedMark, mergedMarks, WIKI_LIMITS } from '../../shared/botWiki';
import { trackerName } from '../../shared/trackers';
import { forgivePr } from './pr/pr';
import { forgiveMerged } from './merged/merged';
import type { BuildTeller } from './implement/buildLive';
import { heldHere, postedHere } from './implement/clear';
import { lastBotChanges, type LastChange } from './committed';
import { MEMBERS_UNREAD, membersNote, notTheTeams } from './fix/fix';
import { marksIn } from './marks';
import { botFigures, botJudged, isTry } from '../../shared/botFigures';
import {
  allowedHere,
  auditLimitOf,
  blocksOf,
  BOT_ID,
  botGrant,
  botModelOf,
  botSeen,
  checkBlocks,
  NEW_BOT,
  newBotId,
  starterBlocks,
  botsOf,
  botsPlace,
  computerLimitOf,
  defaultModelOf,
  NO_PRICE,
  isBotModel,
  moveAgent,
  okIsFor,
  READY_BOTS,
  readyBot,
  runsOn,
  BotsSettingsSchema,
  waitingForTick,
  withoutBot,
  type BotBlocks,
  type BotPage,
  type BotsAll,
  type BotsSettings,
  ownLimitOf,
  withLimit,
} from '../../shared/bots';
import { isAuditKey } from '../../shared/botAudit';
import {
  BOT_ASK_MAX,
  BOT_JOB_MAX,
  BOT_NAME_MAX,
  BOT_QUOTE_MAX,
  EditedTextSchema,
  HAND_EDIT,
  redoAt,
  sameText,
  savedText,
  spend,
  undoAt,
  type BotAskRow,
  type BotDraft,
  type BotText,
} from '../../shared/botAsk';
import { isTriageComment } from '../../shared/botComment';
import { wouldAsk, type ImplementResult } from '../../shared/botImplement';
import {
  BOT_TAGS,
  hasTag,
  IMPLEMENTER_TAGS,
  kindTags,
  riskOf,
  sizeOf,
  tagOps,
  withoutCheck,
  WORKING_OPS,
  type KindTags,
} from '../../shared/botTags';
import {
  BOT_REFUSALS,
  type BotCard,
  type BotCardState,
  type BotPick,
  type BotRunDetail,
  type BotRunRow,
  type BotsView,
  type BotTeam,
  type BotTeamWeek,
} from '../../shared/botView';
import {
  applyProposal,
  emptyKeeper,
  type KeeperFile,
  keeperAnswerOf,
} from '../../shared/botKeeper';
import type { DreamUsage } from '../../shared/dreams';
import type { Handlers } from '../../shared/ipc';
import type { Connection } from '../../shared/types';
import path from 'node:path';
import { expectedBots } from '../brain/project/pages';
import { recordRun, type RunRecorder } from '../brain/runRecorder';
import {
  jobKey,
  botItemKey,
  withRepo,
  type BotItem,
} from '../../shared/botTracker';
import type { GitClient } from '../services/GitClient';
import type {
  BuildsPart,
  ItemsPart,
  MarksPart,
  PullsPart,
  ReposPart,
} from '../trackers/Tracker';
import type { BotRun, BotStore } from './BotStore';
import { githubRepoName } from '../trackers/github/repoNames';
import { namedRepos } from './audit/prepare';
import {
  AUDIT_CHANNELS,
  auditCount,
  createAuditHandlers,
  type AuditHandlers,
} from './audit/auditHandlers';
import {
  BUILD_CHANNELS,
  createBuildHandlers,
  type BuildHandlerNeeds,
  type BuildHandlers,
} from './implement/buildHandlers';
import type { Build } from '../../shared/botBuild';
import {
  answerProposal,
  answerQuestion,
  readKeeper,
  safePage,
} from './keeper/store';
import { askBot, type AskEnd } from './ask/askBot';
import type { DraftStore } from './ask/draftStore';
import {
  changeBot,
  goneBots,
  isGone,
  readBotPages,
  readRunners,
  removeBot,
  saveBot,
  setRunner,
  type BotPages,
} from './pages';
import { shadowDone } from './scheduler';
import { readTeamPause, setTeamPause } from './teamPause';
import {
  isOwnDid,
  readTeamWeek,
  TEAM_WEEK_KEEP_MS,
  type ReadWeek,
} from './teamWeek';
import { dayWindow } from '../dreams/limit';
import { botModelPriced } from './limit';
import { stepOf } from './progress';
import type { Bots } from './startBots';
import {
  createStartHandlers,
  START_CHANNELS,
  type StartHandlers,
} from './startHandlers';
import type { BotOnItem } from '../../shared/botStart';

type BotChannel = Extract<keyof Handlers, `bot:${string}`>;
/**
 * Those of this file; the builds have theirs in `implement/buildHandlers.ts`, a person's starts in `startHandlers.ts`,
 * the Security auditor in `audit/auditHandlers.ts`.
 */
type OwnHandlers = Omit<
  Pick<Handlers, BotChannel>,
  keyof BuildHandlers | keyof StartHandlers | keyof AuditHandlers
>;
export type BotHandlers = OwnHandlers &
  BuildHandlers &
  StartHandlers &
  AuditHandlers;

const WEEK_MS = 7 * 24 * 60 * 60_000;
const TEAM_DAYS_MS = 14 * 24 * 60 * 60_000;
/** A new item that no computer has taken for this long counts as waiting. */
const WAITING_AFTER_MS = 30 * 60_000;
const RUNS_SHOWN = 50;
const RECENT = 100;
const JOB_MAX = BOT_JOB_MAX;
/** How many of a bot's runs an ask is told about. */
const ASK_RUNS = 5;

export type BotHandlerDeps = BuildHandlerNeeds & {
  store: BotStore;
  settings: {
    get(): { bots: BotsAll };
    updateBotsOf(
      connectionId: string,
      fn: (current: BotsSettings) => BotsSettings,
    ): Promise<unknown>;
  };
  /** The scheduler; null until it has started. */
  bots: () => Bots | null;
  /** The drafts of bots and what was asked about them, on this computer. */
  drafts: DraftStore;
  /** Where bots run (`<userData>/bots`): an ask runs in `<botsDir>/<project>/ask`. */
  botsDir: string;
  git: GitClient;
  installId: string;
  connection: (connectionId: string) => Connection | null;
  tracker: (connectionId: string) => {
    items: Pick<
      ItemsPart,
      | 'recent'
      | 'forBot'
      | 'comments'
      | 'link'
      | 'types'
      | 'newIn'
      | 'create'
      | 'fields'
    >;
    marks: Pick<
      MarksPart,
      | 'botCandidates'
      | 'updateItemTags'
      | 'prMarks'
      | 'prForgive'
      | 'refsUnder'
      | 'deleteRef'
      | 'refsWithCreator'
      | 'markedItems'
    >;
    pulls: Pick<PullsPart, 'open' | 'versions' | 'closed' | 'forBot'>;
    builds: Pick<BuildsPart, 'failedBuilds' | 'buildsByIds'>;
    repos: Pick<ReposPart, 'list' | 'isPublic'>;
  } | null;
  /** The project's brain; null when it has none this Shellie can use. */
  brainOf: (
    connectionId: string,
  ) => { id: string; name: string; dir: string; shared: boolean } | null;
  /** Whether the project has a brain only a newer Shellie can use. */
  brainOutdated?: (connectionId: string) => boolean;
  /** Today's bot usage of the project on this computer. */
  usage: (connectionId: string) => DreamUsage | Promise<DreamUsage>;
  /** Today's bot tokens on this computer over all projects. */
  computerUsed?: () => Used | Promise<Used>;
  /** The identity ids of the project's team members (cached); throws when they cannot be read. */
  teamMembers?: (connectionId: string) => Promise<Set<string>>;
  /** Only `bot:computerLimit` writes this computer's limit for all projects. */
  saveComputerLimit?: (limit: DayLimit) => Promise<unknown>;
  /** One small call with the model, as dreams test theirs: null when the model alone answered. */
  testModel: (
    model: string,
    connectionId: string,
  ) => Promise<{ message: string } | null>;
  /** A page or the runners file was committed to the brain: a shared brain sends it. */
  afterBrainCommit: (brainId: string) => void;
  /** The brain's run log (createRunRecorder): a keeper proposal answered. Absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  changed: () => void;
  /** What bots do with items that have no task here changed. */
  onItems?: (items: BotOnItem[]) => void;
  progress: (p: {
    project: string;
    runId: string | null;
    step: string;
  }) => void;
  now: () => number;
};

export type BotApi = {
  handlers: BotHandlers;
  /** A line of the running run's output (the engine's `onLine`). */
  line: (project: string, runId: string, line: string) => void;
  /** A line of the build that goes on (`BuildNeeds.onLine`). */
  buildLive: BuildTeller;
  /** The builds changed, or the bots started: the windows hear what that means for tasks. */
  buildsChanged: () => void;
};

/** `file`: the keeper's record in the brain; null when there is none to read, and then nothing is said of an answer. */
const rowOf = (r: BotRun, file: KeeperFile | null): BotRunRow => ({
  id: r.id,
  botId: r.botId,
  ...(r.botName ? { botName: r.botName } : {}),
  itemId: r.itemId,
  ...withRepo(r.repo ?? null),
  itemTitle: r.itemTitle,
  startedAt: r.startedAt,
  endedAt: r.endedAt,
  outcome: r.outcome,
  reason: r.reason,
  model: r.model,
  ...(r.instead ? { instead: r.instead } : {}),
  tokens: r.tokens,
  eur: r.eur,
  size: r.report?.size ?? null,
  risk: r.report?.risk ?? null,
  feedback: r.feedback,
  keeper: r.keeper?.result ?? null,
  ...(file && r.keeper?.ref
    ? { keeperAnswer: keeperAnswerOf(file, r.keeper.ref) }
    : {}),
  custom: r.custom ?? null,
  ...(r.implement ? { implement: withoutGiven(r.implement) } : {}),
  draft: r.draft === true,
  shadow: r.shadow === true,
  pr: r.pr ?? null,
  fix: r.fix ? withoutDiff(r.fix) : null,
  wiki: r.wiki
    ? {
        ...r.wiki,
        change: r.wiki.change && {
          page: r.wiki.change.page,
          kind: r.wiki.change.kind,
          why: r.wiki.change.why,
        },
      }
    : null,
});

/** What the run was given is only for telling whether the item changed since. */
const withoutGiven = ({ given: _given, ...said }: ImplementResult) => said;

const withoutDiff = ({ diff: _diff, ...fix }: FixResult) => fix;

const detailOf = (
  r: BotRun,
  read: string[],
  file: KeeperFile | null,
): BotRunDetail => ({
  ...rowOf(r, file),
  report: r.report,
  comment: r.comment,
  notes: r.notes,
  read: r.read.length > 0 ? r.read : read,
  posted: r.posted,
  fixDiff: r.fix?.diff ?? null,
  wikiChange: r.wiki?.change ?? null,
});

/** A bot's card state on this computer; the project report counts its bots by it too. */
export const stateOf = (
  s: BotsSettings,
  b: BotPage,
  installId: string,
): BotCardState =>
  !runsOn(b, installId)
    ? 'elsewhere'
    : !s.enabled
      ? 'not-on'
      : s.off.includes(b.id)
        ? 'off-here'
        : waitingForTick(s, [b]).length > 0
          ? 'needs-tick'
          : 'on';

/** Whether the limit that counts for the bot is in euros and this model has no price; without a bot, the project's. */
const lacksPrice = (
  s: BotsSettings,
  bot: Pick<BotPage, 'id' | 'kind'> | null,
  model: string,
): boolean =>
  (bot?.kind === 'auditor' ? auditLimitOf(s, bot.id) : s.limit).kind ===
    'eur' && !botModelPriced(model);

/** Whether every bot that is on here has a model with a price, so its euros can be counted. */
const pricedIn = (s: BotsSettings, botId: string): boolean => {
  const model = botModelOf(s, botId);
  return model !== null && botModelPriced(model);
};
const allPriced = (
  s: BotsSettings,
  bots: BotPage[],
  installId: string,
): boolean =>
  bots
    // The project's limit does not hold the Security auditor.
    .filter((b) => b.kind !== 'auditor' && stateOf(s, b, installId) === 'on')
    .every((b) => {
      const model = botModelOf(s, b.id);
      return model !== null && botModelPriced(model);
    });

/** Runs a model's average is told from: fewer say too little. */
const MODEL_COST_RUNS = 3;

/** What a run with this model cost on this computer so far, on average; null with fewer priced runs than three. */
export function modelCost(
  runs: Pick<BotRun, 'model' | 'eur' | 'outcome'>[],
  model: string,
): { runs: number; eur: number } | null {
  const priced = runs.filter(
    (r) => r.model === model && r.outcome !== 'running' && r.eur !== null,
  );
  if (priced.length < MODEL_COST_RUNS) return null;
  return {
    runs: priced.length,
    eur: priced.reduce((n, r) => n + r.eur!, 0) / priced.length,
  };
}

const looksOf = async (
  brainDir: string | null,
  ids: string[],
  on: Record<string, string[]>,
) => {
  if (brainDir === null || ids.length === 0) return {};
  const { environments } = await readAzureConfig(brainDir).catch(() => ({
    environments: [],
  }));
  return Object.fromEntries(
    ids.map((id) => [id, lookEnvironments(environments, on[id] ?? [])]),
  );
};

export function createBotHandlers(d: BotHandlerDeps): BotApi {
  const settingsOf = (project: string) =>
    botsOf(d.settings.get().bots, project);
  const update = async (
    project: string,
    fn: (s: BotsSettings) => BotsSettings,
  ): Promise<BotsSettings> => {
    await d.settings.updateBotsOf(project, fn);
    d.changed();
    return settingsOf(project);
  };
  const connectionOf = (project: string): Connection => {
    const c = d.connection(project);
    if (!c) throw new Error('The project is not in Shellie any more');
    return c;
  };
  const writer = (c: Connection) => ({
    git: d.git,
    person: { installId: d.installId, name: c.user ?? 'Shellie' },
  });
  const trackerOf = (project: string) => {
    const t = d.tracker(project);
    if (!t) throw new Error('The connection is not there');
    return t;
  };
  // A link is only a convenience: a connection without a tracker gives none, and never fails a view.
  const urlOf = (
    c: Connection,
    id: number,
    repo: string | null | undefined,
  ): string | null => {
    try {
      return trackerOf(c.id).items.link(
        botItemKey(c.project, repo ?? null, id),
      );
    } catch {
      return null;
    }
  };
  const pagesOf = async (project: string) => {
    const brain = d.brainOf(project);
    const pages = brain
      ? await readBotPages(d.git, brain.dir)
      : { bots: [], broken: [] };
    return { brain, ...pages };
  };
  /** Drops everything kept for bots that are no longer in the brain (`goneBots`). */
  const dropGone = async (
    project: string,
    before: BotsSettings,
    pages: BotPages | null,
  ): Promise<void> => {
    const gone = goneBots(before, pages);
    if (gone.length === 0) return;
    await update(project, (s) => gone.reduce(withoutBot, s));
  };
  /**
   * The number of the last choice of a model that was made, per bot (or the default): a test that was asked for
   * before it and answers after it changes nothing.
   */
  const chosen = new Map<string, number>();
  let choiceN = 0;
  const choiceKey = (project: string, botId?: string) =>
    `${project}:${botId ?? ''}`;
  /**
   * The bot that is being made here, before anyone said what it should do: no name, no job, the least a bot can be.
   * Its draft (kept under `NEW_BOT`) is laid over this as any draft is over a page.
   */
  const blankBot = (bots: BotPage[]): BotPage => ({
    id: NEW_BOT,
    kind: 'custom',
    name: '',
    job: '',
    since: new Date(d.now()).toISOString(),
    blocks: starterBlocks(bots.map((b) => blocksOf(b).creature)),
  });
  /** A custom bot's comment is known by the bot's name: two bots with one name would take each other's for their own. */
  const nameFree = (
    bots: BotPage[],
    id: string,
    name: string,
    then = 'Ask for another name first.',
  ): void => {
    const plain = (n: string) => n.replace(/\s+/g, ' ').trim().toLowerCase();
    if (bots.some((b) => b.id !== id && plain(b.name) === plain(name)))
      throw new Error(`The project already has a bot called ${name}. ${then}`);
  };
  /** A bot of the project by id, or the one being made here. */
  const botOf = (bots: BotPage[], botId: unknown): BotPage | undefined =>
    botId === NEW_BOT ? blankBot(bots) : bots.find((b) => b.id === botId);
  /** Writes a change to a bot's page for the whole team (`changeBot`). */
  const change = async (
    project: string,
    botId: string,
    fn: Parameters<typeof changeBot>[3],
  ): Promise<void> => {
    const c = connectionOf(project);
    const brain = d.brainOf(project);
    if (!brain) throw new Error(BOT_REFUSALS.brain);
    try {
      await changeBot(writer(c), brain.dir, botId, fn);
      d.afterBrainCommit(brain.id);
    } finally {
      // Refused too: what the page has now is why.
      d.changed();
    }
  };
  /** Refuses a bot that is not in the brain; the one being made counts with `making`. */
  const botHere = async (
    project: string,
    botId: unknown,
    making: boolean,
  ): Promise<BotPage | null> => {
    const { brain, bots } = await pagesOf(project);
    if (!brain) throw new Error(BOT_REFUSALS.brain);
    const bot = bots.find((b) => b.id === botId) ?? null;
    if (!bot && !(making && botId === NEW_BOT))
      throw new Error(BOT_REFUSALS.gone);
    return bot;
  };
  /** The bot being made as its draft has it, under the id it would get; null when nothing is drafted. */
  const madeFrom = (
    draft: BotDraft | undefined,
    bots: BotPage[],
    broken: { id: string }[],
  ): BotPage | null => {
    const blank = blankBot(bots);
    const text = fitted(draft, blank)?.text;
    if (!text) return null;
    return {
      ...blank,
      id: newBotId(
        text.name,
        [...bots, ...broken].map((b) => b.id),
      ),
      name: text.name,
      job: text.job,
      blocks: text.blocks ?? blank.blocks,
    };
  };
  const madeBot = async (
    project: string,
    bots: BotPage[],
    broken: { id: string }[] = [],
  ): Promise<BotPage | null> =>
    madeFrom(await d.drafts.get(project, NEW_BOT), bots, broken);
  const scheduler = (): Bots => {
    const b = d.bots();
    if (!b) throw new Error(BOT_REFUSALS.notStarted);
    return b;
  };

  /** What the bots did on every computer this week, per project, kept for a few minutes (`bot:teamWeek`). */
  const weeks = new Map<string, ReadWeek>();

  /** Tries asked for here: the scheduler runs them like any run, so this is how a try is told from a run. */
  const tries = new Map<
    string,
    { itemId: number; repo: string | null; botId: string }
  >();
  const tried = new Map<
    string,
    {
      itemId: number;
      repo?: string;
      runId: string | null;
      reason: string | null;
    }
  >();
  /** The ask about a bot that is going or waits its turn, one per project. */
  type Asking = {
    botId: string;
    ask: string;
    quote: string | null;
    startedAt: number;
    waits: boolean;
    abort: AbortController;
    end: (end: AskEnd) => Promise<void>;
  };
  const asks = new Map<string, Asking>();
  let askN = 0;
  /**
   * A draft as it holds for the bot's page now: of a bot made of blocks every text has blocks (a draft from before
   * drafts carried them gets the page's), and of Triage or the Brain keeper none has.
   */
  const fitted = <T extends BotDraft | undefined>(
    draft: T,
    bot: BotPage,
  ): T => {
    if (!draft) return draft;
    const fit = (t: BotText | null): BotText | null =>
      t === null
        ? null
        : bot.kind === 'custom'
          ? { ...t, blocks: t.blocks ?? blocksOf(bot) }
          : { name: t.name, job: t.job };
    return { ...draft, text: fit(draft.text), base: fit(draft.base) };
  };
  const textOf = (b: BotPage): BotText => ({
    name: b.name,
    job: b.job,
    // A bot made of blocks is drafted with them: an ask may change what it is made of.
    ...(b.kind === 'custom' ? { blocks: blocksOf(b) } : {}),
  });
  /** A bot's last runs as an ask is told them: what the item was, how it went, what the bot said. */
  const runsFor = (project: string, botId: string) =>
    d.store
      .runs(project)
      .filter((r) => r.botId === botId && r.outcome !== 'running')
      .slice(0, ASK_RUNS)
      .map((r) => ({
        title: r.itemTitle,
        outcome:
          r.outcome === 'posted'
            ? r.keeper || r.implement
              ? `checked, came to: ${(r.keeper ?? r.implement)?.result}`
              : 'posted a comment'
            : r.outcome === 'tried'
              ? 'a try, nothing posted'
              : `${r.outcome}${r.reason ? ` (${r.reason})` : ''}`,
        said: r.comment,
      }));
  /**
   * Projects whose drafts are being decided right now: an ask that is starting, or a save on its way to the brain.
   * Nothing else may change a draft meanwhile, or it would land on a text that is no longer the one shown.
   */
  const held = new Set<string>();
  const hold = async <T>(project: string, fn: () => Promise<T>): Promise<T> => {
    if (held.has(project)) throw new Error(BOT_REFUSALS.asking);
    held.add(project);
    try {
      return await fn();
    } finally {
      held.delete(project);
    }
  };
  /** The model an ask about the bot runs with now; throws why there is none it may use. */
  const askModel = (project: string, botId: string): string => {
    const s = settingsOf(project);
    const model = botModelOf(s, botId);
    if (model === null) throw new Error(BOT_REFUSALS.model);
    if (s.limit.kind === 'eur' && !botModelPriced(model))
      throw new Error(NO_PRICE);
    return model;
  };
  /** Changes a bot's draft, unless an ask about that bot is going: its result would land on something else. */
  const changeDraft = async (
    project: string,
    botId: string,
    fn: Parameters<DraftStore['update']>[2],
  ): Promise<void> => {
    connectionOf(project);
    if (asks.get(project)?.botId === botId)
      throw new Error(BOT_REFUSALS.asking);
    return hold(project, async () => {
      await d.drafts.update(project, botId, fn);
      d.changed();
    });
  };
  const standing = (a: BotAskRow) =>
    a.outcome === 'changed' && !a.undone && !a.saved;

  /** What the running run does and opened, by run id; kept until the run is read once after it ended. */
  const steps = new Map<
    string,
    { project: string; step: string; read: string[] }
  >();
  // What a run opened is kept with the run once it has ended.
  d.store.onChange(() => {
    for (const [id, s] of steps) {
      const run = d.store.run(s.project, id);
      if (!run) steps.delete(id);
      else if (run.outcome !== 'running') {
        steps.delete(id);
        if (run.read.length === 0 && s.read.length > 0)
          void d.store
            .finish(s.project, id, { read: s.read })
            .catch(() => undefined);
      }
    }
  });

  /** What the bot's last look has to say on its card. */
  const lookOf = (
    project: string,
    botId: string,
  ): Pick<BotCard, 'lookFailed' | 'didNothing' | 'notFor'> => {
    const status = d.bots()?.status(project);
    const failed = status?.lookFailed?.find((f) => f.id === botId)?.reason;
    const didNothing = status?.didNothing?.find((f) => f.id === botId)?.reason;
    const notFor = status?.notFor?.find((f) => f.id === botId)?.reason;
    return {
      ...(failed ? { lookFailed: failed } : {}),
      ...(didNothing ? { didNothing } : {}),
      ...(notFor ? { notFor } : {}),
    };
  };
  const cardOf = (
    c: Connection,
    s: BotsSettings,
    bot: BotPage,
    keeper: KeeperFile,
    draft: BotDraft | undefined,
    /** Who changed its page last. */
    changed: LastChange | null,
  ): BotCard => {
    const project = c.id;
    const since = d.now() - WEEK_MS;
    const runs = d.store.runs(project).filter((r) => r.botId === bot.id);
    const posted = runs.filter(
      (r) => r.outcome === 'posted' && Date.parse(r.startedAt) >= since,
    );
    const came = (...to: string[]) =>
      posted.filter((r) => r.keeper && to.includes(r.keeper.result)).length;
    draft = fitted(draft, bot);
    const held = d.bots()?.holdOfBot(project, bot);
    return {
      bot,
      draft: draft
        ? {
            // A draft that says what the page says is no draft.
            text:
              draft.text && !sameText(draft.text, textOf(bot))
                ? draft.text
                : null,
            base: draft.base,
            asks: draft.asks,
          }
        : null,
      creature: blocksOf(bot).creature,
      state: stateOf(s, bot, d.installId),
      ...(bot.runner
        ? {
            runner: {
              name: bot.runner.name,
              me: runsOn(bot, d.installId),
            },
          }
        : {}),
      allowed: allowedHere(s, bot, botsPlace(c)),
      agent: { own: s.agents[bot.id] ?? null, model: botModelOf(s, bot.id) },
      hold: held?.hold ? { why: held.hold, reason: held.reason } : null,
      secondHold: d.bots()?.secondHold(project, bot) ?? null,
      limit: {
        own: ownLimitOf(s, bot.id),
        used: d.store.usedBy(project, bot.id, dayWindow(d.now()).day),
      },
      figures: botFigures(runs, d.now()),
      judged: botJudged(runs),
      practiceToday: shadowDone(d.store, project, bot.id, d.now()).today,
      ...lookOf(project, bot.id),
      changed,
      ...(bot.kind === 'keeper'
        ? {
            keeper: {
              checked: posted.length,
              proposed: came('proposal'),
              covered: came('nothing', 'skipped', 'duplicate'),
              asked: came('question'),
              accepted: keeper.proposals.filter((p) => p.state === 'accepted')
                .length,
              declined: keeper.proposals.filter((p) => p.state === 'declined')
                .length,
            },
          }
        : {}),
    };
  };

  /** A build of the Implementer hears now that its bot was paused, switched off or on, or practises. */
  const recheck = (): void => void d.bots()?.lane?.recheck();

  /** What bots do in tasks, with the name of the bot that built there. */
  const named = (work: BotWork): BotWork =>
    Object.fromEntries(
      Object.entries(work).map(([taskId, w]) => {
        const of = d
          .bots()
          ?.lane?.all(w.project)
          .find((b) => b.id === w.buildId);
        const bot =
          (of && d.store.run(w.project, of.runId)?.botName) ?? 'Implementer';
        // A function: a name may have a `$` in it.
        const says = w.says.replace(/^Bot\b/, () => bot);
        return [taskId, { ...w, says, bot }];
      }),
    );

  const builds = createBuildHandlers({
    ...d,
    work: (work) => d.work?.(named(work)),
    lane: () => d.bots()?.lane ?? null,
    unread: () => d.bots()?.buildsUnread ?? null,
    runLog: async (project, id) =>
      (await d.bots()?.runLog(project, id)) ?? null,
    projects: () => Object.keys(d.settings.get().bots.projects),
    settingsOf,
    connectionOf,
    canShow: (project) =>
      getView(project).then(
        () => true,
        () => false,
      ),
    botsOf: async (project) => (await pagesOf(project)).bots,
    update,
  });

  const runningOf = (project: string): BotsView['running'] => {
    const now = d.bots()?.running() ?? null;
    if (!now || now.project !== project) return null;
    const run = now.runId ? d.store.run(project, now.runId) : null;
    const asked = tries.get(project);
    return {
      runId: now.runId,
      botId: run?.botId ?? now.botId,
      itemId: now.itemId,
      ...withRepo(now.repo),
      itemTitle: run?.itemTitle ?? null,
      startedAt: run?.startedAt ?? null,
      kind:
        asked?.itemId === now.itemId && asked.repo === now.repo ? 'try' : 'run',
      step: (now.runId ? steps.get(now.runId)?.step : null) ?? null,
    };
  };

  const getView = async (project: string): Promise<BotsView> => {
    const c = connectionOf(project);
    const before = settingsOf(project);
    const going = d.bots()?.running() ?? null;
    // Read beside the pages; waited for before what must be shown as it is now.
    const using = Promise.all([
      (async () => d.usage(project))(),
      (async () => d.computerUsed?.() ?? { tokens: 0, eur: 0 })(),
    ]);
    using.catch(() => undefined);
    const pages = await pagesOf(project);
    const { brain, bots, broken } = pages;
    const read = brain ? pages : null;
    // Tidying up is no reason to show nothing: what is left goes with the next look.
    await dropGone(project, before, read).catch(() => undefined);
    // A colleague removed the bot that is at work here. The view does not wait for its end.
    if (going?.project === project && isGone(read, going.botId))
      void d
        .bots()
        ?.dropBot(project, going.botId)
        .catch(() => undefined);
    const [used, usedOnComputer] = await using;
    const s = settingsOf(project);
    const builders = bots.filter((b) => b.kind === 'implementer');
    // Beside each other: when the disk is busy, as after a start, each read in a row waits its turn again.
    const [runners, paused, keeper, changes, past, uses, looks, reviewWays] =
      await Promise.all([
        brain ? readRunners(brain.dir).then((r) => r.runners) : [],
        brain ? readTeamPause(d.git, brain.dir) : null,
        // A keeper file a newer Shellie wrote is shown as nothing, and said so.
        brain ? readKeeper(brain.dir).catch(() => null) : emptyKeeper(),
        brain
          ? lastBotChanges(
              d.git,
              brain.dir,
              bots.map((b) => b.id),
            )
          : [],
        d
          .bots()
          ?.past.view(project)
          .catch(() => null),
        brain && builders.length > 0 ? readUses(brain.dir).catch(() => []) : [],
        looksOf(
          brain?.dir ?? null,
          builders.map((b) => b.id),
          s.looks,
        ),
        brain && s.tidies.length === 0
          ? beforeReview(brain.dir).catch(() => [])
          : [],
      ]);
    const file = keeper ?? emptyKeeper();
    const proposalsOf = async () =>
      brain
        ? Promise.all(
            file.proposals
              .filter((p) => p.state === 'open')
              .map(async (p) => {
                const page = await safePage(brain.dir, p.page).catch(
                  () => null,
                );
                return {
                  ...p,
                  pageTitle:
                    (page?.now && /^#\s+(.+)$/m.exec(page.now)?.[1].trim()) ||
                    null,
                  itemUrl: urlOf(c, p.itemId, p.repo),
                  fits: page !== null && applyProposal(page.now, p) !== 'stale',
                };
              }),
          )
        : [];
    const auditor = bots.find(
      (b) => b.kind === 'auditor' && runsOn(b, d.installId),
    );
    const audits = d.bots()?.audits;
    const running = runningOf(project);
    const asked = tries.get(project);
    // Before the drafts: an ask that ends in between is still going here, never over with its draft from before.
    const asking = asks.get(project);
    const [drafts, proposals, audit] = await Promise.all([
      d.drafts.all(project).catch((): Record<string, BotDraft> => ({})),
      proposalsOf(),
      auditor && audits ? auditCount(audits, project, auditor.id) : null,
    ]);
    // The bot that is being made here: a card like any bot's, so the same page parts show it.
    const made = brain ? madeFrom(drafts[NEW_BOT], bots, broken) : null;
    const making: BotsView['making'] = brain
      ? {
          ...cardOf(
            c,
            s,
            { ...(made ?? blankBot(bots)), id: NEW_BOT },
            emptyKeeper(),
            undefined,
            // It has no page, so nobody changed it.
            null,
          ),
          ...(made ? { asId: made.id } : {}),
          state: 'not-on',
          draft: fitted(drafts[NEW_BOT], blankBot(bots)) ?? null,
        }
      : null;
    return {
      asking: asking
        ? {
            botId: asking.botId,
            ask: asking.ask,
            quote: asking.quote,
            startedAt: asking.startedAt,
            waits: asking.waits,
          }
        : null,
      project: c.project,
      ...(c.provider === 'github' ? { provider: 'github' as const } : {}),
      brain: brain
        ? { id: brain.id, name: brain.name, shared: brain.shared }
        : null,
      brainOutdated: !brain && (d.brainOutdated?.(project) ?? false),
      settings: s,
      past: past ?? NO_PAST,
      records: brain
        ? Object.fromEntries(
            builders.map((b) => [b.id, kindRecords(uses, s.opens[b.id] ?? [])]),
          )
        : {},
      looks,
      beforeReview: !brain
        ? []
        : s.tidies.length > 0
          ? // The setting of before, until the next build moves it into the brain.
            [TIDY_WORDS.when]
          : reviewWays.map((w) => w.when),
      euroLimitOffered: allPriced(s, bots, d.installId),
      wait:
        d.bots()?.status(project).wait ?? (s.enabled ? 'nothing-new' : 'off'),
      lastLook: d.store.lastLook(project),
      // It does not switch off the Security auditor, so of one that is alone there is nothing to say.
      off:
        bots.length > 0 && bots.every((b) => b.kind === 'auditor')
          ? null
          : d.store.setup(project).off,
      teamPause: paused
        ? {
            by: paused.by,
            at: paused.at,
            reason: paused.reason,
            me: paused.installId !== '' && paused.installId === d.installId,
          }
        : null,
      broken,
      bots: brain
        ? bots.map((b, i) =>
            cardOf(c, s, b, file, drafts[b.id], changes[i] ?? null),
          )
        : [],
      runners: runners.map((r) => ({
        name: r.name,
        since: r.since,
        me: r.installId === d.installId,
      })),
      running,
      queuedTry:
        asked && !(running?.kind === 'try')
          ? { itemId: asked.itemId, ...withRepo(asked.repo) }
          : null,
      tried: tried.get(project) ?? null,
      usage: {
        tokens: used.tokens,
        eur: used.eur,
        limit: s.limit,
      },
      computer: {
        used: usedOnComputer,
        limit: computerLimitOf(d.settings.get().bots),
      },
      modelCost: s.model ? modelCost(d.store.allRuns(), s.model) : null,
      runs: rowsOf(
        project,
        d.store.runs(project).slice(0, RUNS_SHOWN),
        brain ? keeper : null,
      ),
      signedInAs: c.user,
      making,
      // A ready-made bot is offered until the project has it: by its id, and for the two kinds by their kind.
      addable: brain
        ? READY_BOTS.filter(
            (r) =>
              !bots.some(
                (b) =>
                  b.id === r.id || (r.kind !== 'custom' && b.kind === r.kind),
              ) && !broken.some((b) => b.id === r.id),
          ).map((r) => r.id)
        : [],
      fixes: d.store
        .runs(project)
        .filter(
          (r) =>
            r.fix?.commit &&
            // A shadow run's fix stays on its own run page: the waiting list is for what a live bot made.
            r.shadow !== true &&
            (r.fix.state === 'waiting' || r.fix.state === 'stale'),
        )
        .map((r) => ({
          ...(r.fix as FixResult),
          runId: r.id,
          botId: r.botId,
          ...(r.botName ? { botName: r.botName } : {}),
          at: r.endedAt ?? r.startedAt,
        }))
        .reverse(),
      asks: bots.some((b) => b.kind === 'implementer')
        ? rowsOf(project, asksOf(d.store.runs(project)), null)
        : [],
      proposals,
      questions: file.questions
        .filter((q) => q.state === 'open')
        .map((q) => ({ ...q, itemUrl: urlOf(c, q.itemId, q.repo) })),
      builds: builds.viewsOf(project),
      building: builds.buildingOf(project, bots),
      ...(audit ? { audit } : {}),
      keeperUnreadable: keeper === null,
    };
  };

  const pickOf = (i: BotItem, tags: KindTags = BOT_TAGS): BotPick => ({
    id: i.id,
    ...withRepo(i.repo),
    title: i.title,
    type: i.type,
    state: hasTag(i.tags, tags.claim)
      ? 'claimed'
      : hasTag(i.tags, tags.done)
        ? 'triaged'
        : hasTag(i.tags, tags.failed)
          ? 'left'
          : 'new',
    changedAt: i.changedDate,
    by: i.changedBy,
    size: sizeOf(i.tags),
    risk: riskOf(i.tags),
  });

  /** The bot (also one that is being made here) and where it starts; null when there is no such bot. */
  const startOf = async (
    project: string,
    botId: unknown,
  ): Promise<{ bot: BotPage; starts: BotBlocks['starts'] } | null> => {
    if (typeof botId !== 'string') return null;
    const { bots, broken } = await pagesOf(project);
    const bot =
      botId === NEW_BOT
        ? await madeBot(project, bots, broken)
        : bots.find((b) => b.id === botId);
    return bot ? { bot, starts: blocksOf(bot).starts } : null;
  };

  /** Whether a pick matches the search: its number, in `numbered`'s form, or every word of it in the title. */
  const searchOf = (query: unknown, numbered: RegExp) => {
    const q = (typeof query === 'string' ? query : '').trim().toLowerCase();
    const number = numbered.exec(q);
    const words = q.split(/\s+/).filter(Boolean);
    return (id: number, title: string): boolean =>
      number
        ? id === Number(number[1])
        : words.every((w) => title.toLowerCase().includes(w));
  };
  const BUILD_NUMBER = /^(?:#|build ?)?(\d{1,9})$/;
  const PR_NUMBER = /^(?:#|!|pr ?|pull request ?)?(\d{1,9})$/;
  /** A picks list shows a mark it could not read as no mark. */
  const marksOrNone = (t: ReturnType<typeof trackerOf>) => ({
    refsUnder: (place: string, repoId: string, prefix: string) =>
      t.marks.refsUnder(place, repoId, prefix).catch((): string[] => []),
  });

  /** The newest failed builds a failed-build bot can be tried on, each under its `buildKey`. */
  const buildPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, BUILD_NUMBER);
    // A try is for seeing what the bot does: builds from before it was added count too.
    const since = new Date(
      d.now() - FIX_LIMITS.tryDays * 24 * 3_600_000,
    ).toISOString();
    const failed = (await t.builds.failedBuilds(c.project, since)).filter((b) =>
      matches(b.id, `${b.pipeline} ${b.number} ${b.branch}`),
    );
    const marks = marksIn(marksOrNone(t), c.project, buildMarks(bot.id));
    const out: BotPick[] = [];
    const shown = failed.slice(0, 20);
    // A try works on any build; the list says which a real run would leave alone.
    let unread: unknown = null;
    const team = shown.some((b) => b.prId !== null)
      ? await (d.teamMembers?.(c.id) ?? Promise.reject(new Error())).catch(
          (e: unknown) => {
            unread = e;
            return null;
          },
        )
      : null;
    // The tracker's own reason the team could not be read (GitHub without push access); the usual words otherwise.
    const why = team === null && unread !== null ? membersNote(unread) : null;
    const teamWhy = why !== null && why !== MEMBERS_UNREAD ? why : null;
    for (const b of shown) {
      out.push({
        id: buildKey(b.id),
        title: `${b.pipeline} ${b.number} on ${b.branch}`,
        type: b.repo,
        state: (await marks.has(b.repoId, buildMark(bot.id, b.id)))
          ? 'triaged'
          : 'new',
        changedAt: b.finishedAt,
        by: null,
        size: null,
        risk: null,
        ...(notTheTeams(b, team)
          ? { notTeam: true, ...(teamWhy ? { notTeamWhy: teamWhy } : {}) }
          : {}),
      });
    }
    return out;
  };

  /** The open pull requests a pull request bot can be tried on, each under its `prKey`. */
  const prPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, PR_NUMBER);
    const open = (await t.pulls.open(c.project))
      .filter((p) => matches(p.id, p.title))
      .slice(0, 20);
    const staleBefore = new Date(d.now() - STALE_CLAIM_MS).toISOString();
    return Promise.all(
      open.map(async (p) => {
        const versions = await t.pulls
          .versions(c.project, p.repoId, p.id)
          .catch(() => []);
        const version = Math.max(0, ...versions.map((v) => v.id));
        const state = prState(
          await t.marks
            .prMarks(c.project, p.repoId, p.id, bot.id)
            .catch(() => []),
          { botId: bot.id, version },
          staleBefore,
        );
        return {
          id: prKey(p.id),
          ...withRepo(p.keyRepo),
          title: p.title,
          type: p.repo,
          state: state.done
            ? ('triaged' as const)
            : state.claim
              ? ('claimed' as const)
              : state.failures >= PR_FAILURES
                ? ('left' as const)
                : ('new' as const),
          changedAt:
            versions.find((v) => v.id === version)?.createdAt ?? p.createdAt,
          by: p.author,
          size: null,
          risk: null,
        };
      }),
    );
  };

  /** The newest merged pull requests a wiki bot can be tried on, each under its `prKey`. */
  const mergedPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, PR_NUMBER);
    const since = new Date(
      d.now() - WIKI_LIMITS.tryDays * 24 * 60 * 60_000,
    ).toISOString();
    const merged = (await t.pulls.closed(c.project, since))
      .filter((p) => p.merged?.commit && matches(p.id, p.title))
      .slice(0, 20);
    const marks = marksIn(marksOrNone(t), c.project, mergedMarks(bot.id));
    return Promise.all(
      merged.map(async (p) => ({
        id: prKey(p.id),
        ...withRepo(p.keyRepo),
        title: p.title,
        type: p.repo,
        state: (await marks.has(p.repoId, mergedMark(bot.id, p.id)))
          ? ('triaged' as const)
          : ('new' as const),
        changedAt: p.closedAt ?? p.createdAt,
        by: p.author,
        size: null,
        risk: null,
      })),
    );
  };

  /** What a bot can be tried on, by where it starts; one that starts on a work item picks from work items. */
  const picksByStart: Partial<Record<BotBlocks['starts'], typeof prPicks>> = {
    'pull-request': prPicks,
    'merged-pull-request': mergedPicks,
    'failed-build': buildPicks,
  };

  /** The three tags of a bot of the project: its own for a bot made of blocks, Triage's otherwise. */
  const tagsOfBot = async (
    project: string,
    botId: unknown,
  ): Promise<KindTags> => {
    if (typeof botId !== 'string') return BOT_TAGS;
    const { bots, broken } = await pagesOf(project);
    const bot =
      botId === NEW_BOT
        ? await madeBot(project, bots, broken)
        : bots.find((b) => b.id === botId);
    // A run of a bot that has no page (a try of a bot that was being made) is nobody's to act on as Triage.
    if (!bot) throw new Error(BOT_REFUSALS.gone);
    if (bot.kind === 'auditor') throw new Error(BOT_REFUSALS.noItem);
    return kindTags(bot);
  };

  /** Try-agains under way, by project, bot and target. */
  const retrying = new Set<string>();
  /** Why a failed run's target is not to be given back: a newer run has it, or had it. */
  const newerOf = (
    project: string,
    botId: string,
    target: { itemId: number; repo: string | null },
    runs = d.store.runs(project),
  ): string | null =>
    newerRun(runs, { botId, ...target }) ??
    (d.bots()?.waits(project, botId, target) ? NEWER_GOING : null);

  /**
   * Whether a later run of the same bot came to something on the run's item. The store has the newest first. What a
   * draft of the bot said is not the bot's.
   */
  const checkedSince = (project: string, run: BotRun): boolean => {
    const runs = d.store.runs(project);
    return runs
      .slice(
        0,
        runs.findIndex((r) => r.id === run.id),
      )
      .some(
        (r) =>
          r.implement &&
          !r.draft &&
          r.botId === run.botId &&
          jobKey(r) === jobKey(run),
      );
  };

  /**
   * Whether Try again on a run of the Implementer is a person's try: the look would not take what only a person
   * picked, and a try takes no mark off the item, so an answer to its open question is still read (`heldHere`). Not on
   * an item a person started the bot on: that is started again (`bot:retry`), and may build.
   */
  const triesAgain = (
    run: BotRun,
    held: ReadonlySet<string>,
    started: BotRun | undefined,
  ): boolean =>
    run.kind === 'implementer' &&
    (run.try === true || (held.has(jobKey(run)) && !started));

  /** The last run of the bot on this item that a person started there. */
  const startedOn = (
    project: string,
    botId: string,
    target: { itemId: number; repo?: string | null },
  ): BotRun | undefined =>
    d.store
      .runs(project)
      .find(
        (r) =>
          r.wish !== undefined &&
          r.botId === botId &&
          jobKey(r) === jobKey(target),
      );

  /**
   * The practising runs of the Implementer with questions a person can post, newest first and one per item. The newest
   * run has the item, whoever started it; a person's own try is shown where they started it, and one somebody called
   * off is answered.
   */
  const asksOf = (runs: BotRun[]): BotRun[] => {
    const seen = new Set<string>();
    return runs.filter((r) => {
      if (!r.implement || r.draft) return false;
      const key = jobKey(r);
      if (seen.has(key)) return false;
      seen.add(key);
      return wouldAsk(r) && r.shadow === true && r.feedback?.right !== false;
    });
  };

  /** Runs as rows, a failed one with whether a newer run has its target: a list does not hold every run. */
  /** The keeper's record in the project's brain; null without a brain, or when this Shellie cannot read it. */
  const keeperFileOf = async (project: string): Promise<KeeperFile | null> => {
    const brain = d.brainOf(project);
    return brain ? readKeeper(brain.dir).catch(() => null) : null;
  };

  const rowsOf = (
    project: string,
    runs: BotRun[],
    file: KeeperFile | null,
  ): BotRunRow[] => {
    const held = heldHere(d.store.runs(project));
    return runs.map((r) => ({
      ...rowOf(r, file),
      ...(triesAgain(r, held, startedOn(project, r.botId, r))
        ? { byTry: true as const }
        : {}),
      ...(r.outcome === 'failed' &&
      newerOf(project, r.botId, { itemId: r.itemId, repo: r.repo ?? null }) !==
        null
        ? { newer: true as const }
        : {}),
    }));
  };

  /** Takes the bot's marks that keep it off the target and lets this computer look for it again. */
  const giveBack = async (
    project: string,
    target: { itemId: number; repo: string | null },
    botId: unknown,
  ): Promise<void> => {
    const { itemId, repo } = target;
    const c = connectionOf(project);
    const t = trackerOf(project);
    /** This computer forgets that it left the target, in its files and in the scheduler, and looks now. */
    const again = async (): Promise<void> => {
      await d.store.clearItem(project, target);
      d.bots()?.forget(
        project,
        typeof botId === 'string' ? botId : 'triage',
        target,
      );
      d.changed();
      void d
        .bots()
        ?.lookNow(project)
        .catch(() => undefined);
    };
    // A build is tried once across computers; here it is only this computer that forgets it left it. So it is with
    // a part of an audit, which marks nothing anywhere.
    if (isBuildKey(itemId) || isAuditKey(itemId)) {
      return again();
    }
    // A pull request has no tag to take off: the bot's failed marks come off its newest version.
    if (isPrKey(itemId)) {
      if (typeof botId === 'string') {
        // A bot that starts on a merged pull request keeps a mark of its own there, which comes off.
        const forgive =
          (await startOf(project, botId))?.starts === 'merged-pull-request'
            ? forgiveMerged
            : forgivePr;
        await forgive(
          { tracker: t },
          { place: c.project, itemId, repo, botId },
        );
      }
      return again();
    }
    const tags = await tagsOfBot(project, botId);
    const item = await t.items.forBot(c.project, itemId, repo);
    if (item && WORKING_OPS.claimMarks(item.tags).length > 0)
      throw new Error('This item is being built');
    // Without its tag the build could no longer give the item back (`letGo`).
    const isStuckHere = (b: Build) =>
      b.state === 'stuck' && !b.practising && jobKey(b.item) === jobKey(target);
    if (
      tags === IMPLEMENTER_TAGS &&
      item &&
      hasTag(item.tags, IMPLEMENTER_TAGS.failed) &&
      d.builds?.all(project).some(isStuckHere)
    )
      throw new Error(
        'A build on this computer is stuck on this item. Press Try again on the build, or let go of it there.',
      );
    // The Implementer also leaves an item it asked about or found clear: those marks come off with the failed one.
    const fresh =
      item &&
      (tags === IMPLEMENTER_TAGS
        ? withoutCheck(item.tags)
        : tagOps(tags).withoutFailed(item.tags));
    if (item && fresh && fresh.length < item.tags.length) {
      const r = await t.marks.updateItemTags(
        item.id,
        item.rev,
        fresh,
        item.repo,
      );
      if (r === 'moved')
        throw new Error('The item changed just now; try again');
    }
    await again();
  };

  const handlers: OwnHandlers = {
    'bot:get': getView,

    'bot:team': async (project): Promise<BotTeam> => {
      const c = connectionOf(project);
      const t = trackerOf(project);
      const { bots } = await pagesOf(project);
      const mine = runningOf(project);
      const since = d.now() - TEAM_DAYS_MS;
      const first = bots.map((b) => b.since).sort()[0];
      const [recent, candidates] = await Promise.all([
        t.items.recent(c.project, RECENT),
        first ? t.marks.botCandidates(c.project, first) : [],
      ]);
      const waiting = candidates.filter(
        (i) => Date.parse(i.createdDate) <= d.now() - WAITING_AFTER_MS,
      ).length;
      const triagedHere = new Set(
        d.store
          .runs(project)
          .filter(
            (r) =>
              r.outcome === 'posted' && !r.custom && !r.keeper && !r.implement,
          )
          .map((r) => jobKey(r)),
      );
      return {
        claims: recent
          .filter(
            (i) =>
              hasTag(i.tags, BOT_TAGS.claim) &&
              !(
                mine?.kind === 'run' &&
                mine.itemId === i.id &&
                (mine.repo ?? null) === i.repo
              ),
          )
          .map((i) => ({
            itemId: i.id,
            ...withRepo(i.repo),
            title: i.title,
            by: i.changedBy,
            since: i.changedDate,
          })),
        triaged: recent
          .filter(
            (i) =>
              hasTag(i.tags, BOT_TAGS.done) &&
              Date.parse(i.changedDate) >= since,
          )
          .map((i) => ({
            itemId: i.id,
            ...withRepo(i.repo),
            title: i.title,
            by: i.changedBy,
            at: i.changedDate,
            size: sizeOf(i.tags),
            risk: riskOf(i.tags),
            ...(triagedHere.has(jobKey({ itemId: i.id, repo: i.repo }))
              ? { mine: true as const }
              : {}),
          })),
        waiting,
      };
    },

    'bot:teamWeek': async (project) => {
      const c = connectionOf(project);
      // Marked each time it is asked for: this computer may have run since the week was read.
      const marked = (w: ReadWeek): BotTeamWeek => {
        const runs = d.store.runs(project);
        return {
          ...w,
          did: w.did.map(({ target, ...x }) => ({
            ...x,
            ...(isOwnDid({ ...x, target }, runs)
              ? { mine: true as const }
              : {}),
          })),
        };
      };
      const kept = weeks.get(project);
      if (kept && d.now() - Date.parse(kept.readAt) < TEAM_WEEK_KEEP_MS)
        return marked(kept);
      const { bots } = await pagesOf(project);
      const week = await readTeamWeek(trackerOf(project), {
        place: c.project,
        trackerName: trackerName(c),
        bots,
        now: d.now(),
        itemUrl: (id, repo) => urlOf(c, id, repo),
      });
      weeks.set(project, week);
      return marked(week);
    },

    'bot:add': async (project, which = 'triage') => {
      const c = connectionOf(project);
      const ready = typeof which === 'string' ? readyBot(which) : undefined;
      if (!ready) throw new Error(BOT_REFUSALS.kind);
      const { brain, bots, broken } = await pagesOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      // One of each: under its own id, and for Triage and the Brain keeper one per kind.
      if (
        bots.some(
          (b) =>
            b.id === ready.id ||
            (ready.kind !== 'custom' && b.kind === ready.kind),
        ) ||
        broken.some((b) => b.id === ready.id)
      )
        throw new Error(BOT_REFUSALS.exists);
      // Nothing kept for an earlier bot with this id is the new one's, its OK least of all: gone before the page is there.
      await update(project, (s) => withoutBot(s, ready.id));
      const by = writer(c);
      // A bot new to the crew starts in shadow: it posts nothing until someone says Go live. The Security auditor
      // posts nothing ever, and runs on the computer of who added it.
      await saveBot(by, brain.dir, {
        id: ready.id,
        name: ready.name,
        kind: ready.kind,
        since: new Date(d.now()).toISOString(),
        job: ready.job,
        ...(ready.blocks ? { blocks: ready.blocks } : {}),
        ...(ready.kind === 'auditor'
          ? { runner: by.person }
          : { shadow: true }),
      });
      d.afterBrainCommit(brain.id);
      d.changed();
    },

    'bot:remove': async (project, botId) => {
      const c = connectionOf(project);
      if (typeof botId !== 'string' || !BOT_ID.test(botId))
        throw new Error(BOT_REFUSALS.gone);
      let removed = false;
      // Held: no ask about it starts and no draft of it is saved while its page goes.
      const dir = await hold(project, async () => {
        const pages = await pagesOf(project);
        const { brain } = pages;
        if (!brain) throw new Error(BOT_REFUSALS.brain);
        await removeBot(writer(c), brain.dir, botId);
        removed = true;
        // A colleague may have removed it already: then there is nothing to send.
        if (!isGone(pages, botId)) d.afterBrainCommit(brain.id);
        // The OK first: a look that is going cannot start the bot any more. A model test still out changes nothing.
        await update(project, (s) => {
          chosen.set(choiceKey(project, botId), (choiceN += 1));
          return withoutBot(s, botId);
        });
        const a = asks.get(project);
        if (a?.botId === botId) {
          a.abort.abort();
          await a.end({ ok: false, reason: 'stopped', stopped: true });
        }
        await d.drafts
          .update(project, botId, () => null)
          .catch(() => undefined);
        return brain.dir;
      }).finally(async () => {
        // Its page is gone: whatever failed after that, it does not go on here.
        if (removed) await d.bots()?.dropBot(project, botId);
        if (removed) recheck();
        d.changed();
      });
      return {
        expected: (await expectedBots(dir).catch((): string[] => [])).includes(
          botId,
        ),
      };
    },

    'bot:proposal': async (project, id, answer) => {
      const c = connectionOf(project);
      const brain = d.brainOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      const a = (answer ?? {}) as {
        accept?: unknown;
        after?: unknown;
        reason?: unknown;
      };
      const accept = a.accept === true;
      const at = new Date(d.now()).toISOString();
      const result = await answerProposal(writer(c), brain.dir, {
        id: String(id),
        accept,
        at,
        ...(typeof a.after === 'string' ? { after: a.after } : {}),
        ...(typeof a.reason === 'string'
          ? { reason: a.reason.slice(0, 300) }
          : {}),
      });
      // The answer, and an accepted page, go to the colleagues with the brain's next sync.
      if (result === 'ok') {
        d.afterBrainCommit(brain.id);
        // Only an accepted proposal changes a page; a declined one is the keeper's file alone.
        recordRun(d.runs, {
          brainId: brain.id,
          channel: 'keeper',
          outcome: accept ? 'changed' : 'nothing',
          startedAt: at,
          byHand: true,
          counts: accept ? { accepted: 1 } : { declined: 1 },
        });
      }
      d.changed();
      return result;
    },

    'bot:question': async (project, id, answer) => {
      const c = connectionOf(project);
      const brain = d.brainOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      const said =
        answer && 'answer' in answer && typeof answer.answer === 'string'
          ? answer.answer.slice(0, 2000)
          : null;
      const result = await answerQuestion(writer(c), brain.dir, {
        id: String(id),
        at: new Date(d.now()).toISOString(),
        answer: said,
      });
      if (result === 'ok') d.afterBrainCommit(brain.id);
      d.changed();
      return result;
    },

    'bot:saveJob': async (project, botId, job, from) => {
      await botHere(project, botId, false);
      const text = typeof job === 'string' ? job.trim() : '';
      if (text === '') throw new Error(BOT_REFUSALS.emptyJob);
      if (text.length > JOB_MAX) throw new Error('The job is too long');
      await change(project, botId, (bot) => {
        if (bot.job.trim() !== String(from).trim())
          throw new Error(BOT_REFUSALS.newerJob);
        return { ...bot, job: text };
      });
      // Written by hand: whatever draft text was left (one that said what the page said) must not come back over it.
      await d.drafts
        .update(project, botId, (cur) =>
          cur.asks.length > 0 ? { ...cur, text: null, base: null } : null,
        )
        .catch(() => undefined);
      d.changed();
    },

    'bot:test': async (project, model, botId) => {
      connectionOf(project);
      if (typeof model !== 'string' || !isBotModel(model))
        return {
          ok: false,
          message: `${String(model)} is not a model a bot can run with`,
        };
      const n = (choiceN += 1);
      const bot =
        botId === undefined ? null : await botHere(project, botId, true);
      if (lacksPrice(settingsOf(project), bot, model))
        return { ok: false, message: NO_PRICE };
      const failure = await d.testModel(model, project);
      if (failure) return { ok: false, message: failure.message };
      // It answers: whatever switched this model off here is over, for every bot that uses it.
      await d.store.clearModel(project, model);
      const key = choiceKey(project, botId);
      await update(project, (s) => {
        // Decided where the writes are in line, so two answers at once cannot pass each other.
        if ((chosen.get(key) ?? 0) > n) return s;
        chosen.set(key, n);
        return {
          ...s,
          ...(botId === undefined || defaultModelOf(s) === null
            ? { model, testedModel: model }
            : {}),
          ...(botId === undefined
            ? {}
            : { agents: { ...s.agents, [botId]: model } }),
        };
      });
      return { ok: true };
    },

    'bot:second': async (project, botId, model) => {
      connectionOf(project);
      const n = (choiceN += 1);
      const { bots } = await pagesOf(project);
      const bot = bots.find((b) => b.id === botId);
      if (!bot) throw new Error(BOT_REFUSALS.gone);
      if (model !== null) {
        if (bot.kind === 'implementer')
          return { ok: false, message: 'This bot builds with one model' };
        if (typeof model !== 'string' || !isBotModel(model))
          return {
            ok: false,
            message: `${String(model)} is not a model a bot can run with`,
          };
        if (lacksPrice(settingsOf(project), bot, model))
          return { ok: false, message: NO_PRICE };
        const failure = await d.testModel(model, project);
        if (failure) return { ok: false, message: failure.message };
        await d.store.clearModel(project, model);
      }
      const key = `${choiceKey(project, botId)} second`;
      await update(project, (s) => {
        if ((chosen.get(key) ?? 0) > n) return s;
        chosen.set(key, n);
        const { [botId]: _was, ...rest } = s.seconds ?? {};
        return { ...s, seconds: model ? { ...rest, [botId]: model } : rest };
      });
      recheck();
      return { ok: true };
    },

    'bot:swap': async (project, botId) => {
      connectionOf(project);
      const n = (choiceN += 1);
      await botHere(project, botId, false);
      await update(project, (s) => {
        const [first, second] = [botModelOf(s, botId), s.seconds?.[botId]];
        if (!first || !second) return s;
        // A test that is still going must not come over it.
        chosen.set(choiceKey(project, botId), n);
        chosen.set(`${choiceKey(project, botId)} second`, n);
        return {
          ...s,
          agents: { ...s.agents, [botId]: second },
          seconds: { ...s.seconds, [botId]: first },
        };
      });
      recheck();
    },

    'bot:useDefault': async (project, botId) => {
      connectionOf(project);
      const n = (choiceN += 1);
      await botHere(project, botId, true);
      await update(project, (s) => {
        const key = choiceKey(project, botId);
        if ((chosen.get(key) ?? 0) > n) return s;
        chosen.set(key, n);
        const { [botId]: _own, ...agents } = s.agents;
        return { ...s, agents };
      });
    },

    'bot:limitOf': async (project, botId, given) => {
      connectionOf(project);
      const limit = given === null ? null : readDayLimit(given);
      await botHere(project, botId, false);
      if (limit?.kind === 'eur') {
        const s = settingsOf(project);
        if (!pricedIn(s, botId)) throw new Error(BOT_REFUSALS.euro);
        const second = s.seconds?.[botId];
        if (second && !botModelPriced(second))
          throw new Error(BOT_REFUSALS.euroSecond);
      }
      await update(project, (s) => withLimit(s, 'limits', botId, limit));
    },

    'bot:save': async (project, next) => {
      connectionOf(project);
      const saved = BotsSettingsSchema.pick({
        limit: true,
        when: true,
        mainsOnly: true,
      }).parse(next);
      // Only when it turns to euros: a limit that is in euros already can be lowered whatever the bots run with.
      if (
        saved.limit.kind === 'eur' &&
        settingsOf(project).limit.kind !== 'eur'
      ) {
        const { bots } = await pagesOf(project);
        if (!allPriced(settingsOf(project), bots, d.installId))
          throw new Error(BOT_REFUSALS.euros);
      }
      return update(project, (s) => ({
        ...s,
        limit: saved.limit,
        when: saved.when,
        mainsOnly: saved.mainsOnly,
      }));
    },

    'bot:computerLimit': async (given) => {
      const limit = readDayLimit(given);
      if (!d.saveComputerLimit)
        throw new Error('This computer’s limit cannot be saved here');
      await d.saveComputerLimit(limit);
      d.changed();
      return computerLimitOf(d.settings.get().bots);
    },

    'bot:switchOn': async (project, seen) => {
      const c = connectionOf(project);
      if (typeof seen !== 'object' || seen === null || Array.isArray(seen))
        throw new Error(BOT_REFUSALS.tick);
      const { brain, bots } = await pagesOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      if (bots.length === 0) throw new Error(BOT_REFUSALS.none);
      const cur = settingsOf(project);
      // The OK is for each bot as the page showed it: one that changed since (a brain sync between reading and
      // allowing), or is gone, stops all of it before anything is written, so no other bot starts again unasked.
      for (const id of Object.keys(seen)) {
        const bot = bots.find((b) => b.id === id);
        if (!bot) throw new Error(BOT_REFUSALS.gone);
        if (seen[id] !== botSeen(bot, botModelOf(cur, id)))
          throw new Error(BOT_REFUSALS.changed);
      }
      const shown = bots.filter(
        (b) => !cur.off.includes(b.id) && Object.hasOwn(seen, b.id),
      );
      if (shown.some((b) => botModelOf(cur, b.id) === null))
        throw new Error(BOT_REFUSALS.model);
      await setRunner(
        writer(c),
        brain.dir,
        true,
        new Date(d.now()).toISOString(),
      );
      d.afterBrainCommit(brain.id);
      await d.store.clearOff(project);
      const place = botsPlace(c);
      const next = await update(project, (s) => {
        // An earlier OK stays, unless it was given for another project than the connection points at now.
        const same = okIsFor(s, place);
        return {
          ...s,
          enabled: true,
          paused: false,
          onFor: place,
          accepted: {
            ...(same ? s.accepted : {}),
            ...Object.fromEntries(
              shown.map((b) => [b.id, botGrant(b, botModelOf(cur, b.id))]),
            ),
          },
          acceptedSince: {
            ...(same ? s.acceptedSince : {}),
            ...Object.fromEntries(shown.map((b) => [b.id, b.since])),
          },
        };
      });
      recheck();
      void d
        .bots()
        ?.lookNow(project)
        .catch(() => undefined);
      return next;
    },

    'bot:accept': async (project, botId, seen) => {
      connectionOf(project);
      if (typeof seen !== 'string') throw new Error(BOT_REFUSALS.tick);
      const { bots } = await pagesOf(project);
      const bot = bots.find((b) => b.id === botId);
      if (!bot) throw new Error(BOT_REFUSALS.gone);
      const model = botModelOf(settingsOf(project), bot.id);
      if (seen !== botSeen(bot, model)) throw new Error(BOT_REFUSALS.changed);
      const next = await update(project, (s) => ({
        ...s,
        accepted: { ...s.accepted, [bot.id]: botGrant(bot, model) },
        acceptedSince: { ...s.acceptedSince, [bot.id]: bot.since },
      }));
      recheck();
      return next;
    },

    'bot:switchOff': async (project) => {
      const c = connectionOf(project);
      const next = await update(project, (s) => ({ ...s, enabled: false }));
      recheck();
      const now = d.bots()?.running() ?? null;
      if (now?.project === project) await d.bots()?.stopRun('pause');
      // The courtesy list: best effort, the brain may be gone.
      const brain = d.brainOf(project);
      if (brain) {
        try {
          await setRunner(
            writer(c),
            brain.dir,
            false,
            new Date(d.now()).toISOString(),
          );
          d.afterBrainCommit(brain.id);
        } catch (e) {
          console.error('[bots] this computer stays on the runners list', e);
        }
      }
      d.changed();
      return next;
    },

    'bot:pause': async (project, paused) => {
      connectionOf(project);
      const next = await update(project, (s) => ({
        ...s,
        paused: paused === true,
      }));
      recheck();
      return next;
    },

    'bot:teamPause': async (project, pause) => {
      const c = connectionOf(project);
      const brain = d.brainOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      const reason =
        pause && typeof pause.reason === 'string' ? pause.reason : null;
      await setTeamPause(
        writer(c),
        brain.dir,
        pause ? { at: new Date(d.now()).toISOString(), reason } : null,
      );
      // A shared brain sends the commit by itself once its git writes are quiet; colleagues have it at their next pull.
      d.afterBrainCommit(brain.id);
      recheck();
      // This computer's own run stops now; a try by the person goes on.
      if (pause && runningOf(project)?.kind === 'run')
        await d.bots()?.stopRun('pause');
      d.changed();
    },

    'bot:shadow': async (project, botId, shadow) => {
      // Nothing it may do changes (`botGrant` leaves shadow out), so nobody ticks again.
      await change(project, botId, ({ shadow: _was, ...live }) => {
        if (live.kind === 'auditor') throw new Error(BOT_REFUSALS.noPractice);
        return shadow === true ? { ...live, shadow: true } : live;
      });
      recheck();
      if (shadow !== true) return;
      // Its live run here would still post. A practice run posts nothing, and a try is the person's own.
      const now = runningOf(project);
      const going = d.bots()?.running();
      if (now?.kind === 'run' && now.botId === botId && !going?.practice)
        await d.bots()?.dropBot(project, botId);
    },

    'bot:botOff': async (project, botId, off) => {
      connectionOf(project);
      const next = await update(project, (s) => ({
        ...s,
        off:
          off === true
            ? [...new Set([...s.off, botId])]
            : s.off.filter((id) => id !== botId),
      }));
      recheck();
      // Its run stops too; a try is the person's own and goes on.
      const now = runningOf(project);
      if (off === true && now?.kind === 'run' && now.botId === botId)
        await d.bots()?.dropBot(project, botId);
      return next;
    },

    'bot:items': async (project, query, botId) => {
      const c = connectionOf(project);
      const t = trackerOf(project);
      // A bot that starts on something other than a work item picks from its own list; the others from work items.
      const start = await startOf(project, botId);
      const picks = start && picksByStart[start.starts];
      if (start && picks) return picks(c, t, start.bot, query);
      const tags = await tagsOfBot(project, botId);
      const pick = (i: BotItem) => pickOf(i, tags);
      const q = (typeof query === 'string' ? query : '').trim().toLowerCase();
      const recent = await t.items.recent(c.project, RECENT);
      // `12`, `#12`, and on GitHub `repo#12`: an issue's number counts in its repository.
      const number = /^(?:([\w.-]+)#|#)?(\d{1,9})$/.exec(q);
      if (number) {
        const id = Number(number[2]);
        const repo = number[1] ?? null;
        const same = recent.filter(
          (i) =>
            i.id === id &&
            (repo === null || i.repo?.toLowerCase() === repo.toLowerCase()),
        );
        if (same.length > 0) return same.map(pick);
        const read = (r: string | null) =>
          t.items.forBot(c.project, id, r).catch(() => null);
        // Not among the recent ones: Azure DevOps reads it by its number, GitHub in each repository of the project.
        const found =
          c.provider === 'github'
            ? await Promise.all(
                (repo !== null
                  ? [repo]
                  : (await t.repos.list(c.project).catch(() => [])).map(
                      (r) => r.name,
                    )
                ).map(read),
              )
            : [await read(null)];
        return found.flatMap((i) => (i ? [pick(i)] : []));
      }
      const words = q.split(/\s+/).filter(Boolean);
      return recent
        .filter((i) => {
          const title = i.title.toLowerCase();
          return words.every((w) => title.includes(w));
        })
        .slice(0, 30)
        .map(pick);
    },

    'bot:ask': async (project, botId, askText, quoteText, briefed) => {
      const c = connectionOf(project);
      const brief = briefed === true;
      if (brief && botId !== NEW_BOT)
        throw new Error('Only a new bot is filled in from a brief');
      askModel(project, botId);
      const ask = typeof askText === 'string' ? askText.trim() : '';
      if (ask === '')
        throw new Error(
          brief
            ? 'Type what the bot should do first'
            : 'Type what should change first',
        );
      if (ask.length > BOT_ASK_MAX)
        throw new Error(
          brief ? 'The brief is too long' : 'The ask is too long',
        );
      const quote =
        (typeof quoteText === 'string'
          ? quoteText.trim().slice(0, BOT_QUOTE_MAX)
          : '') || null;
      if (asks.has(project)) throw new Error(BOT_REFUSALS.asking);
      // Held from here to the moment the ask has its place: a second ask, an Undo or a save cannot slip in between.
      await hold(project, async () => {
        const { brain, bots } = await pagesOf(project);
        if (!brain) throw new Error(BOT_REFUSALS.brain);
        const bot = botOf(bots, botId);
        if (!bot) throw new Error(BOT_REFUSALS.gone);
        const b = scheduler();
        const draft = fitted(await d.drafts.get(project, botId), bot);
        const page = textOf(bot);
        // The ask is about the bot as the person sees it: their draft when there is one. A brief is its job, also
        // when the last keys were not kept yet, so Undo brings back what was typed.
        const now = brief
          ? { ...(draft.text ?? page), job: ask }
          : (draft.text ?? page);
        if (brief) {
          // The agent keeps a typed name as it is, so it must pass the rules a name the agent gives passes.
          const typed = now.name.replace(/\s+/g, ' ').trim();
          if (typed.length > BOT_NAME_MAX)
            throw new Error('The name is too long. Make it shorter first.');
          if (typed !== '')
            nameFree(bots, NEW_BOT, typed, 'Choose another name first.');
        }
        const abort = new AbortController();
        const state: Asking = {
          botId,
          ask,
          quote,
          startedAt: d.now(),
          waits: b.busy(),
          abort,
          // Stopped while it waited: the turn that comes later has nothing left to say.
          end: (end) => (ending ??= finish(end)),
        };
        let ending: Promise<void> | null = null;
        const finish = async (end: AskEnd): Promise<void> => {
          const stopped = 'stopped' in end;
          const changed = end.ok && end.kind === 'changed' ? end.text : null;
          const row: BotAskRow = {
            id: `${d.now().toString(36)}-${(askN += 1).toString(36)}`,
            at: new Date(d.now()).toISOString(),
            ask,
            quote,
            outcome: end.ok ? end.kind : stopped ? 'stopped' : 'failed',
            note: end.ok ? end.note : stopped ? '' : end.reason,
            ...(changed ? { before: now, after: changed } : {}),
            tookMs: state.waits ? null : Math.max(0, d.now() - state.startedAt),
          };
          await d.drafts
            .update(project, botId, (cur) => {
              if (!changed) return { ...cur, asks: [...cur.asks, row] };
              // The draft begins on the page as it was when the ask was made.
              const base = cur.text ? cur.base : page;
              // Asked back to what the page says: there is no draft any more.
              const back = base !== null && sameText(changed, base);
              return {
                text: back ? null : changed,
                base: back ? null : base,
                // What was taken back before stood on another text than this change leaves.
                asks: [...spend(cur.asks), row],
              };
            })
            .catch(() => undefined);
          // Over only now: a view asked for in between would say so and still show the draft from before.
          asks.delete(project);
          d.changed();
        };
        asks.set(project, state);
        d.changed();
        void b
          .alone(project, abort, async () => {
            if (abort.signal.aborted) return;
            state.waits = false;
            state.startedAt = d.now();
            d.changed();
            // As it is now: the ask may have waited for a run, and that run may have switched the model off.
            const model = askModel(project, botId);
            const held = b.holdOfBot(project, { id: botId });
            if (held.hold === 'agent-off' || held.hold === 'model-gone')
              throw new Error(held.reason ?? BOT_REFUSALS.model);
            await state.end(
              await askBot(
                {
                  call: b.askCall(project),
                  root: path.join(d.botsDir, project, 'ask'),
                },
                {
                  // A bot that is being made has no id yet: its blocks are checked under one that any bot may have.
                  id: bot.id === NEW_BOT ? 'new-bot' : bot.id,
                  blocks: now.blocks ?? blocksOf(bot),
                  custom: bot.kind === 'custom',
                  make: bot.id === NEW_BOT && (brief || now.job === ''),
                  brief,
                  taken: bots.filter((o) => o.id !== bot.id).map((o) => o.name),
                  now,
                  ask,
                  quote,
                  earlier: draft.asks,
                  // The Security auditor's are named after the parts of its plan: a job written from them would tell
                  // the team.
                  runs: bot.kind === 'auditor' ? [] : runsFor(project, botId),
                  trackerName: trackerName(c),
                  model,
                  signal: abort.signal,
                },
              ),
            );
          })
          .catch((e: unknown) =>
            state.end({
              ok: false,
              reason: e instanceof Error ? e.message : String(e),
            }),
          );
      });
    },

    'bot:pastTest': async (project, botId, again) => {
      connectionOf(project);
      const bot = (await pagesOf(project)).bots.find((b) => b.id === botId);
      if (!bot) throw new Error(BOT_REFUSALS.gone);
      if (bot.kind !== 'implementer')
        throw new Error(
          'Only a bot that builds can be tested on finished items',
        );
      const model = askModel(project, botId);
      const held = scheduler().holdOfBot(project, { id: botId });
      if (held.hold === 'agent-off' || held.hold === 'model-gone')
        throw new Error(held.reason ?? BOT_REFUSALS.model);
      await scheduler().past.start(project, {
        bot,
        model,
        again: again === true,
      });
    },
    'bot:pastStop': async (project) => d.bots()?.past.stop(project),

    'bot:askStop': async (project) => {
      const a = asks.get(project);
      if (!a) return;
      a.abort.abort();
      // A waiting ask has no run to end: it is over now.
      if (a.waits) await a.end({ ok: false, reason: 'stopped', stopped: true });
    },

    'bot:askUndo': (project, botId) =>
      changeDraft(project, botId, (cur) => {
        const at = undoAt(cur.asks);
        if (at === -1) return cur;
        const before = cur.asks[at].before ?? null;
        // Back on the page the draft began on: there is no draft any more.
        const back =
          before === null || (cur.base !== null && sameText(before, cur.base));
        return {
          text: back ? null : before,
          base: back ? null : cur.base,
          asks: cur.asks.map((a, i) => (i === at ? { ...a, undone: true } : a)),
        };
      }),

    'bot:askRedo': (project, botId) =>
      changeDraft(project, botId, (cur) => {
        const at = redoAt(cur.asks);
        const row = cur.asks[at];
        if (at === -1 || !row.after) return cur;
        return {
          text: row.after,
          // The draft begins again on what this change was made from.
          base: cur.text ? cur.base : (row.before ?? null),
          asks: cur.asks.map((a, i) => {
            if (i !== at) return a;
            const { undone: _, ...rest } = a;
            return rest;
          }),
        };
      }),

    'bot:draftEdit': async (project, botId, raw) => {
      connectionOf(project);
      const parsed = EditedTextSchema.safeParse(raw);
      if (!parsed.success) throw new Error('This cannot be kept as a bot');
      if (asks.get(project)?.botId === botId)
        throw new Error(BOT_REFUSALS.asking);
      await hold(project, async () => {
        const { brain, bots } = await pagesOf(project);
        if (!brain) throw new Error(BOT_REFUSALS.brain);
        const bot = botOf(bots, botId);
        if (!bot) throw new Error(BOT_REFUSALS.gone);
        // Triage's and the Brain keeper's parts are Shellie's: only a bot made of blocks has a form.
        if (bot.kind !== 'custom') throw new Error(BOT_REFUSALS.fixed);
        const page = textOf(bot);
        // The face is the form's too: a person changes it there, and saving writes it.
        const edited: BotText = {
          name: parsed.data.name.replace(/\s+/g, ' ').slice(0, BOT_NAME_MAX),
          job: parsed.data.job.replaceAll('\r\n', '\n'),
          blocks: parsed.data.blocks ?? blocksOf(bot),
        };
        await d.drafts.update(project, botId, (cur0) => {
          const cur = fitted(cur0, bot);
          const now = cur.text ?? page;
          if (sameText(edited, now)) return cur0;
          const base = cur.text ? cur.base : page;
          // Edited back to what the page says: there is no draft any more.
          const back = base !== null && sameText(edited, base);
          const last = cur.asks.at(-1);
          // Typing is one change, not one per letter: the edit before this one, still standing, grows with it.
          const grows = !!last && !!last.hand && standing(last);
          const row: BotAskRow = grows
            ? { ...last, at: new Date(d.now()).toISOString(), after: edited }
            : {
                id: `${d.now().toString(36)}-${(askN += 1).toString(36)}`,
                at: new Date(d.now()).toISOString(),
                ask: HAND_EDIT,
                quote: null,
                outcome: 'changed',
                note: '',
                hand: true,
                before: now,
                after: edited,
                tookMs: null,
              };
          return {
            text: back ? null : edited,
            base: back ? null : base,
            asks: grows
              ? [...cur.asks.slice(0, -1), row]
              : [...spend(cur.asks), row],
          };
        });
        d.changed();
      });
    },

    'bot:draftSave': async (project, botId) => {
      if (asks.get(project)?.botId === botId)
        throw new Error(BOT_REFUSALS.asking);
      // Held until the rows are marked: an Undo that lands while the page is written would be lost on the team.
      await hold(project, async () => {
        const draft = await d.drafts.get(project, botId);
        await change(project, botId, (bot, bots) => {
          const { text, base } = fitted(draft, bot);
          if (!text) throw new Error(BOT_REFUSALS.noDraft);
          // Each part as a colleague made it, unless the draft changed it: what the page marked is what is written.
          const saved = savedText(base, text, textOf(bot));
          const name = saved.name.replace(/\s+/g, ' ').trim();
          const job = saved.job.trim();
          if (name === '' || job === '') throw new Error(BOT_REFUSALS.emptyJob);
          if (job.length > JOB_MAX) throw new Error('The job is too long');
          nameFree(bots, bot.id, name);
          let blocks = bot.blocks;
          if (bot.kind === 'custom' && saved.blocks) {
            const page = blocksOf(bot);
            const grant = (b: BotBlocks) =>
              botGrant({ kind: 'custom', blocks: b });
            if (grant(saved.blocks) === grant(page))
              blocks = { ...page, creature: saved.blocks.creature };
            else {
              // Checked once more: this is the page every colleague's computer will run.
              const checked = checkBlocks(bot.id, saved.blocks);
              if (!checked.ok) throw new Error(checked.why);
              blocks = { ...checked.blocks, creature: saved.blocks.creature };
            }
          }
          // Live or practising, and since when it looks, are not the draft's to change.
          return { ...bot, name, job, ...(blocks ? { blocks } : {}) };
        });
        // What the team has cannot be taken back from here.
        await d.drafts.update(project, botId, (cur) => ({
          text: null,
          base: null,
          asks: cur.asks.map((a) => ({ ...a, saved: true })),
        }));
        d.changed();
      });
    },

    'bot:addMade': async (project) => {
      const c = connectionOf(project);
      if (asks.get(project)?.botId === NEW_BOT)
        throw new Error(BOT_REFUSALS.asking);
      return hold(project, async () => {
        const { brain, bots, broken } = await pagesOf(project);
        if (!brain) throw new Error(BOT_REFUSALS.brain);
        const bot = await madeBot(project, bots, broken);
        if (!bot) throw new Error(BOT_REFUSALS.noDraft);
        const name = bot.name.replace(/\s+/g, ' ').trim();
        const job = bot.job.trim();
        if (name === '' || job === '') throw new Error(BOT_REFUSALS.emptyJob);
        if (job.length > JOB_MAX) throw new Error('The job is too long');
        // A bot's comments are known by its name: two bots with one name would take each other's for their own.
        nameFree(bots, bot.id, name);
        // The face was picked when the first ask was made: the crew may have taken it since.
        const faces = bots.map((b) => blocksOf(b).creature);
        const drafted = bot.blocks ?? starterBlocks(faces);
        const blocks = faces.includes(drafted.creature)
          ? { ...drafted, creature: starterBlocks(faces).creature }
          : drafted;
        // Checked once more, under the id it gets: this is the page every colleague's computer will run.
        const checked = checkBlocks(bot.id, blocks);
        if (!checked.ok) throw new Error(checked.why);
        // Nothing of an earlier bot with this id is the new one's, its OK least of all: gone before the page is there.
        await update(project, (s) => withoutBot(s, bot.id));
        await saveBot(writer(c), brain.dir, {
          ...bot,
          name,
          job,
          blocks: checked.blocks,
          // Made here, new to the crew: it starts in shadow like a ready-made one.
          shadow: true,
        });
        d.afterBrainCommit(brain.id);
        await d.drafts.update(project, NEW_BOT, () => null);
        // The model picked while making it is the bot's.
        await update(project, (s) => {
          chosen.set(choiceKey(project, NEW_BOT), (choiceN += 1));
          return moveAgent(s, NEW_BOT, bot.id);
        });
        return bot.id;
      });
    },

    'bot:draftDrop': async (project, botId) => {
      await changeDraft(project, botId, (cur) => {
        // The asks of the draft go with it; what led to the team's page stays as its history.
        const asked = cur.asks.filter((a) => a.saved);
        return asked.length > 0
          ? { text: null, base: null, asks: asked }
          : null;
      });
      // The bot that was being made is no more: the next one starts without its model.
      if (botId === NEW_BOT)
        await update(project, (s) => {
          chosen.set(choiceKey(project, NEW_BOT), (choiceN += 1));
          return withoutBot(s, NEW_BOT);
        });
    },

    'bot:try': async (project, botId, itemId, withDraft, repoOf) => {
      connectionOf(project);
      const repo = typeof repoOf === 'string' && repoOf !== '' ? repoOf : null;
      if (botModelOf(settingsOf(project), botId) === null)
        throw new Error(BOT_REFUSALS.model);
      const { brain, bots, broken } = await pagesOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.brain);
      // A bot that is being made is tried as its draft, under the id it would get.
      const made =
        botId === NEW_BOT ? await madeBot(project, bots, broken) : undefined;
      const bot = made ?? bots.find((b) => b.id === botId);
      if (!bot)
        throw new Error(
          made === null ? BOT_REFUSALS.noDraft : BOT_REFUSALS.gone,
        );
      if (bot.kind === 'auditor') throw new Error(BOT_REFUSALS.noItem);
      if (tries.has(project))
        throw new Error('A try is already going or waiting');
      const draft = made
        ? textOf(made)
        : withDraft
          ? fitted(await d.drafts.get(project, botId), bot).text
          : undefined;
      if (draft === null) throw new Error(BOT_REFUSALS.noDraft);
      if (draft && draft.job.trim() === '')
        throw new Error(BOT_REFUSALS.emptyJob);
      // What runs is checked like a page, also when it is only this computer's draft.
      if (draft?.blocks) {
        const checked = checkBlocks(bot.id, draft.blocks);
        if (!checked.ok) throw new Error(checked.why);
      }
      const b = scheduler();
      const queued = b.running() !== null;
      tries.set(project, { itemId, repo, botId });
      tried.delete(project);
      d.changed();
      void b
        .tryItem(project, bot.id, itemId, draft, made ?? undefined, repo)
        .then(
          (r) => ({
            runId: r.runId,
            reason:
              r.outcome === 'tried'
                ? null
                : 'reason' in r && r.reason
                  ? r.reason
                  : r.outcome === 'stopped'
                    ? 'Stopped'
                    : 'The try did not finish',
          }),
          (e: unknown) => ({
            runId: null,
            reason: e instanceof Error ? e.message : String(e),
          }),
        )
        .then((end) => {
          tries.delete(project);
          tried.set(project, { itemId, ...withRepo(repo), ...end });
          d.changed();
        });
      return { queued };
    },

    'bot:stop': async (project) => {
      const b = d.bots();
      if (b?.running()?.project === project) await b.stopRun();
    },

    'bot:runs': async (project, botId, o) => {
      connectionOf(project);
      const skip = Number.isSafeInteger(o?.skip) && o.skip > 0 ? o.skip : 0;
      const runs = d.store.runs(project).filter(
        (r) =>
          r.botId === botId &&
          // As the figures count failures: a person's failed try is not one of the bot's.
          (o?.failed !== true || (r.outcome === 'failed' && !isTry(r))),
      );
      return {
        rows: rowsOf(
          project,
          runs.slice(skip, skip + RUNS_SHOWN),
          await keeperFileOf(project),
        ),
        more: runs.length > skip + RUNS_SHOWN,
      };
    },

    'bot:run': async (project, runId) => {
      const c = connectionOf(project);
      const kept = d.store.run(project, runId);
      const run = kept ?? builds.runOf(project, runId);
      if (!run) return null;
      const { bots } = await pagesOf(project);
      const build = run.implement ? builds.ofRun(project, runId) : null;
      const newer =
        run.outcome === 'failed'
          ? newerOf(project, run.botId, {
              itemId: run.itemId,
              repo: run.repo ?? null,
            })
          : run.implement && checkedSince(project, run)
            ? NEWER_CHECKED
            : null;
      const askedBefore =
        run.implement !== undefined &&
        postedHere(
          d.store.runs(project).filter((r) => r.startedAt < run.startedAt),
        ).has(jobKey(run));
      const failures =
        run.kind === 'implementer' &&
        run.outcome === 'failed' &&
        !isTry(run) &&
        !run.shadow
          ? (d.store.itemFailures(project, {
              itemId: run.itemId,
              repo: run.repo ?? null,
            })?.count ?? 0)
          : 0;
      return {
        ...(newer ? { newer } : {}),
        ...(triesAgain(
          run,
          heldHere(d.store.runs(project)),
          startedOn(project, run.botId, run),
        )
          ? { byTry: true }
          : {}),
        ...(failures > 0
          ? { next: failures >= ITEM_FAILURES ? 'left' : 'once-more' }
          : {}),
        ...(askedBefore ? { askedBefore } : {}),
        run: detailOf(
          run,
          steps.get(run.id)?.read ?? [],
          await keeperFileOf(project),
        ),
        ...(build ? { build } : {}),
        bot: bots.find((b) => b.id === run.botId) ?? null,
        itemUrl: run.pr
          ? run.pr.url
          : run.wiki
            ? run.wiki.pr.url
            : urlOf(c, run.itemId, run.repo),
      };
    },

    'bot:log': async (project, runId) =>
      (await d.bots()?.runLog(project, runId)) ?? {
        log: null,
        truncated: false,
        output: null,
        outFiles: [],
      },

    'bot:teamRun': async (project, itemId, repoOf) => {
      const c = connectionOf(project);
      const t = trackerOf(project);
      const repo = typeof repoOf === 'string' && repoOf !== '' ? repoOf : null;
      const item = await t.items.forBot(c.project, itemId, repo);
      if (!item)
        throw new Error(
          c.provider === 'github'
            ? 'The issue is gone'
            : 'The work item is gone',
        );
      const comments = await t.items.comments(
        botItemKey(c.project, repo, itemId),
        {
          strict: true,
        },
      );
      const found = [...comments]
        .reverse()
        .find((x) => isTriageComment(x.text));
      return {
        itemId,
        ...withRepo(repo),
        title: item.title,
        comment: found?.text ?? null,
        by: found?.author ?? null,
        at: found?.createdDate ?? null,
        tags: item.tags,
        ...(item.closedDate !== null ? { closed: true as const } : {}),
        itemUrl: urlOf(c, itemId, repo),
      };
    },

    'bot:postTry': async (project, runId) => {
      connectionOf(project);
      const r = await scheduler().postTry(project, runId);
      d.changed();
      return r;
    },

    'bot:fix': async (project, runId, what) => {
      connectionOf(project);
      if (what !== 'push' && what !== 'open' && what !== 'discard')
        throw new Error('Not something to do with a fix');
      const r = await scheduler().fixAct(project, runId, what);
      d.changed();
      return r;
    },

    'bot:dropTry': async (project, runId) => {
      // A try's fix is a commit kept in the clone: it goes with the try.
      const dropped = d.store.run(project, runId);
      const fix = dropped?.outcome === 'tried' ? dropped.fix : undefined;
      if (fix?.commit && (fix.state === 'waiting' || fix.state === 'stale'))
        await scheduler().fixAct(project, runId, 'discard');
      await d.store.dropTry(project, runId);
      if (tried.get(project)?.runId === runId) tried.delete(project);
      d.changed();
    },

    'bot:feedback': async (project, runId, right, note) => {
      const run = d.store.run(project, runId);
      if (!run) throw new Error('That run is not kept any more');
      await d.store.setFeedback(project, runId, {
        right: right === true,
        note: (typeof note === 'string' ? note : '').trim().slice(0, 2000),
      });
      d.changed();
    },

    'bot:retry': async (project, itemId, botId, repoOf) => {
      // A build's number is one of the whole project's.
      const repo =
        typeof repoOf === 'string' && repoOf !== '' && !isBuildKey(itemId)
          ? repoOf
          : null;
      const target = { itemId, repo };
      const bot = typeof botId === 'string' ? botId : 'triage';
      // An old row: what it failed on is another run's by now, and its mark is that run's.
      const newer = newerOf(
        project,
        bot,
        target,
        // What an Implementer's check came to is not final: a person may have it looked at afresh.
        d.store
          .runs(project)
          .filter((r) => !(r.outcome === 'posted' && r.implement)),
      );
      if (newer) throw new Error(newer);
      const key = `${project}:${bot}:${jobKey(target)}`;
      // A second click, before the first took the marks off.
      if (retrying.has(key)) throw new Error(NEWER_GOING);
      retrying.add(key);
      try {
        // A person started it there, and the bot's own look may never take it.
        const started = startedOn(project, bot, target);
        if (started) {
          await d.store.clearItem(project, target);
          const r = await starts.handlers['bot:start'](project, bot, {
            ...target,
            title: started.itemTitle,
          });
          if (!r.ok) throw new Error(r.reason);
          return;
        }
        await giveBack(project, target, botId);
      } finally {
        retrying.delete(key);
      }
    },
  };

  const starts = createStartHandlers({
    store: d.store,
    bots: d.bots,
    projects: () => Object.keys(d.settings.get().bots.projects),
    connectionOf,
    onItems: d.onItems,
  });

  const audit = createAuditHandlers({
    bots: scheduler,
    tracker: (project) => ({
      ...trackerOf(project),
      place: connectionOf(project).project,
    }),
    trackerRepo: (project, repo) => {
      const own = (d.repos?.() ?? []).filter((r) => r.connectionId === project);
      const at = namedRepos(own).find((r) => r.name === repo)?.path;
      return (at && githubRepoName(at)) || repo;
    },
    installId: d.installId,
    botsOf: async (project) => {
      connectionOf(project);
      return (await pagesOf(project)).bots;
    },
    writer: (project) => writer(connectionOf(project)),
    brainOf: d.brainOf,
    afterBrainCommit: d.afterBrainCommit,
    changePage: change,
    forgetAnswer: (project, botId) =>
      update(project, (s) => {
        const { [botId]: _ok, ...accepted } = s.accepted;
        const { [botId]: _since, ...acceptedSince } = s.acceptedSince;
        const off = s.off.filter((id) => id !== botId);
        return { ...s, accepted, acceptedSince, off };
      }),
    changed: d.changed,
    now: d.now,
  });

  return {
    handlers: {
      ...handlers,
      ...audit,
      ...builds.handlers,
      ...starts.handlers,
      'bot:work': async () => named(await builds.handlers['bot:work']()),
    },
    buildLive: builds.live,
    buildsChanged: () => {
      builds.changed();
      starts.changed();
    },
    line(project, runId, line) {
      const s = stepOf(line);
      if (!s) return;
      const cur = steps.get(runId) ?? { project, step: '', read: [] };
      if (s.read && !cur.read.includes(s.read)) cur.read.push(s.read);
      const moved = cur.step !== s.step;
      cur.step = s.step;
      steps.set(runId, cur);
      if (moved) d.progress({ project, runId, step: s.step });
    },
  };
}

const BOT_CHANNELS = [
  'bot:get',
  'bot:team',
  'bot:teamWeek',
  'bot:add',
  'bot:remove',
  'bot:proposal',
  'bot:question',
  'bot:saveJob',
  'bot:test',
  'bot:second',
  'bot:swap',
  'bot:useDefault',
  'bot:limitOf',
  'bot:save',
  'bot:computerLimit',
  'bot:switchOn',
  'bot:accept',
  'bot:switchOff',
  'bot:pause',
  'bot:teamPause',
  'bot:shadow',
  'bot:botOff',
  'bot:items',
  'bot:try',
  'bot:ask',
  'bot:askStop',
  'bot:pastTest',
  'bot:pastStop',
  'bot:askUndo',
  'bot:askRedo',
  'bot:draftEdit',
  'bot:draftSave',
  'bot:addMade',
  'bot:draftDrop',
  'bot:stop',
  'bot:runs',
  'bot:run',
  'bot:log',
  'bot:teamRun',
  'bot:postTry',
  'bot:fix',
  'bot:dropTry',
  'bot:feedback',
  'bot:retry',
] as const satisfies readonly (keyof OwnHandlers)[];

/** The handlers when bots are not wired (tests that do not care): every call fails. */
export function noBotHandlers(): BotHandlers {
  const no = async (): Promise<never> => {
    throw new Error('Bots are not available');
  };
  return Object.fromEntries(
    [
      ...BOT_CHANNELS,
      ...BUILD_CHANNELS,
      ...START_CHANNELS,
      ...AUDIT_CHANNELS,
    ].map((c) => [c, no]),
  ) as unknown as BotHandlers;
}
