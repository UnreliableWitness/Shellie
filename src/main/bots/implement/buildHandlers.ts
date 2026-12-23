import { isDeepStrictEqual } from 'node:util';
import { isOpenBuild, type Build } from '../../../shared/botBuild';
import {
  BUILD_LIMIT_MAX,
  BUILD_LIMIT_MIN,
  buildLimitOf,
  type BotPage,
  type BotsSettings,
} from '../../../shared/bots';
import { BOT_REFUSALS, type BotRunLog } from '../../../shared/botView';
import {
  BUILD_REFUSALS,
  buildRefusal,
  buildView,
  buildWaits,
  elsewhere,
  FOLLOW_MS,
  hiding,
  lastSession,
  LOG_LINES,
  stepped,
  taskWork,
  type BotWork,
  type BuildAct,
  type BuildDoing,
  type BuildFacts,
  type BuildingView,
  type BuildLog,
  type BuildTakenOver,
  type BuildView,
  type Folder,
} from '../../../shared/buildView';
import { errorMessage } from '../../../shared/errors';
import type { Events, Handlers } from '../../../shared/ipc';
import type { Connection, Repo, Task } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import { callingWindow } from '../../ipc/callingWindow';
import type { TaskServices } from '../../tasks/taskServices';
import { buildLogId } from './buildAgent';
import { buildStepOf } from './buildProgress';
import type { BuildStore } from './BuildStore';
import type { BotRun } from '../BotStore';
import { clearSaid } from './handOver';
import { stuckComment } from './item';
import type { Lane } from './lane';

type Channel = Extract<keyof Handlers, `build:${string}`>;
export type BuildHandlers = Pick<
  Handlers,
  Channel | 'bot:buildLimitOf' | 'bot:work'
>;

/** How many builds that are over a view holds; an older one comes with its run. */
export const BUILDS_SHOWN = 20;

/** What the builds' part of the handlers needs beside what the other bot calls have (`BotHandlerDeps`). */
export type BuildHandlerNeeds = {
  /** The Implementer's builds on this computer; left out while nothing builds. */
  builds?: Pick<BuildStore, 'all' | 'tokensToday'>;
  tasks?: () => Task[];
  repos?: () => Repo[];
  /** Folders of this computer that no page shows, beside the tasks' own. */
  folders?: () => Folder[];
  /** Whether Claude Code or OpenCode still has the session. */
  sessionExists?: (id: string) => boolean;
  openClaude?: TaskServices['openClaude'];
  openOpencode?: TaskServices['openOpencode'];
  /** What the Implementer does in tasks changed. */
  work?: (work: BotWork) => void;
  /** A line of a build that a window follows. */
  buildLine?: (line: Events['build:line']) => void;
};

type Deps = BuildHandlerNeeds & {
  /** The lane; null until the bots have started, and while nothing is built. */
  lane: () => Lane | null;
  /** Why there is no lane although it builds: its builds could not be read (`Bots.buildsUnread`). */
  unread?: () => string | null;
  runLog: (project: string, id: string) => Promise<BotRunLog | null>;
  projects: () => string[];
  settingsOf: (project: string) => BotsSettings;
  /** Throws for a project that is not in Shellie. */
  connectionOf: (project: string) => Connection;
  connection: (project: string) => Connection | null;
  botsOf: (project: string) => Promise<BotPage[]>;
  update: (
    project: string,
    fn: (s: BotsSettings) => BotsSettings,
  ) => Promise<unknown>;
  changed: () => void;
  now: () => number;
};

const no = (reason: string) => ({ ok: false as const, reason });

