import { lookKey } from '../../../shared/botLook';
import { readAzureConfig } from '../../brain/azure/config';
import { kindRecords } from '../../../shared/botRecord';
import { readUses } from '../../brain/ways/store';
import { dayKey } from '../../../shared/time';
import type { GitClient } from '../../services/GitClient';
import { setTidy } from '../../brain/ways/beforeReview';
import { botModelPriced } from '../limit';
import { readDayLimit, type DayLimit } from '../../../shared/dayLimit';
import { isDeepStrictEqual } from 'node:util';
import {
  BUILD_LIMITS,
  isEnded,
  isOpenBuild,
  personHas,
  type Build,
} from '../../../shared/botBuild';
import {
  BUILD_LIMIT_EUR,
  BUILD_LIMIT_MAX,
  BUILD_LIMIT_MIN,
  buildLimitOf,
  type BotPage,
  type BotsSettings,
  botModelOf,
  withLimit,
} from '../../../shared/bots';
import { BOT_REFUSALS, type BotRunLog } from '../../../shared/botView';
import {
  LIVE_LINES,
  type BuildLive,
  type BuildLiveChange,
  type BuildLogLine,
} from '../../../shared/buildLive';
import {
  BUILD_REFUSALS,
  buildRefusal,
  buildView,
  buildWaits,
  elsewhere,
  FOLLOW_MS,
  hiding,
  isKept,
  lastSession,
  taskWork,
  type BotWork,
  type BuildAct,
  type BuildActed,
  type BuildFacts,
  type BuildingView,
  type BuildTakenOver,
  type BuildView,
  type Folder,
} from '../../../shared/buildView';
import { errorMessage } from '../../../shared/errors';
import type { Handlers } from '../../../shared/ipc';
import type { Connection, Repo, Task } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import { serial } from '../../async';
import { callingWindow } from '../../ipc/callingWindow';
import type { TaskServices } from '../../tasks/taskServices';
import { buildLogId } from './buildAgent';
import { createBuildLive } from './buildLive';
import { agentSaid } from './buildProgress';
import type { BuildStore } from './BuildStore';
import type { BotRun } from '../BotStore';
import { clearSaid } from './handOver';
import { stuckComment } from './item';
import type { Lane } from './lane';
import { createLiveLogs } from './liveLog';

type Channel = Extract<keyof Handlers, `build:${string}`>;
export type BuildHandlers = Pick<
  Handlers,
  | Channel
  | 'bot:buildLimitOf'
  | 'bot:tidyOf'
  | 'bot:opensOf'
  | 'bot:answersOf'
  | 'bot:looksOf'
  | 'bot:work'
>;

/** How many builds that are over a view holds; an older one comes with its run. */
export const BUILDS_SHOWN = 20;

/** What the builds' part of the handlers needs beside what the other bot calls have (`BotHandlerDeps`). */
export type BuildHandlerNeeds = {
  /** The Implementer's builds on this computer; left out while nothing builds. */
  builds?: Pick<BuildStore, 'all' | 'usedToday'>;
  tasks?: () => Task[];
  repos?: () => Repo[];
  /** Folders of this computer that no page shows, beside the tasks' own. */
  folders?: () => Folder[];
  /** Whether the build's agent, Claude Code or OpenCode, still has the session. */
  sessionExists?: (agent: Build['agent'], id: string) => boolean;
  openClaude?: TaskServices['openClaude'];
  openOpencode?: TaskServices['openOpencode'];
  closeAgentTab?: TaskServices['closeAgentTab'];
  wroteSince?: TaskServices['wroteSince'];
  /** Whether the agent in this tab works now. */
  tabWorking?: (terminalId: string) => boolean;
  /** What the Implementer does in tasks changed. */
  work?: (work: BotWork) => void;
  /** What changed in a build that a window follows. */
  buildLive?: (change: BuildLiveChange) => void;
};

