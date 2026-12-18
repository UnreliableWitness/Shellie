import type { BotWait } from '../../shared/botView';
import {
  blocksOf,
  botsOf,
  unrecordedSince,
  waitingForTick,
  type BotBlocks,
  type BotPage,
  type BotsAll,
  type BotsSettings,
} from '../../shared/bots';
import { SHADOW_PER_DAY } from '../../shared/bots';
import { BOT_TAGS, customTags } from '../../shared/botTags';
import { jobKey, withRepo, type BotFound } from '../../shared/botTracker';
import type { MarksPart } from '../trackers/Tracker';
import type { BotStore } from './BotStore';
import type { BotPages } from './pages';
import { WRONG_MODEL, type BotJob, type BotResult } from './run/driver';
import { STALE_CLAIM_MS } from './run/itemLock';

/**
 * When bots run on this computer. Every minute it asks, per project, whether a bot may start (`nextStep`), looks in
 * Azure DevOps at most every five minutes, and runs one item. One run at a time for the whole computer; projects
 * take turns. Nothing here knows how a triage is done (`triage.ts`); nothing there knows when.
 */
export const TICK_MS = 60_000;
export const LOOK_MS = 5 * 60_000;
export { STALE_CLAIM_MS };
/** How long this computer leaves an item it failed on, or that the person stopped. */
export const ITEM_SKIP_MS = 60 * 60_000;
export const SETUP_BACKOFF_AFTER = 2;
export const SETUP_BACKOFF_MS = 60 * 60_000;

export type { BotWait };

export type BotFacts = {
  settings: BotsSettings;
  setup: { failures: number; lastAt: string | null; off: string | null };
  /** A colleague paused the bots for the whole team (the brain's pause file). */
  teamPaused?: boolean;
  hasBrain: boolean;
  /** The bot pages of the brain that could be read. */
  bots: BotPage[];
  /** OpenCode still lists the chosen model. */
  modelKnown: boolean;
  hasRoom: boolean;
  /** This computer's limit for all projects is not reached (true when left out). */
  computerHasRoom?: boolean;
  agentWorking: boolean;
  onBattery: boolean;
  dreamRunning: boolean;
  botRunning: boolean;
  now: number;
};

/** The bots that may run now, in the brain's order; or why none may. */
export function nextStep(f: BotFacts): { run: BotPage[] } | { wait: BotWait } {
  const s = f.settings;
  if (!s.enabled) return { wait: 'off' };
  if (f.setup.off !== null) return { wait: 'switched-off' };
  // The team's brake, from this computer's copy of the brain: no bot starts on any computer that has it.
  if (f.teamPaused) return { wait: 'team-paused' };
  if (s.paused) return { wait: 'paused' };
  if (!f.hasBrain) return { wait: 'no-brain' };
  const on = f.bots.filter((b) => !s.off.includes(b.id));
  if (on.length === 0) return { wait: 'no-bot' };
  // A bot the colleague has not ticked yet (new, may write more, or reaches back further) never runs here; the
  // others carry on (owner, 2026-12-07). With none ticked, as at the first switch-on, nothing runs.
  const waiting = new Set(waitingForTick(s, on).map((b) => b.id));
  const mine = on.filter((b) => !waiting.has(b.id));
  if (mine.length === 0) return { wait: 'needs-tick' };
  if (!s.model || s.testedModel !== s.model || !f.modelKnown)
    return { wait: 'model-missing' };
  // The computer's limit over all projects stops every bot here, whatever the project's own limit says.
  if (f.computerHasRoom === false) return { wait: 'computer-limit' };
  if (!f.hasRoom) return { wait: 'limit' };
  if (
    f.setup.failures >= SETUP_BACKOFF_AFTER &&
    f.setup.lastAt !== null &&
    f.now - Date.parse(f.setup.lastAt) < SETUP_BACKOFF_MS
  )
    return { wait: 'backing-off' };
  if (s.when === 'agents-idle' && f.agentWorking)
    return { wait: 'agents-busy' };
  if (s.mainsOnly && f.onBattery) return { wait: 'battery' };
  if (f.dreamRunning) return { wait: 'dream-running' };
  if (f.botRunning) return { wait: 'running' };
  return { run: mine };
}