/** What a window sees of the Implementer's builds, and what a person does with them. */
export function createBuildHandlers(d: Deps) {
  const tasks = () => d.tasks?.() ?? [];

  /** What the agent that works now does. One build goes on at a time, so there is one. */
  let doing: { buildId: string; doing: BuildDoing } | null = null;
  /** Which builds are followed, by window, and until when. */
  const followed = new Map<string, { buildId: string; until: number }>();
  const isFollowed = (buildId: string): boolean => {
    for (const [key, f] of followed)
      if (f.until <= d.now()) followed.delete(key);
    return [...followed.values()].some((f) => f.buildId === buildId);
  };
  /** The take overs that go on, so that a double press opens one tab. */
  const taking = new Map<string, Promise<BuildTakenOver>>();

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

  const factsOf = (lane: Lane, b: Build): BuildFacts => {
    const now = lane.state();
    const isCurrent = now.current?.id === b.id;
    const task = taskOf(b);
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
      doing: doing?.buildId === b.id ? doing.doing : null,
      comment: b.state === 'stuck' ? stuckComment(b) : null,
      owed: owed
        ? `The work item does not show this yet: ${owed.reason} Shellie tries again by itself.`
        : null,
      standsStill: isCurrent && now.standsStill,
      holdsRepository: now.resting.some(
        (r) => r.until === null && r.build === b.id,
      ),
    };
  };
  const viewOf = (lane: Lane, b: Build): BuildView =>
    buildView(b, factsOf(lane, b));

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
              perDay: buildLimitOf(settings, id),
              used: builds.tokensToday(id, project),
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
          b.project === project ? waits : elsewhere(waits, b, name, state.wait),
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
    if (!b || !['takeOver', 'openTab', 'letGo'].includes(what))
      d.connectionOf(project);
    if (!b) return no(BUILD_REFUSALS.gone);
    const facts = factsOf(lane, b);
    // A press after the one that opened them gets what that one did.
    const isAgain = what === 'openPulls' && b.state === 'opened';
    const why = isAgain ? null : buildRefusal(what, b, facts);
    if (why !== null) return no(why);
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

  /** The lines an agent printed, as words; one that says what the line before it said is left out. */
  const wordsOf = (log: string, b: Build): string[] => {
    const task = taskOf(b);
    const worktrees = task
      ? activeWorkspaces(task).map((w) => w.worktreePath)
      : [];
    return log
      .split('\n')
      .flatMap((line) => buildStepOf(line, worktrees) ?? [])
      .filter((says, i, all) => says !== all[i - 1])
      .slice(-LOG_LINES);
  };

  /** Opens the tab of a build that is the person's now. When it does not open, they can press again. */
  const showTab = async (
    b: Build,
    taskId: string,
    session: string | null,
    isAgain: boolean,
  ): Promise<BuildTakenOver> => {
    const goesOn = session !== null && d.sessionExists?.(session) === true;
    const taken = { ok: true as const, taskId };
    // No conversation of the bot to go on in: the one the first press began is the one to show.
    const there =
      isAgain && !goesOn
        ? taskOf(b)?.terminals.findLast((t) => t.kind === b.agent)
        : undefined;
    if (there)
      return { ...taken, terminalId: there.id, goesOn, tabError: null };
    try {
      if (!d.openClaude || !d.openOpencode)
        throw new Error(BOT_REFUSALS.notStarted);
      const tab =
        b.agent === 'opencode'
          ? await d.openOpencode(taskId, goesOn ? session : null, b.model)
          : await d.openClaude(taskId, goesOn ? session : null);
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

  /** Pressed again on a build that was taken over, it shows the task's tab. */
  const takeOver = (
    project: string,
    buildId: string,
  ): Promise<BuildTakenOver> => {
    const isTaken = find(project, buildId)?.state === 'taken-over';
    return act<BuildTakenOver>(
      project,
      buildId,
      isTaken ? 'openTab' : 'takeOver',
      async (lane, b) => {
        const r = isTaken
          ? no(BUILD_REFUSALS.gone)
          : await lane.takeOver(buildId);
        if (r.ok) {
          const shown = await showTab(b, r.taskId, r.session, false);
          return shown.ok && r.note ? { ...shown, note: r.note } : shown;
        }
        // It is the person's already, maybe since the lane was asked.
        const now = find(project, buildId);
        const facts = now && factsOf(lane, now);
        return now && facts?.task && !buildRefusal('openTab', now, facts)
          ? showTab(now, facts.task.id, lastSession(now), true)
          : r;
      },
    );
  };

  const handlers: BuildHandlers = {
    'bot:work': async () => workNow(),

    'bot:buildLimitOf': async (project, botId, perDay) => {
      d.connectionOf(project);
      if (!d.builds) throw new Error(BUILD_REFUSALS.off);
      if (
        perDay !== null &&
        (!Number.isSafeInteger(perDay) ||
          perDay < BUILD_LIMIT_MIN ||
          perDay > BUILD_LIMIT_MAX)
      )
        throw new Error(BUILD_REFUSALS.limit);
      const bot = (await d.botsOf(project)).find((b) => b.id === botId);
      if (!bot) throw new Error(BOT_REFUSALS.gone);
      if (bot.kind !== 'implementer') throw new Error(BUILD_REFUSALS.bot);
      await d.update(project, (s) => {
        const { [botId]: _was, ...buildLimits } = s.buildLimits;
        return {
          ...s,
          buildLimits:
            perDay === null ? buildLimits : { ...buildLimits, [botId]: perDay },
        };
      });
      // A build that waited for it goes on now.
      void d.lane()?.tick();
    },

    'build:openPulls': (project, buildId) =>
      act(project, buildId, 'openPulls', async (lane) => {
        const r = await lane.openPulls(buildId);
        return r.ok
          ? { ok: true, pulls: ofBuild(lane, project, buildId)?.pulls ?? [] }
          : r;
      }),

    'build:takeOver': (project, buildId) => {
      const key = `${project} ${buildId}`;
      const going = taking.get(key);
      if (going) return going;
      const took = takeOver(project, buildId).finally(() => taking.delete(key));
      taking.set(key, took);
      return took;
    },

    'build:stop': async (project, buildId) => {
      const r = await act(project, buildId, 'stop', (lane) =>
        lane.stopBuild(buildId),
      );
      if (r.ok) return r;
      // A second press: it stands still already.
      const b = find(project, buildId);
      return b?.state === 'waiting' && b.waitsFor === 'person'
        ? { ok: true }
        : r;
    },
    'build:goOn': (project, buildId) =>
      act(project, buildId, 'goOn', (lane) => lane.goOn(buildId)),
    'build:tryAgain': (project, buildId) =>
      act(project, buildId, 'tryAgain', (lane) => lane.tryAgain(buildId)),
    'build:letGo': (project, buildId) =>
      act(project, buildId, 'letGo', (lane) => lane.letGo(buildId)),

    'build:log': async (project, buildId, follow): Promise<BuildLog> => {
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
      for (let round = b.rounds.length; round > 0; round--)
        for (const kind of ['review', 'build'] as const) {
          const kept = await d.runLog(project, buildLogId(b.id, kind, round));
          const lines = kept?.log ? wordsOf(kept.log, b) : [];
          if (lines.length > 0)
            return {
              lines,
              of: kind === 'build' ? 'builder' : 'reviewer',
              going,
            };
        }
      return { lines: [], of: null, going };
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
    /** A line an agent of a build printed, without secrets (`BuildNeeds.onLine`). */
    line: (buildId: string, line: string): void => {
      const b = d.lane()?.current();
      if (!b || b.id !== buildId) return;
      const task = taskOf(b);
      const says = buildStepOf(
        line,
        task ? activeWorkspaces(task).map((w) => w.worktreePath) : [],
      );
      if (says === null) return;
      const was = doing?.buildId === buildId ? doing.doing : null;
      const next = stepped(was, says);
      if (next === was) return;
      doing = { buildId, doing: next };
      if (isFollowed(buildId))
        d.buildLine?.({ project: b.project, buildId, doing: next });
    },
  };
}

/** The channels of `createBuildHandlers`. */
export const BUILD_CHANNELS = [
  'bot:work',
  'bot:buildLimitOf',
  'build:openPulls',
  'build:takeOver',
  'build:stop',
  'build:goOn',
  'build:tryAgain',
  'build:letGo',
  'build:log',
] as const satisfies readonly (keyof BuildHandlers)[];