type Deps = BuildHandlerNeeds & {
  /** The lane; null until the bots have started, and while nothing is built. */
  lane: () => Lane | null;
  /** Why there is no lane although it builds: its builds could not be read (`Bots.buildsUnread`). */
  unread?: () => string | null;
  runLog: (project: string, id: string) => Promise<BotRunLog | null>;
  /** Where bots run (`botsDirOf`): the logs of the builds are beside those of the runs. */
  botsDir: string;
  projects: () => string[];
  settingsOf: (project: string) => BotsSettings;
  /** Throws for a project that is not in Shellie. */
  connectionOf: (project: string) => Connection;
  connection: (project: string) => Connection | null;
  /** Whether a page can show the project's builds: the view the pages ask for can be made. */
  canShow: (project: string) => Promise<boolean>;
  botsOf: (project: string) => Promise<BotPage[]>;
  update: (
    project: string,
    fn: (s: BotsSettings) => BotsSettings,
  ) => Promise<unknown>;
  changed: () => void;
  now: () => number;
  git: Pick<GitClient, 'run'>;
  brainOf: (project: string) => { dir: string } | null;
};

const no = (reason: string) => ({ ok: false as const, reason });

/** What a window sees of the Implementer's builds, and what a person does with them. */
export function createBuildHandlers(d: Deps) {
  const tasks = () => d.tasks?.() ?? [];

  /** Which builds are followed, by window, and until when. */
  const followed = new Map<string, { buildId: string; until: number }>();
  const isFollowed = (buildId: string): boolean => {
    for (const [key, f] of followed)
      if (f.until <= d.now()) followed.delete(key);
    return [...followed.values()].some((f) => f.buildId === buildId);
  };
  /** What a person asked of who has a build and is not done, so that a double press does it once. */
  const pressed = new Map<string, Promise<unknown>>();
  const turns = new Map<string, ReturnType<typeof serial>>();
  /**
   * Taking over, handing back and keeping of one build wait for each other: a tab that opens while the build is handed
   * back would be a second agent in the bot's conversation.
   */
  const inTurn = <T>(
    act: BuildAct,
    project: string,
    buildId: string,
    run: () => Promise<T>,
  ): Promise<T> => {
    const build = `${project} ${buildId}`;
    const key = `${act} ${build}`;
    const going = pressed.get(key) as Promise<T> | undefined;
    if (going) return going;
    const turn = turns.get(build) ?? serial();
    turns.set(build, turn);
    const did = turn(run).finally(() => pressed.delete(key));
    pressed.set(key, did);
    return did;
  };

  const find = (project: string, id: string): Build | null =>
    d
      .lane()
      ?.all(project)
      .find((b) => b.id === id) ?? null;

  /** Also of a build that does not know its task yet. */
  const taskOf = (b: Pick<Build, 'id' | 'taskId'>): Task | null =>
    tasks().find((t) => t.id === b.taskId) ??
    tasks().find((t) => t.botBuild === b.id) ??
    null;
  const repoName = (id: string): string | undefined =>
    d.repos?.().find((r) => r.id === id)?.name;

  const foldersOf = (task: Task | null): Folder[] => [
    ...(task ? activeWorkspaces(task) : []).map((w) => ({
      path: w.worktreePath,
      as: repoName(w.repoId) ?? 'the task’s folder',
    })),
    // Also for a build without a task: a repository can be anywhere, and tasks from before task folders are beside it.
    ...(d.repos?.() ?? []).flatMap((x) => [
      { path: x.path, as: x.name },
      { path: `${x.path}.worktrees`, as: 'Shellie’s task folders' },
    ]),
    ...(d.folders?.() ?? []),
  ];

  /** The terminals that were opened for the person who has it. */
  const tabsOf = (b: Build): string[] =>
    (personHas(b)?.tabs ?? []).map((t) => t.id);
  /** Asked for what still can get a tab: it looks on the disk. */
  const isSessionGone = (b: Build): boolean => {
    const session = lastSession(b);
    if (session === null || !d.sessionExists) return false;
    return (isOpenBuild(b) || isKept(b)) && !d.sessionExists(b.agent, session);
  };

  const factsOf = (lane: Lane, b: Build): BuildFacts => {
    const now = lane.state();
    const isCurrent = now.current?.id === b.id;
    const task = taskOf(b);
    const session = lastSession(b);
    const tabs = tabsOf(b);
    const owed = now.owed.find((o) => o.id === b.id);
    return {
      going: isCurrent && now.going,
      wait: isCurrent ? now.wait : null,
      laneTaken: now.current !== null || now.going,
      task: task && {
        id: task.id,
        done: task.status === 'done',
        workspaces: activeWorkspaces(task).map((w) => ({
          id: w.id,
          repoId: w.repoId,
          name: repoName(w.repoId) ?? '',
          branch: w.branch,
          pull: w.pullRequest,
        })),
      },
      folders: foldersOf(task),
      comment: b.state === 'stuck' ? stuckComment(b) : null,
      owed: owed
        ? `The work item does not show this yet: ${owed.reason} Shellie tries again by itself.`
        : null,
      standsStill: isCurrent && now.standsStill,
      holdsRepository: now.resting.some(
        (r) => r.until === null && r.build === b.id,
      ),
      working:
        (session !== null || tabs.length > 0) &&
        (task?.terminals.some(
          (t) =>
            ((session !== null && t.sessionId === session) ||
              tabs.includes(t.id)) &&
            d.tabWorking?.(t.id) === true,
        ) ??
          false),
      forgotten: now.forgotten.includes(b.id),
    };
  };
  const viewOf = (lane: Lane, b: Build): BuildView =>
    buildView(b, { ...factsOf(lane, b), sessionGone: () => isSessionGone(b) });

  const viewsOf = (project: string): BuildView[] => {
    const lane = d.lane();
    if (!lane) return [];
    let over = 0;
    // A person has to do something about these too.
    const held = new Set(
      lane.state().resting.flatMap((r) => (r.until === null ? [r.build] : [])),
    );
    return lane
      .all(project)
      .filter((b) => isOpenBuild(b) || held.has(b.id) || ++over <= BUILDS_SHOWN)
      .map((b) => viewOf(lane, b));
  };

  /** The build that came of a run; null when there is none. */
  const ofRun = (project: string, runId: string): BuildView | null => {
    const lane = d.lane();
    const b = lane?.all(project).find((x) => x.runId === runId);
    return lane && b ? viewOf(lane, b) : null;
  };

  /** The check a build came of, by the build, for one whose run is not kept any more. */
  const runOf = (project: string, runId: string): BotRun | null => {
    const b = d
      .lane()
      ?.all(project)
      .find((x) => x.runId === runId);
    if (!b) return null;
    return {
      id: b.runId,
      botId: b.bot,
      kind: 'implementer',
      itemId: b.item.itemId,
      repo: b.item.repo,
      itemTitle: b.item.title,
      startedAt: b.startedAt,
      endedAt: b.startedAt,
      read: [],
      outcome: b.practising ? 'tried' : 'posted',
      reason: null,
      sessionId: null,
      model: b.model,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      posted: !b.practising,
      notes: ['The check itself is not kept any more.'],
      feedback: null,
      ...(b.practising ? { shadow: true as const } : {}),
      implement: clearSaid(b),
    };
  };

  const unreadWords = (): string | null => {
    const why = d.unread?.() ?? null;
    return (
      why &&
      `What was built on this computer could not be read, so nothing is built here. Checking and asking go on. Start Shellie again to try once more. ${hiding(foldersOf(null))(why)}`
    );
  };

  const buildingOf = (
    project: string,
    bots: BotPage[],
  ): BuildingView | null => {
    const lane = d.lane();
    if (!d.builds) return null;
    const unread = lane ? null : unreadWords();
    if (unread !== null)
      return {
        limits: {},
        current: null,
        resting: [],
        newer: null,
        opencode: null,
        unread,
      };
    if (!lane) return null;
    const { builds } = d;
    const state = lane.state();
    const b = state.current;
    const name = b ? (d.connection(b.project)?.project ?? '') : '';
    const waits = b && buildWaits(b, factsOf(lane, b));
    const settings = d.settingsOf(project);
    const hide = hiding(foldersOf(null));
    return {
      limits: Object.fromEntries(
        bots
          .filter((x) => x.kind === 'implementer')
          .map(({ id }) => [
            id,
            {
              limit: buildLimitOf(settings, id),
              used: builds.usedToday(id, project),
            },
          ]),
      ),
      current: b && {
        id: b.id,
        project: name,
        here: b.project === project,
        itemId: b.item.itemId,
        itemTitle: b.item.title,
        going: state.going,
        waits:
          b.project === project
            ? waits
            : elsewhere(waits, b, name, state.wait, factsOf(lane, b)),
      },
      resting: state.resting
        .filter((r) => r.project === project)
        .map((r) => ({
          repository: r.repository,
          says: `The last task in ${r.repository} could not be set up: ${hide(r.reason)}`,
          until: r.until === null ? null : new Date(r.until).toISOString(),
          runId: lane.all(project).find((x) => x.id === r.build)?.runId ?? null,
        })),
      newer: state.unreadable.some(
        (u) => u.project === null || u.project === project,
      )
        ? 'A newer Shellie began a build here that this one cannot read. Update Shellie to see it; until then nothing else is built.'
        : null,
      opencode: lane.whyNoOpencode(),
    };
  };

  const workNow = (): BotWork => {
    const lane = d.lane();
    if (!lane) return {};
    return Object.fromEntries(
      d.projects().flatMap((project) =>
        lane
          .all(project)
          .filter(isOpenBuild)
          .flatMap((b) => {
            const facts = factsOf(lane, b);
            const work = taskWork(b, facts);
            return work && facts.task ? [[facts.task.id, work] as const] : [];
          })
          // The newest wins when a task was built in twice.
          .toReversed(),
      ),
    );
  };
  let told: BotWork = {};
  /** Something about the builds changed: the windows hear it when it changes what a task shows. */
  const changed = (): void => {
    const work = workNow();
    if (isDeepStrictEqual(work, told)) return;
    told = work;
    d.work?.(work);
  };

  /**
   * Runs an action on a build of the project, unless the rule the page's button comes from says no. The lane looks
   * once more with the agent stopped: only it knows what happened meanwhile.
   */
  const act = async <T extends { ok: true } | { ok: false; reason: string }>(
    project: string,
    buildId: string,
    what: BuildAct,
    run: (lane: Lane, b: Build) => Promise<T>,
  ): Promise<T | { ok: false; reason: string }> => {
    if (!d.builds) return no(BUILD_REFUSALS.off);
    const lane = d.lane();
    if (!lane) return no(unreadWords() ?? BOT_REFUSALS.notStarted);
    const b = lane.all(project).find((x) => x.id === buildId);
    // A task is to be had back also when its project's connection is gone.
    if (!b || !['takeOver', 'openTab', 'keep', 'letGo'].includes(what))
      d.connectionOf(project);
    if (!b) return no(BUILD_REFUSALS.gone);
    const facts = factsOf(lane, b);
    // A press after the one that opened them gets what that one did.
    const isAgain = what === 'openPulls' && b.state === 'opened';
    const why = isAgain ? null : buildRefusal(what, b, facts);
    // Without a page there is no Take over to press first, and the task is to be had back all the same.
    const isUnseen =
      why === BUILD_REFUSALS.notTaken && !(await d.canShow(project));
    if (why !== null && !isUnseen) return no(why);
    try {
      const r = await run(lane, b);
      return r.ok ? r : { ...r, reason: hiding(facts.folders)(r.reason) };
    } catch (e) {
      return no(hiding(facts.folders)(errorMessage(e)));
    } finally {
      d.changed();
      changed();
    }
  };

  const live = createBuildLive({
    logs: createLiveLogs(d.botsDir),
    foldersOf: (b) => {
      const task = taskOf(b);
      return {
        folders: foldersOf(task),
        worktrees: task
          ? activeWorkspaces(task).map((w) => w.worktreePath)
          : [],
      };
    },
    isFollowed,
    tell: (change) => d.buildLive?.(change),
    now: d.now,
  });

  /** The log of a build from before there was one: what the agents of each round printed, without its times. */
  const oldLog = async (b: Build): Promise<BuildLogLine[]> => {
    const task = taskOf(b);
    const worktrees = task
      ? activeWorkspaces(task).map((w) => w.worktreePath)
      : [];
    const hide = hiding(foldersOf(task));
    const lines: Omit<BuildLogLine, 'n' | 'at'>[] = [];
    for (let round = 1; round <= b.rounds.length; round++)
      for (const kind of ['build', 'review'] as const) {
        const kept = await d.runLog(b.project, buildLogId(b.id, kind, round));
        const said = (kept?.log ?? '')
          .split('\n')
          .flatMap((line) => agentSaid(line, worktrees, hide))
          .filter((x, i, all) => x.text !== all[i - 1]?.text);
        if (said.length === 0) continue;
        lines.push({
          who: 'shellie',
          kind: 'mark',
          text: `Round ${round}, ${kind === 'build' ? 'the builder' : 'the reviewer'}`,
        });
        for (const x of said)
          lines.push({ who: kind === 'build' ? 'builder' : 'reviewer', ...x });
      }
    // Before every line of the log itself, whose numbers begin at 1.
    return lines
      .slice(-LIVE_LINES)
      .map((l, i, all) => ({ ...l, n: i - all.length, at: null }));
  };

  let older: { id: string; lines: BuildLogLine[] } | null = null;
  /** What a build did before its log began, as one that ran when Shellie was updated; nothing when that has it all. */
  const before = async (
    b: Build,
    log: BuildLogLine[],
  ): Promise<BuildLogLine[]> => {
    const [first] = log;
    const [round] = b.rounds;
    if (!round || (first?.at && first.at <= round.startedAt)) return [];
    if (log.length >= LIVE_LINES) return [];
    if (older?.id !== b.id) {
      const lines = await oldLog(b);
      // What the log has of the agents is the end of what they printed.
      let both = log.filter((l) => l.who !== 'shellie').length;
      while (lines.length > 0 && both > 0)
        if (lines.pop()?.who !== 'shellie') both -= 1;
      while (lines.at(-1)?.who === 'shellie') lines.pop();
      older = { id: b.id, lines };
    }
    return older.lines;
  };

  /** Opens the tab of a build that is the person's now. When it does not open, they can press again. */
  const showTab = async (
    b: Build,
    taskId: string,
    session: string | null,
    isAgain: boolean,
  ): Promise<BuildTakenOver> => {
    const goesOn =
      session !== null && d.sessionExists?.(b.agent, session) === true;
    const taken = { ok: true as const, taskId };
    const now = find(b.project, b.id) ?? b;
    const has = personHas(now);
    // No conversation of the bot to go on in: the one the first press began is the one to show, and none that the
    // person opened for themselves. A build that was kept before that was remembered has the last one of its agent.
    const ids = (has ?? now.steers?.at(-1))?.tabs?.map((t) => t.id);
    const there =
      isAgain && !goesOn
        ? taskOf(b)?.terminals.findLast((t) =>
            ids || has ? ids?.includes(t.id) : t.kind === b.agent,
          )
        : undefined;
    if (there)
      return { ...taken, terminalId: there.id, goesOn: true, tabError: null };
    try {
      if (!d.openClaude || !d.openOpencode)
        throw new Error(BOT_REFUSALS.notStarted);
      const tab =
        b.agent === 'opencode'
          ? await d.openOpencode(taskId, goesOn ? session : null, b.model)
          : await d.openClaude(taskId, goesOn ? session : null);
      if (has) await d.lane()?.tabOpened(b.id, { id: tab.id, own: !goesOn });
      return { ...taken, terminalId: tab.id, goesOn, tabError: null };
    } catch (e) {
      return {
        ...taken,
        terminalId: null,
        goesOn: false,
        tabError: hiding(foldersOf(taskOf(b)))(errorMessage(e)),
      };
    }
  };

  /** For a while (`takeOver`) or for good (`keep`). On a build that was kept, both show the task's tab. */
  const take = (
    project: string,
    buildId: string,
    what: 'takeOver' | 'keep',
  ): Promise<BuildTakenOver> => {
    const hadSince = () => {
      const b = find(project, buildId);
      return (b && personHas(b)?.from) ?? null;
    };
    const had = hadSince();
    return inTurn(what, project, buildId, async () => {
      const at = find(project, buildId);
      // It was handed back while this press waited.
      if (at && !isEnded(at) && had !== null && hadSince() !== had)
        return no(BUILD_REFUSALS.notYours);
      const isTaken = at !== null && isKept(at);
      return act<BuildTakenOver>(
        project,
        buildId,
        isTaken ? 'openTab' : what,
        async (lane, b) => {
          if (isTaken)
            return showTab(b, taskOf(b)?.id ?? '', lastSession(b), true);
          const r: Awaited<ReturnType<Lane['keep']>> =
            await lane[what](buildId);
          if (r.ok) {
            const isAgain = personHas(b) !== null;
            const shown = await showTab(b, r.taskId, r.session, isAgain);
            return shown.ok && r.note ? { ...shown, note: r.note } : shown;
          }
          // It is the person's already, maybe since the lane was asked. One they have for a while is not kept yet.
          const now = find(project, buildId);
          const facts = now && factsOf(lane, now);
          const isTheirs = now && facts && (what === 'takeOver' || isKept(now));
          return isTheirs && facts.task && !buildRefusal('openTab', now, facts)
            ? showTab(now, facts.task.id, lastSession(now), true)
            : r;
        },
      );
    });
  };

  const handBack = async (
    project: string,
    buildId: string,
    given: string,
  ): Promise<BuildActed & { asWas?: boolean }> => {
    const note = typeof given === 'string' ? given.trim() : '';
    if (note.length > BUILD_LIMITS.note) return no(BUILD_REFUSALS.note);
    return act(project, buildId, 'handBack', async (lane, b) => {
      const taskId = taskOf(b)?.id;
      const session = lastSession(b);
      const has = personHas(b);
      const since = has?.from;
      const tabs = tabsOf(b);
      // In a conversation of its own the bot does not hear what was said, so it never counts as nothing.
      const isOwn = has?.tabs?.some((t) => t.own) === true;
      const wrote = async () =>
        taskId && !isOwn && session && since && d.wroteSince
          ? d.wroteSince(taskId, session, Date.parse(since)).catch(() => null)
          : null;
      return lane.handBack(buildId, {
        note: note || null,
        wrote,
        closeTabs: async () => {
          if (!taskId || (!session && tabs.length === 0)) return;
          if (!d.closeAgentTab) throw new Error(BOT_REFUSALS.notStarted);
          await d.closeAgentTab(taskId, session, tabs);
        },
      });
    });
  };

  const uncommitted = async (
    project: string,
    buildId: string,
  ): Promise<number | null> => {
    const b = find(project, buildId);
    const task = b && personHas(b) ? taskOf(b) : null;
    if (!task) return null;
    try {
      const files = await Promise.all(
        activeWorkspaces(task).map(async (w) => {
          const out = await d.git.run(w.worktreePath, [
            '--no-optional-locks',
            'status',
            '--porcelain=v1',
            '--untracked-files=all',
          ]);
          return out.split('\n').filter((l) => l.trim() !== '').length;
        }),
      );
      return files.reduce((n, x) => n + x, 0);
    } catch {
      return null;
    }
  };

  /** Throws for a bot that is not there, or that does not build. */
  const mustBuild = async (project: string, botId: string): Promise<void> => {
    const bot = (await d.botsOf(project)).find((b) => b.id === botId);
    if (!bot) throw new Error(BOT_REFUSALS.gone);
    if (bot.kind !== 'implementer') throw new Error(BUILD_REFUSALS.bot);
  };

  const handlers: BuildHandlers = {
    'bot:work': async () => workNow(),

    'bot:buildLimitOf': async (project, botId, given) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      let limit: DayLimit | null = null;
      if (given !== null) {
        try {
          limit = readDayLimit(given);
        } catch {
          throw new Error(BUILD_REFUSALS.limit);
        }
        const [min, max] =
          limit.kind === 'eur'
            ? [BUILD_LIMIT_EUR.min, BUILD_LIMIT_EUR.max]
            : [BUILD_LIMIT_MIN, BUILD_LIMIT_MAX];
        if (limit.perDay < min || limit.perDay > max)
          throw new Error(BUILD_REFUSALS.limit);
      }
      await mustBuild(project, botId);
      if (limit?.kind === 'eur') {
        const model = botModelOf(d.settingsOf(project), botId);
        if (!model || !botModelPriced(model))
          throw new Error(BOT_REFUSALS.euro);
      }
      await d.update(project, (s) => withLimit(s, 'buildLimits', botId, limit));
      // A build that waited for it goes on now.
      void d.lane()?.tick();
    },

    // A build that is going looks at it when it gets there.
    'bot:tidyOf': async (project, botId, on) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      await mustBuild(project, botId);
      const brain = d.brainOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.gone);
      await setTidy(d.git, brain.dir, on, dayKey(new Date(d.now())));
      // The setting it was before; this also tells the windows.
      await d.update(project, (s) => ({ ...s, tidies: [] }));
    },

    'bot:opensOf': async (project, botId, kind, on) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      await mustBuild(project, botId);
      const brain = d.brainOf(project);
      if (!brain) throw new Error(BOT_REFUSALS.gone);
      const answers = d.settingsOf(project).opens[botId] ?? [];
      const record = kindRecords(await readUses(brain.dir), answers).find(
        (r) => r.kind === kind,
      );
      if (!record) throw new Error(BUILD_REFUSALS.noRecord);
      if (on && record.state === 'on') return;
      if (on && record.state !== 'ready')
        throw new Error(BUILD_REFUSALS.noRecord);
      const at = new Date(d.now()).toISOString();
      await d.update(project, (s) => ({
        ...s,
        opens: {
          ...s.opens,
          [botId]: [
            ...(s.opens[botId] ?? []).filter((a) => a.kind !== kind),
            { kind, on: on === true, at },
          ],
        },
      }));
    },

    'bot:answersOf': async (project, botId, on) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      await mustBuild(project, botId);
      const since = new Date(d.now()).toISOString();
      await d.update(project, ({ answers, ...s }) => {
        const { [botId]: was, ...others } = answers;
        return {
          ...s,
          answers: on === true ? { ...others, [botId]: was ?? since } : others,
        };
      });
    },
    'bot:looksOf': async (project, botId, key, on) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      await mustBuild(project, botId);
      const brain = d.brainOf(project);
      if (on === true) {
        const known = brain
          ? (await readAzureConfig(brain.dir)).environments
          : [];
        // What the page showed can have changed in a shared brain.
        if (!known.some((e) => lookKey(e) === key))
          throw new Error(
            'This environment is not in the brain now. Look again.',
          );
      }
      await d.update(project, ({ looks, ...s }) => {
        const { [botId]: was = [], ...others } = looks;
        const left = was.filter((k) => k !== key);
        const now = on === true ? [...left, key] : left;
        return {
          ...s,
          looks: now.length > 0 ? { ...others, [botId]: now } : others,
        };
      });
    },
    'build:askedSeen': async (project, buildId) => {
      d.connectionOf(project);
      const lane = d.lane();
      return lane && find(project, buildId)
        ? lane.askedSeen(buildId)
        : no(BUILD_REFUSALS.gone);
    },

    'build:openPulls': (project, buildId) =>
      act(project, buildId, 'openPulls', async (lane) => {
        const r = await lane.openPulls(buildId);
        return r.ok
          ? { ok: true, pulls: ofBuild(lane, project, buildId)?.pulls ?? [] }
          : r;
      }),

    'build:takeOver': (project, buildId) => take(project, buildId, 'takeOver'),
    'build:keep': (project, buildId) => take(project, buildId, 'keep'),
    'build:handBack': (project, buildId, note) =>
      inTurn('handBack', project, buildId, () =>
        handBack(project, buildId, note),
      ),
    'build:uncommitted': uncommitted,

    'build:stop': async (project, buildId) => {
      const r = await act(project, buildId, 'stop', (lane) =>
        lane.stopBuild(buildId),
      );
      if (r.ok) return r;
      // A second press: it stands still already.
      const b = find(project, buildId);
      return b?.state === 'waiting' && b.waitsFor === 'person' && !personHas(b)
        ? { ok: true }
        : r;
    },
    'build:goOn': (project, buildId) =>
      act(project, buildId, 'goOn', (lane) => lane.goOn(buildId)),
    'build:tryAgain': (project, buildId) =>
      act(project, buildId, 'tryAgain', (lane) => lane.tryAgain(buildId)),
    'build:letGo': (project, buildId) =>
      act(project, buildId, 'letGo', (lane) => lane.letGo(buildId)),

    'build:log': async (project, buildId, follow): Promise<BuildLive> => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      const lane = d.lane();
      if (!lane) throw new Error(BOT_REFUSALS.notStarted);
      const b = lane.all(project).find((x) => x.id === buildId);
      if (!b) throw new Error(BUILD_REFUSALS.gone);
      const key = `${callingWindow()} ${buildId}`;
      if (follow === true)
        followed.set(key, { buildId, until: d.now() + FOLLOW_MS });
      else if (follow === false) followed.delete(key);
      const going = lane.state().current?.id === buildId && lane.busy();
      const now = await live.read(b);
      const lines = [...(await before(b, now.lines)), ...now.lines].slice(
        -LIVE_LINES,
      );
      return { ...now, lines, going };
    },
  };
  const ofBuild = (lane: Lane, project: string, id: string) => {
    const b = lane.all(project).find((x) => x.id === id);
    return b ? viewOf(lane, b) : null;
  };

  return {
    handlers,
    viewsOf,
    ofRun,
    runOf,
    buildingOf,
    changed,
    /** Told by the lane what goes on in a build (`BuildNeeds.live`). */
    live,
  };
}

/** The channels of `createBuildHandlers`. */
export const BUILD_CHANNELS = [
  'bot:work',
  'bot:buildLimitOf',
  'bot:tidyOf',
  'bot:opensOf',
  'bot:answersOf',
  'bot:looksOf',
  'build:askedSeen',
  'build:openPulls',
  'build:takeOver',
  'build:handBack',
  'build:keep',
  'build:uncommitted',
  'build:stop',
  'build:goOn',
  'build:tryAgain',
  'build:letGo',
  'build:log',
] as const satisfies readonly (keyof BuildHandlers)[];