export type BotStatus = {
  wait: BotWait;
  /** Bot pages that cannot be run, and why. */
  broken: { id: string; reason: 'unreadable' | 'newer-shellie' }[];
  /** Bots whose own last look failed (a token without Build read), and why; the others still run. */
  lookFailed: { id: string; reason: string }[];
};
type Status = Omit<BotStatus, 'lookFailed'>;

export type BotSchedulerDeps = {
  settings: () => BotsAll;
  store: BotStore;
  /** The project behind a connection id; null when the connection is gone. `brainDir` null: no brain. */
  project: (connectionId: string) => {
    place: string;
    brainDir: string | null;
    /** The organization and project the connection points at now (`botsPlace`), as `BotsSettings.onFor` keeps it. */
    onFor: string;
    /** Why a bot cannot run in this project yet (`botNotYet`); null when it can. Such a bot never runs or is tried. */
    notYet?: (bot: BotPage) => string | null;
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
  modelKnown: (model: string) => boolean;
  hasRoom: (connectionId: string) => boolean;
  /** This computer's limit for all projects is not reached yet. */
  computerHasRoom?: () => boolean;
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
  releaseOwnClaims: (o: { project: string; place: string }) => Promise<void>;
  now: () => number;
  /** Calls `fn` every `ms`; returns how to stop. */
  every: (ms: number, fn: () => Promise<void>) => () => void;
  /** Something the screens show changed. */
  changed: () => void;
  /** Records, per bot, the `since` the colleague accepted (`BotsSettings.acceptedSince`). */
  noteSince: (project: string, since: Record<string, string>) => Promise<void>;
  /** Records the place bots were switched on for (`BotsSettings.onFor`), for a switch-on from before it was kept. */
  notePlace: (project: string, onFor: string) => Promise<void>;
  /** Takes the switch-on and every tick back: the connection points at another project than they were given for. */
  forgetSwitchOn: (project: string) => Promise<void>;
};

type Queued = BotFound & { botId: string };

/** The key a queued or stopped target is kept under (`jobKey`). */
const keyOf = (t: { itemId: number; repo?: string | null }): string =>
  jobKey({ repo: t.repo ?? null, itemId: t.itemId });

/** Local midnight before `now`: a shadow bot's runs are counted per day as the person lives it. */
const dayStart = (now: number): number => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/**
 * What a bot in shadow already did on this computer: the targets it ran on (never run twice here, as no claim in
 * Azure DevOps keeps another run off them) and how many runs it had today.
 */
export function shadowDone(
  store: Pick<BotStore, 'runs'>,
  project: string,
  botId: string,
  now: number,
): { targets: string[]; today: number } {
  const mine = store
    .runs(project)
    .filter((r) => r.shadow === true && r.botId === botId);
  const from = dayStart(now);
  return {
    targets: [...new Set(mine.map(keyOf))],
    today: mine.filter((r) => Date.parse(r.startedAt) >= from).length,
  };
}

/** Whether the bot starts on a pull request: its work is then pull requests, kept under `prKey`. */
const onPr = (bot: Pick<BotPage, 'kind' | 'blocks'>): boolean =>
  blocksOf(bot).starts === 'pull-request';
/** Whether it starts on a merged pull request: its work is pull requests too, kept under `prKey`. */
const onMerged = (bot: Pick<BotPage, 'kind' | 'blocks'>): boolean =>
  blocksOf(bot).starts === 'merged-pull-request';
/** Whether it starts on a failed build: its work is builds, kept under `buildKey`. */
const onBuild = (bot: Pick<BotPage, 'kind' | 'blocks'>): boolean =>
  blocksOf(bot).starts === 'failed-build';

/** One item of each list in turn: [[a1, a2], [b1]] gives a1, b1, a2. */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1)
    for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function startBotScheduler(d: BotSchedulerDeps) {
  const queues = new Map<string, Queued[]>();
  const statuses = new Map<string, Status>();
  const released = new Set<string>();
  const lookAsked = new Set<string>();
  /** When a project last had a run, in this session: projects take turns. */
  const lastRan = new Map<string, number>();
  /** Items left alone for an hour, by `project:key` (`jobKey`), and since when: the person stopped them, or the setup failed on them. */
  const stopped = new Map<string, number>();
  /** Projects whose last look failed: the next look that works takes that failure back. */
  const lookFailed = new Set<string>();
  /** Per project, how many looks it had: which bot's items go first in the next one. */
  const lookTurns = new Map<string, number>();
  /** Per project, the bots whose own last look failed, and why. */
  const botLooks = new Map<string, Map<string, string>>();
  const setLookFailures = (project: string, now: Map<string, string>) => {
    const was = botLooks.get(project) ?? new Map<string, string>();
    botLooks.set(project, now);
    if (
      was.size !== now.size ||
      [...now].some(([id, why]) => was.get(id) !== why)
    )
      d.changed();
  };
  let current: {
    project: string;
    itemId: number;
    repo: string | null;
    abort: AbortController;
    isTry: boolean;
    /** An ask about a bot holds the turn: no item is being worked on. */
    isAsk?: boolean;
  } | null = null;
  let busy = false;
  let closed = false;
  let chain: Promise<void> = Promise.resolve();

  const setStatus = (project: string, status: Status) => {
    const was = statuses.get(project);
    statuses.set(project, status);
    if (was?.wait !== status.wait || was.broken.length !== status.broken.length)
      d.changed();
  };
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const lastRunOf = (project: string) =>
    Math.max(
      lastRan.get(project) ?? 0,
      Date.parse(d.store.runs(project)[0]?.startedAt ?? '') || 0,
    );
  const stoppedItems = (project: string): string[] => {
    const since = d.now() - ITEM_SKIP_MS;
    const out: string[] = [];
    for (const [key, at] of stopped) {
      if (at <= since) stopped.delete(key);
      else if (key.startsWith(`${project}:`))
        out.push(key.slice(project.length + 1));
    }
    return out;
  };

  const runnable = (
    info: ReturnType<BotSchedulerDeps['project']>,
    bots: BotPage[],
  ) => bots.filter((b) => !info?.notYet?.(b));

  async function pages(project: string) {
    const info = d.project(project);
    const read = info?.brainDir
      ? await d.readPages(info.brainDir)
      : { bots: [], broken: [] };
    return {
      info,
      all: read.bots,
      // A bot the project cannot run yet (the Wiki keeper of a GitHub project) never runs here.
      bots: runnable(info, read.bots),
      broken: read.broken,
    };
  }

  /** What one bot finds to do: new work first, then claims other computers left. */
  async function lookFor(
    project: string,
    bot: BotPage,
    place: string,
    tracker: NonNullable<ReturnType<BotSchedulerDeps['tracker']>>,
    skip: string[],
    staleBefore: string,
    /** Why the look left some of the bot's work alone, shown with the bot like a look that failed. */
    note: (why: string) => void = () => undefined,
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
    if (onBuild(bot)) {
      const looked = await d.fixLook({ project, place, bot, skip });
      if (Array.isArray(looked)) return mine(looked);
      if (looked.note) note(looked.note);
      return mine(looked.found);
    }
    if (onMerged(bot)) {
      const looked = await d.mergedLook({ project, place, bot, skip });
      if (looked.note) note(looked.note);
      return mine(looked.found);
    }
    if (onPr(bot)) return mine(await d.prLook({ project, place, bot, skip }));
    // Triage's tags, or the bot's own; new items, or closed ones for a bot that starts there.
    const tags = bot.kind === 'custom' ? customTags(bot.id) : BOT_TAGS;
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
        .filter((i) => !skip.includes(keyOf({ itemId: i.id, repo: i.repo })))
        .map((i) => ({
          itemId: i.id,
          takeOver: true,
          ...withRepo(i.repo),
          botId: bot.id,
        })),
    ];
  }

  /** One project's turn; true when it ran an item. */
  async function turn(project: string, read: BotsSettings): Promise<boolean> {
    const info = d.project(project);
    if (!info) {
      setStatus(project, { wait: 'off', broken: [] });
      return false;
    }
    const found = info.brainDir
      ? await d.readPages(info.brainDir)
      : { bots: [], broken: [] };
    const bots = runnable(info, found.bots);
    const { broken } = found;
    // Bots are on for the project the colleague switched them on for. A connection saved with another organization
    // or project keeps its id, and with it these settings: nothing runs there until bots are switched on for it.
    if (read.enabled && read.onFor !== null && read.onFor !== info.onFor) {
      await d.forgetSwitchOn(project);
      queues.delete(project);
      released.delete(project);
      setStatus(project, { wait: 'off', broken: [] });
      d.changed();
      return false;
    }
    if (read.enabled && read.onFor === null)
      await d.notePlace(project, info.onFor);
    // A bot accepted before Shellie kept the since it was accepted with: its since as it is now, recorded once and
    // without a tick. From then on a since moved earlier waits for one.
    let s = read;
    const unrecorded = s.enabled ? unrecordedSince(s, bots) : {};
    if (Object.keys(unrecorded).length > 0) {
      await d.noteSince(project, unrecorded);
      s = { ...s, acceptedSince: { ...s.acceptedSince, ...unrecorded } };
    }
    const step = nextStep({
      settings: s,
      setup: d.store.setup(project),
      teamPaused:
        info.brainDir !== null && d.teamPaused
          ? await d.teamPaused(info.brainDir)
          : false,
      hasBrain: info.brainDir !== null,
      bots,
      modelKnown: s.model !== null && d.modelKnown(s.model),
      hasRoom: d.hasRoom(project),
      computerHasRoom: d.computerHasRoom?.() ?? true,
      agentWorking: d.agentWorking(),
      onBattery: d.onBattery(),
      dreamRunning: d.dreamRunning(),
      botRunning: false,
      now: d.now(),
    });
    if ('wait' in step) {
      setStatus(project, { wait: step.wait, broken });
      return false;
    }
    const tracker = d.tracker(project);
    if (!tracker) throw new Error('The project’s connection is not there');
    if (!released.has(project)) {
      await d.releaseOwnClaims({ project, place: info.place });
      released.add(project);
    }
    const now = d.now();
    let queue = queues.get(project) ?? [];
    if (
      lookAsked.delete(project) ||
      now - (d.store.lastLook(project) ?? 0) >= LOOK_MS
    ) {
      const skip = [
        ...new Set([
          ...d.store.skippedItems(project, ITEM_SKIP_MS),
          ...stoppedItems(project),
        ]),
      ];
      const staleBefore = new Date(now - STALE_CLAIM_MS).toISOString();
      // Each bot looks for its own kind of work. A look that fails is that bot's: it waits with its reason and the
      // others carry on. Only when every look fails (no network) is it the project's failure.
      const lists: Queued[][] = [];
      const failedLooks = new Map<string, string>();
      let firstError: unknown = null;
      for (const bot of step.run) {
        // A bot in shadow looks only while it has runs left today, and never at what it ran on here.
        const shadow = bot.shadow
          ? shadowDone(d.store, project, bot.id, now)
          : null;
        if (shadow && shadow.today >= SHADOW_PER_DAY) continue;
        try {
          lists.push(
            await lookFor(
              project,
              bot,
              info.place,
              tracker,
              shadow ? [...new Set([...skip, ...shadow.targets])] : skip,
              staleBefore,
              (why) => failedLooks.set(bot.id, why),
            ),
          );
        } catch (e) {
          failedLooks.set(bot.id, reason(e));
          firstError ??= e;
        }
      }
      if (lists.length === 0 && firstError !== null) throw firstError;
      setLookFailures(project, failedLooks);
      // Bots take turns in the line, one item each, and the bot that goes first moves on with every look: a bot
      // with many items, or one late in the brain's order, never keeps the others waiting.
      const first = (lookTurns.get(project) ?? 0) % Math.max(lists.length, 1);
      lookTurns.set(project, (lookTurns.get(project) ?? 0) + 1);
      queue = interleave([...lists.slice(first), ...lists.slice(0, first)]);
      await d.store.looked(project);
      // A look that failed once (a laptop waking before its network) is over with the next one that works;
      // only failures in a row may hold the project back.
      if (lookFailed.delete(project)) await d.store.setupOk(project);
    }
    // An item of a bot that left the brain, or was switched off here, since the look is dropped; so is one of a bot
    // in shadow that ran on it since, or has no runs left today.
    const blocked = (q: Queued): boolean => {
      const b = step.run.find((x) => x.id === q.botId);
      if (!b) return true;
      if (!b.shadow) return false;
      const done = shadowDone(d.store, project, b.id, now);
      return done.today >= SHADOW_PER_DAY || done.targets.includes(keyOf(q));
    };
    while (queue.length > 0 && blocked(queue[0])) queue.shift();
    const next = queue.shift();
    queues.set(project, queue);
    const bot = step.run.find((b) => b.id === next?.botId);
    if (!next || !bot) {
      setStatus(project, { wait: 'nothing-new', broken });
      return false;
    }
    const abort = new AbortController();
    current = {
      project,
      itemId: next.itemId,
      repo: next.repo ?? null,
      abort,
      isTry: false,
    };
    lastRan.set(project, now);
    setStatus(project, { wait: 'running', broken });
    let result: BotResult;
    try {
      // A bot in shadow runs as its try: no claim, nothing written to Azure DevOps or the brain.
      const shadowRun = bot.shadow === true;
      const run = shadowRun
        ? bot.kind === 'keeper'
          ? d.shadowKeeper
          : onPr(bot)
            ? d.tryPr
            : onMerged(bot)
              ? d.tryMerged
              : onBuild(bot)
                ? d.tryFix
                : bot.kind === 'custom'
                  ? d.tryCustom
                  : d.tryItem
        : bot.kind === 'keeper'
          ? d.keeper
          : onPr(bot)
            ? d.pr
            : onMerged(bot)
              ? d.merged
              : onBuild(bot)
                ? d.fix
                : bot.kind === 'custom'
                  ? d.custom
                  : d.triage;
      if (!run) throw new Error('This bot cannot run in shadow here');
      result = await run({
        project,
        place: info.place,
        bot,
        itemId: next.itemId,
        repo: next.repo ?? null,
        model: s.model as string,
        signal: abort.signal,
        ...(shadowRun ? { shadow: true } : { takeOver: next.takeOver }),
      });
    } catch (e) {
      // Thrown before the run could end itself (a claim or a mark the server refused): a setup failure on this
      // item. It is left for an hour, and only a run that posts takes the failure back, not the next look.
      result = {
        outcome: 'failed',
        kind: 'setup',
        reason: reason(e),
        runId: null,
      };
    } finally {
      current = null;
    }
    if (
      result.outcome === 'posted' ||
      (bot.shadow === true && result.outcome === 'tried')
    )
      await d.store.setupOk(project);
    if (result.outcome === 'failed' && result.kind === 'setup') {
      // What is wrong is not the item: the others would fail the same way.
      queues.set(project, []);
      // And the item is left for an hour: if it is this one item OpenCode ends badly on, the others still get
      // their turn, and a run that posts takes the failure back.
      stopped.set(`${project}:${keyOf(next)}`, d.now());
      const why = result.reason ?? 'It could not run';
      // Another model than the chosen one may cost money the colleague never agreed to: off at once.
      if (why === WRONG_MODEL) await d.store.switchOff(project, why);
      else await d.store.setupFailed(project, why);
    }
    setStatus(project, { wait: 'nothing-new', broken });
    d.changed();
    return true;
  }

  async function pass(): Promise<void> {
    const all = d.settings();
    const projects = Object.keys(all.projects)
      .filter((p) => all.projects[p].enabled)
      .sort((a, b) => lastRunOf(a) - lastRunOf(b));
    for (const project of projects) {
      if (closed) return;
      try {
        if (await turn(project, botsOf(all, project))) return;
      } catch (e) {
        // A look that threw (a run's error is the run's, above): counted like any setup failure, and the timer goes on.
        lookFailed.add(project);
        await d.store.setupFailed(project, reason(e)).catch(() => undefined);
        setStatus(project, {
          wait: 'error',
          broken: statuses.get(project)?.broken ?? [],
        });
      }
    }
  }

  const tick = (): Promise<void> => {
    if (busy || closed) return chain;
    busy = true;
    chain = pass()
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
    return chain;
  };
  const stopTimer = d.every(TICK_MS, tick);

  const abortRun = () => current?.abort.abort();

  return {
    stop(): void {
      closed = true;
      stopTimer();
    },
    status(project: string): BotStatus {
      if (!botsOf(d.settings(), project).enabled)
        return { wait: 'off', broken: [], lookFailed: [] };
      return {
        ...(statuses.get(project) ?? { wait: 'nothing-new', broken: [] }),
        lookFailed: [...(botLooks.get(project) ?? [])].map(([id, reason]) => ({
          id,
          reason,
        })),
      };
    },
    running(): {
      project: string;
      itemId: number;
      repo: string | null;
      runId: string | null;
    } | null {
      if (!current || current.isAsk) return null;
      const { project, itemId, repo } = current;
      const run = d.store
        .unfinished()
        .find(
          (u) =>
            u.project === project &&
            u.run.itemId === itemId &&
            (u.run.repo ?? null) === repo,
        );
      return { project, itemId, repo, runId: run?.run.id ?? null };
    },
    /** The person stops the run: its claim comes off and the item is left for an hour. */
    async stopRun(): Promise<void> {
      if (current && !current.isTry)
        stopped.set(`${current.project}:${keyOf(current)}`, d.now());
      abortRun();
      await chain;
    },
    /** Looks at the project now instead of when the five minutes are over. */
    lookNow(project: string): Promise<void> {
      lookAsked.add(project);
      return tick();
    },
    /** The computer goes to sleep: the run stops and its claim comes off, so another computer can take the item. */
    suspend(): void {
      abortRun();
    },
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
      while (busy) await chain;
      if (closed) throw new Error('Shellie is closing');
      busy = true;
      const run = (async () => {
        const { info, all } = await pages(project);
        const bot = fresh ?? all.find((b) => b.id === botId);
        if (!info || !bot) throw new Error('That bot is not in the brain');
        const notYet = info.notYet?.(draft ? { ...bot, ...draft } : bot);
        if (notYet) throw new Error(notYet);
        // A try is a run without the post; a keeper has no such run yet.
        if (bot.kind === 'keeper')
          throw new Error('This bot cannot be tried on an item yet');
        const model = botsOf(d.settings(), project).model;
        if (!model) throw new Error('Choose a model first');
        const abort = new AbortController();
        current = { project, itemId, repo, abort, isTry: true };
        d.changed();
        const tried = draft ? { ...bot, ...draft } : bot;
        return (
          onPr(tried)
            ? d.tryPr
            : onMerged(tried)
              ? d.tryMerged
              : onBuild(tried)
                ? d.tryFix
                : tried.kind === 'custom'
                  ? d.tryCustom
                  : d.tryItem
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
        });
      return run;
    },
  };
}
export type BotScheduler = ReturnType<typeof startBotScheduler>;
