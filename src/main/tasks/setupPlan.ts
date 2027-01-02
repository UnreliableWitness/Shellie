import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AGENTS, type AgentId, apmTargetsOfList } from '../../shared/agents';
import { setupAgents } from '../../shared/setupSummary';
import type { Brain } from '../../shared/brain';
import {
  NO_REPO_TASK_MD_NOTE,
  renderTaskMd,
  TASK_MD_NOTE,
  withItemState,
} from '../../shared/naming';
import { errorMessage } from '../../shared/errors';
import { appliedStartSettings } from '../../shared/startSettings';
import { tabsWithAgent } from '../../shared/terminals';
import { isAgentKind } from '../../shared/terminalFailure';
import type { ItemDetails, StateCategory } from '../../shared/tracker';
import type {
  Connection,
  Repo,
  ShellieConfig,
  StartSettings,
  Task,
  TerminalDef,
} from '../../shared/types';
import {
  activeHome,
  isReopening,
  taskConnectionId,
  taskWorkspaces,
} from '../../shared/workspaces';
import { withTimeout } from '../async';
import { contextBrain } from '../brain/context';
import { taskFileOf } from '../docs/worktreeFiles';
import { pathExists } from '../fsRetry';
import type { Platform } from '../platform/Platform';
import {
  type BriefRepository,
  briefRepositories,
  newRepoCommits,
} from '../projects/briefRepositories';
import { localFilesOf } from '../projects/localFiles';
import type { RemoteUrl } from '../projects/remotes';
import { readApmYmlTargets } from '../services/apmYml';
import {
  type GatedConfig,
  setupOf,
  setupWaitLineOf,
  setupWaitOf,
  setupWaits,
} from '../services/commandsFor';
import type { ConnectionStore } from '../services/ConnectionStore';
import type { GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { ExtraRestore, SetupPlan } from '../services/SetupRunner';
import {
  isSameUser,
  planStartUpdate,
  stateCategoryOf,
} from '../services/workItemStart';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import type { ItemsPart } from '../trackers/Tracker';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';
import { rewriteBriefHead } from '../workspaces/useRepository';
import { itemKeyOf } from './itemKeyOf';
import type { TaskOps } from './taskOps';

/** The work item for task.md; undefined when there is none or Azure DevOps does not answer in time, so setup goes on. */
const WORK_ITEM_DETAILS_TIMEOUT_MS = 8_000;

/** The whole read behind the setup step's label (item and states); past it the step keeps its old wording. */
const START_LABEL_TIMEOUT_MS = 3_000;

/** How long the update step trusts the label's read; an older one is read again. */
const START_READ_MAX_AGE_MS = 60_000;

type StartRead = {
  detail: string;
  current: Awaited<ReturnType<ItemsPart['forStart']>>;
  states: Parameters<typeof planStartUpdate>[1];
  at: number;
};

/** A new tab of an agent; Claude's gets a session id of its own, so Restart resumes it. */
export const agentTerminal = (agent: AgentId, model?: string): TerminalDef => ({
  id: randomUUID(),
  kind: agent,
  label: AGENTS[agent].tab,
  ...(agent === 'claude' ? { sessionId: randomUUID() } : {}),
  ...(model ? { model } : {}),
});

/** The name of the tab that runs a task's setup commands. */
export const SETUP_TAB = 'Setup';

/** The Setup tab, last in the row, running the task's setup commands. */
export const setupTerminal = (commands: string[]): TerminalDef => ({
  id: randomUUID(),
  kind: 'run',
  label: SETUP_TAB,
  setupCommands: commands,
});

/** A task's tabs without its Setup tab: setup commands never run again by themselves. */
export const withoutSetupTab = (defs: TerminalDef[]) =>
  defs.filter((d) => !d.setupCommands);

/** apm targets: the harness of each tab, in order, once. */
const apmTargetsFor = (defs: TerminalDef[]): string[] => [
  ...new Set(defs.flatMap((d) => (isAgentKind(d.kind) ? [d.kind] : []))),
];

/**
 * The tab targets narrowed to those the repo's apm.yml declares (#135): APM writes the packages' agent files
 * unchanged, so a target the package was not written for can leave files its harness refuses to start with.
 */
const apmTargetsInApmYml = async (repoPath: string, targets: string[]) => {
  const declared = await readApmYmlTargets(repoPath);
  if (!declared) return targets;
  const kept = targets.filter((t) => declared.includes(t));
  const dropped = targets.filter((t) => !declared.includes(t));
  if (dropped.length > 0)
    console.info(
      kept.length > 0
        ? `[apm] skipping ${dropped.join(', ')}: apm.yml targets [${declared.join(', ')}]`
        : `[apm] apm.yml targets [${declared.join(', ')}] match no open tab`,
    );
  return kept;
};

/** What apm installs for in a repository when `agents` work there: `apm` is its setting, as it may run here. */
export const packageTargets = async (
  repoPath: string,
  apm: ShellieConfig['apm'],
  agents: string[],
): Promise<string[]> =>
  apm === false || !(await pathExists(path.join(repoPath, 'apm.yml')))
    ? []
    : apm
      ? apmTargetsOfList(apm, agents)
      : apmTargetsInApmYml(repoPath, agents);

/**
 * Why an item can no longer be started for `user`: somebody else has it, it was closed, or it was started without
 * being theirs. Null when it is to do, or started and theirs, or by this very task (a start that is done again).
 */
const takenSince = (
  current: Awaited<ReturnType<ItemsPart['forStart']>>,
  category: StateCategory | null,
  user: string | null,
  /** The state an earlier start of this task gave it, and who had it before that. */
  known: { state: string | null; assignee: string | null },
): string | null => {
  const { state, assignedTo, closed } = current;
  const mine =
    isSameUser(assignedTo, user) || isSameUser(assignedTo, known.assignee);
  if (assignedTo && !mine) return 'is assigned to somebody else now';
  if (closed || category === 'done' || category === 'removed')
    return 'is closed now';
  const isStarted = mine || state === known.state;
  if (category === 'todo' || (category === 'doing' && isStarted)) return null;
  return category === 'doing'
    ? 'was started meanwhile'
    : `is in the state "${state}" now`;
};

/** The work item is somebody else's by now, or closed: starting it again later changes nothing. */
export class ItemTaken extends Error {}

/** What the setup needs of the brain it writes into the brief. */
const planBrain = (b: Brain): NonNullable<SetupPlan['brain']> => ({
  id: b.id,
  name: b.name,
  path: b.path,
  templatesVersion: b.templatesVersion,
});

export type SetupPlanDeps = {
  ops: Pick<TaskOps, 'taskById' | 'mutateTask'>;
  repos: Pick<RepoRegistry, 'find' | 'get' | 'list'>;
  connections: Pick<ConnectionStore, 'find' | 'get'>;
  tracker: (connectionId: string) => ReturnType<TrackerRegistry['tracker']>;
  git: Pick<GitClient, 'run'>;
  /** The address of a folder's `origin`. */
  remoteUrl: RemoteUrl;
  platform: Pick<Platform, 'shellLabel' | 'cloneDir'>;
  /** A repository's config with the commands that may run on this computer. */
  commandsFor: (
    repo: Repo,
    opts?: { lenient?: boolean },
  ) => Promise<GatedConfig>;
  /** The brain of a connection's project (the connection's own when none is named). */
  brainFor: (
    connectionId: string | null,
    project: string | null | undefined,
  ) => Brain | null;
  /** The brain of the task's project. */
  brainOf: (task: Task) => Brain | null;
  /** Whether Claude Code saved a session for this folder. */
  hasSessionsIn: (folder: string) => boolean;
  /** Signs in again and stores whom the connection's token belongs to. */
  verifyConnection: (connectionId: string) => Promise<Connection>;
  telemetry: Pick<Telemetry, 'event'>;
};

/**
 * What setting up a task will do, read from its repository, project and work item: the plan the setup runs, the tabs
 * it opens, the work item it starts and the brief it writes. It runs nothing itself; `taskSetup.ts` does.
 */
export function createSetupPlans(deps: SetupPlanDeps) {
  const { ops, repos, connections, tracker, git, remoteUrl, platform } = deps;
  const { commandsFor, brainFor, brainOf, hasSessionsIn } = deps;
  const { verifyConnection, telemetry: tel } = deps;
  const { taskById, mutateTask } = ops;

  /** The start settings for a task's work item: its repo's own, else those of the project the work item is in. */
  const startSettingsFor = (task: Task, repo: Repo) =>
    appliedStartSettings(
      repo,
      connections.find(taskConnectionId(task, [repo])),
    );

  const initialTerminals = (task: Task): TerminalDef[] => {
    const defs: TerminalDef[] = setupAgents(task.setup).map((id) =>
      agentTerminal(id, task.setup.agentModels?.[id]),
    );
    if (task.setup.openShell)
      defs.push({
        id: randomUUID(),
        kind: 'shell',
        label: platform.shellLabel,
      });
    return defs;
  };

  /**
   * The tabs a reopened task gets back: those it had at Finish, or for tasks finished before that was kept, the
   * ones setup opens. A Claude tab without a session id continues the folder's latest session when there is one.
   * A Reopen that named an agent (`reopenAgent`) gets that agent in place of the agent tabs the task had.
   */
  const restoredTerminals = (task: Task): TerminalDef[] => {
    const had =
      task.closedTerminals.length > 0
        ? withoutSetupTab(task.closedTerminals)
        : initialTerminals(task).map((d): TerminalDef => {
            const { sessionId: _, ...rest } = d as TerminalDef;
            return rest;
          });
    const agent = task.reopenAgent;
    const defs = agent
      ? tabsWithAgent(had, agent, () => agentTerminal(agent))
      : had;
    return defs.map((d) =>
      d.kind === 'claude' &&
      !d.sessionId &&
      !hasSessionsIn(activeHome(task).worktreePath)
        ? { ...d, sessionId: randomUUID() }
        : d,
    );
  };

  /** The other repos a reopen makes again, each with its own .shellie.yml copies and setup commands. */
  const extraRestores = async (
    task: Task,
    waits: string[],
    waitedRepos: string[],
  ): Promise<ExtraRestore[]> => {
    const out: ExtraRestore[] = [];
    for (const w of task.extraWorkspaces) {
      if (w.dropped || w.reopen === null) continue;
      const repo = repos.get(w.repoId);
      const { config, gate } = await commandsFor(repo);
      if (setupWaits(repo, gate)) {
        waits.push(setupWaitOf(repo.name));
        waitedRepos.push(repo.id);
      }
      out.push({
        workspaceId: w.id,
        repoId: repo.id,
        repoName: repo.name,
        repoPath: repo.path,
        worktreePath: w.worktreePath,
        branch: w.branch,
        from: w.reopen.from,
        copy: task.setup.copy ? config.copy : [],
        copyAgentConfig: task.setup.copy && config.copyAgentConfig !== false,
        localFiles: localFilesOf(repo),
        commands: config.setup,
      });
    }
    return out;
  };

  const workItemDetails = async (
    task: Task,
    repo: Repo,
  ): Promise<ItemDetails | undefined> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!task.workItem || !connectionId) return undefined;
    try {
      const connection = connections.get(connectionId);
      return await withTimeout(
        tracker(connection.id)
          .items.details(itemKeyOf(task, connection))
          .then((d) =>
            d.headline.length + d.texts.length + d.other.length > 0
              ? d
              : undefined,
          ),
        WORK_ITEM_DETAILS_TIMEOUT_MS,
        () => undefined,
      );
    } catch {
      return undefined;
    }
  };

  /**
   * The brain whose context task.md gets: of the work item's project (as Azure DevOps says, else as stored, else
   * the connection's). A project learned from Azure DevOps is stored on the task's work item. A task without a work
   * item gets its connection's project's (#359).
   */
  const setupBrain = async (
    task: Task,
    repo: Repo,
    details: ItemDetails | undefined,
  ): Promise<SetupPlan['brain']> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!connectionId) return undefined;
    const learned = task.workItem ? details?.place : undefined;
    if (
      typeof learned === 'string' &&
      learned &&
      task.workItem?.project !== learned
    )
      await mutateTask(task.id, (t) => {
        if (t.workItem) t.workItem.project = learned;
      });
    const b = contextBrain(
      brainFor(
        connectionId,
        (typeof learned === 'string' && learned) || task.workItem?.project,
      ),
    );
    return b ? planBrain(b) : undefined;
  };

  /** A task without a repo (#225): its scratch folder, task.md with the project's brain, and its tabs. */
  const noRepoPlan = (
    task: Task,
    repositories?: BriefRepository[],
  ): SetupPlan => {
    const defs = initialTerminals(task);
    const b = brainOf(task);
    return {
      taskId: task.id,
      repoPath: '',
      worktreePath: task.worktreePath,
      branch: '',
      baseRef: '',
      copy: [],
      commands: [],
      taskMd: renderTaskMd(task, {}, undefined, repositories),
      taskFilePath: taskFileOf(task),
      startTerminalsLabel:
        defs.length > 0 ? defs.map((d) => d.label).join(', ') : null,
      updateWorkItem: false,
      noRepo: true,
      ...(b?.options.contextInTaskMd ? { brain: planBrain(b) } : {}),
    };
  };

  /**
   * The work item and its states as Start reads them, with what the work item step will do by the rule Start uses;
   * undefined when the item or its states are not known. The update step reuses the read (#565).
   */
  const startRead = async (
    task: Task,
    repo: Repo,
    startSettings: StartSettings,
  ): Promise<StartRead | undefined> => {
    const connectionId = taskConnectionId(task, [repo]);
    if (!task.workItem || !connectionId) return undefined;
    if (!startSettings.moveToInProgress && !startSettings.assignToMe)
      return undefined;
    try {
      const connection = connections.get(connectionId);
      const client = tracker(connection.id);
      const user = connection.userUniqueName;
      if (startSettings.assignToMe && !user) return undefined;
      // One budget for the whole read: a slow tracker never holds Start up for a label.
      return await withTimeout(
        (async () => {
          const current = await client.items.forStart(
            itemKeyOf(task, connection),
          );
          const states = await client.items.typeStates(
            connection.project,
            current.type,
          );
          const { detail } = planStartUpdate(
            current,
            states,
            startSettings,
            user,
            connection.provider,
          );
          return { detail, current, states, at: Date.now() };
        })(),
        START_LABEL_TIMEOUT_MS,
        () => undefined,
      );
    } catch {
      return undefined;
    }
  };

  /** Whether starting the task changes its work item: it has one here, and its start settings ask for something. */
  const startsItem = (task: Task, repo: Repo): boolean => {
    const { moveToInProgress, assignToMe } = startSettingsFor(task, repo);
    return Boolean(
      task.workItem &&
      taskConnectionId(task, [repo]) &&
      (moveToInProgress || assignToMe),
    );
  };

  /**
   * Starts the work item of a task with a repository: its state, and assigned to this person when nobody has it, by
   * the project's start settings. Gives the state it is in then. What the tracker refuses is thrown. `read`: the
   * label's read, used when it is fresh. `unlessTaken`: an item that is no longer free to start (`takenSince`) is left
   * alone and `ItemTaken` is thrown; a sign-in that cannot be looked up is thrown too. `assignee`: who may have it
   * beside this person.
   */
  const startWorkItem = async (
    task: Task,
    o: {
      read?: StartRead;
      unlessTaken?: boolean;
      assignee?: string | null;
    } = {},
  ): Promise<{ detail: string; state: string; moved: boolean }> => {
    try {
      const repo = repos.get(task.repoId!);
      const connection = connections.get(taskConnectionId(task, [repo])!);
      const startSettings = startSettingsFor(task, repo);
      const client = tracker(connection.id);
      const key = itemKeyOf(task, connection);
      const fresh =
        o.read && Date.now() - o.read.at < START_READ_MAX_AGE_MS
          ? o.read
          : undefined;
      const current =
        fresh?.current ??
        (await (o.unlessTaken
          ? client.items.forStart(key, { fresh: true })
          : client.items.forStart(key)));
      const states =
        fresh?.states ??
        (await client.items.typeStates(connection.project, current.type));
      // Connections saved before the unique name was stored have none; look it up once.
      let user = connection.userUniqueName;
      if (!user && (startSettings.assignToMe || o.unlessTaken))
        user = await verifyConnection(connection.id)
          .then((c) => c.userUniqueName)
          .catch((e: unknown) => {
            if (o.unlessTaken) throw e;
            return null;
          });
      if (o.unlessTaken) {
        const taken = takenSince(
          current,
          stateCategoryOf(
            current.state,
            states,
            connection.provider === 'github',
          ),
          user,
          {
            state: task.itemStart?.state ?? null,
            assignee: o.assignee ?? null,
          },
        );
        if (taken)
          throw new ItemTaken(
            `The work item ${taken}, so it was left as it is.`,
          );
      }
      const category = stateCategoryOf(
        current.state,
        states,
        connection.provider === 'github',
      );
      // A task can have an item that is closed already; Shellie never moves or assigns one.
      if (current.closed || category === 'done' || category === 'removed')
        return {
          detail: 'It is closed, so it was left as it is.',
          state: current.state,
          moved: false,
        };
      const plan = planStartUpdate(
        current,
        states,
        startSettings,
        user,
        connection.provider,
      );
      // Before the write: after a crash the item is started, and nothing else tells by whom.
      if (o.unlessTaken && (plan.state || plan.assignTo))
        await mutateTask(task.id, (t) => {
          t.itemStart = {
            state: plan.state ?? t.itemStart?.state ?? null,
            assigned: plan.assignTo ?? t.itemStart?.assigned ?? null,
          };
        });
      if (plan.state || plan.assignTo)
        await client.items.update(key, {
          ...(plan.state ? { state: plan.state } : {}),
          ...(plan.assignTo ? { assignedTo: plan.assignTo } : {}),
        });
      tel.event('workitem.startUpdated', {
        moved: Boolean(plan.state),
        assigned: Boolean(plan.assignTo),
      });
      return {
        detail: plan.detail,
        state: plan.state ?? current.state,
        moved: plan.state !== null,
      };
    } catch (e) {
      tel.event('workitem.startUpdated', { failed: true });
      throw e;
    }
  };

  /** The home's setup commands from the project waited for a yes when the task was set up. */
  const homeWaited = (task: Task): boolean =>
    task.repoId !== null &&
    (task.setup.waitedRepos ?? []).includes(task.repoId);

  /** Remembers that these repositories' setup waited for a yes in the task: a setup by hand then runs what is accepted. */
  const setupWaited = async (taskId: string, repoIds: string[]) => {
    const known = taskById(taskId).setup.waitedRepos ?? [];
    if (repoIds.every((id) => known.includes(id))) return;
    await mutateTask(taskId, (t) => {
      t.setup.waitedRepos = [
        ...new Set([...(t.setup.waitedRepos ?? []), ...repoIds]),
      ];
    });
  };

  /**
   * The setup plan, with the work item read behind its label for the update step to reuse. `first`: the task's first
   * setup, not a retry. `homeWaits`: the home's own setup commands wait for a yes, so this setup does not run them.
   */
  const buildPlan = async (
    task: Task,
    first: boolean,
  ): Promise<{ plan: SetupPlan; read?: StartRead; homeWaits: boolean }> => {
    // A task folder's brief lists the project's repositories; the commits seen for the first time are stored now.
    // Read beside the work item and the config: a slow remote must not hold Start up twice.
    const listing = briefListOf(task.id).catch(() => undefined);
    if (task.repoId === null)
      return { plan: noRepoPlan(task, await listing), homeWaits: false };
    const repo = repos.get(task.repoId);
    const reopening = isReopening(task);
    const startSettings = startSettingsFor(task, repo);
    // Side by side, so Start waits for the slowest read and not for all of them.
    const [{ config, gate }, details, read, repositories] = await Promise.all([
      commandsFor(repo),
      workItemDetails(task, repo),
      // An item that is started later is read then.
      reopening || task.setup.itemLater
        ? undefined
        : startRead(task, repo, startSettings),
      listing,
    ]);
    const brainOfTask = await setupBrain(task, repo, details);
    const defs = reopening ? restoredTerminals(task) : initialTerminals(task);
    const repoPaths = Object.fromEntries(
      taskWorkspaces(task).flatMap((w) => {
        try {
          return [[w.repoId, repos.get(w.repoId).path]];
        } catch {
          return [];
        }
      }),
    );
    const updateDetail = read?.detail;
    // The repositories whose page commands nobody accepted here: setup says so, and runs none of them.
    const homeRuns = !(reopening && task.reopen === null);
    const waitedRepos: string[] = [];
    const homeWaits = homeRuns && setupWaits(repo, gate);
    if (homeWaits) waitedRepos.push(repo.id);
    const commands = setupOf(config, task.setup.commands, homeWaited(task));
    // Only the home repository installs agent packages, so only its line names them.
    const homeLine = homeRuns ? setupWaitLineOf(repo, gate) : null;
    const waits = homeLine ? [homeLine] : [];
    // Once per task, when it first starts. Counts per state only: no repository, command or name.
    if (first && !reopening)
      tel.event('commands.gate', undefined, {
        file: gate.state === 'file' ? 1 : 0,
        accepted: gate.state === 'accepted' ? 1 : 0,
        waiting: gate.state === 'waiting' ? 1 : 0,
        never: gate.state === 'never' ? 1 : 0,
      });
    const restores = reopening
      ? await extraRestores(task, waits, waitedRepos)
      : undefined;
    await setupWaited(task.id, waitedRepos);
    const taskMdOf = (d: ItemDetails | undefined = details) =>
      renderTaskMd(task, repoPaths, d, repositories);
    const plan: SetupPlan = {
      taskId: task.id,
      repoId: repo.id,
      repoPath: repo.path,
      worktreePath: task.worktreePath,
      branch: task.branch,
      baseRef: task.baseRef,
      copy: task.setup.copy ? config.copy : [],
      copyAgentConfig: task.setup.copy && config.copyAgentConfig !== false,
      localFiles: localFilesOf(repo),
      commands,
      cloneNodeModules:
        Boolean(platform.cloneDir) &&
        commands.some((c) => c.trim() === 'npm ci'),
      apmTargets: await packageTargets(repo.path, config.apm, [
        ...new Set([
          ...apmTargetsFor(defs),
          // It builds without a tab.
          ...(task.botAgent ? [task.botAgent] : []),
        ]),
      ]),
      taskMd: taskMdOf(),
      taskFilePath: taskFileOf(task),
      taskMdMovedTo: (state) =>
        taskMdOf(details && withItemState(details, state)),
      startTerminalsLabel:
        defs.length > 0 ? defs.map((d) => d.label).join(', ') : null,
      ...(updateDetail ? { updateDetail } : {}),
      // A reopened task leaves its work item alone.
      updateWorkItem:
        !reopening && !task.setup.itemLater && startsItem(task, repo),
      ...(task.reopen
        ? { restore: { from: task.reopen.from } }
        : task.existingBranch
          ? { restore: { from: null } }
          : {}),
      ...(reopening
        ? {
            // Only workspaces Reopen marked are made again; the home's mark is absent when dropped or kept.
            skipHome: task.reopen === null,
            extraRestores: restores,
          }
        : {}),
      ...(waits.length > 0 ? { commandsWait: waits } : {}),
      ...(brainOfTask ? { brain: brainOfTask } : {}),
    };
    return { plan, homeWaits, ...(read ? { read } : {}) };
  };

  /** Where the project's repositories are read for `task`: its connection's folders and its brain's pages. */
  const projectReads = (task: Task | null) => ({
    repos: repos.list(),
    pagesDir: task ? (brainOf(task)?.path ?? null) : null,
    remotes: {
      remoteUrl,
    },
  });

  /**
   * The project's repositories for a task folder's brief, with the commit each was first given; the commits seen for
   * the first time are stored in `repoCommits`. Undefined for a task made before task folders and a task with no
   * project. A failure to read them never stops a brief: it is written without the list.
   */
  const briefListOf = async (
    taskId: string,
  ): Promise<BriefRepository[] | undefined> => {
    const task = taskById(taskId);
    if (!task.taskFolder) return undefined;
    const connectionId = taskConnectionId(task, repos.list());
    if (!connectionId) return undefined;
    try {
      const listed = await briefRepositories(connectionId, task, {
        ...projectReads(task),
        head: async (dir) => (await git.run(dir, ['rev-parse', 'HEAD'])).trim(),
      });
      // Read again: a use may have stored a commit meanwhile, and the first one stays.
      await mutateTask(taskId, (t) => {
        const next = newRepoCommits(t, listed);
        if (next) t.repoCommits = next;
      });
      const kept = taskById(taskId).repoCommits;
      return listed.map((r) => ({ ...r, commit: kept[r.repoId] ?? r.commit }));
    } catch (e) {
      console.warn('[brief] repositories not listed', errorMessage(e));
      return undefined;
    }
  };

  /**
   * Rewrites a task-folder task's task.md with today's head (its workspaces, the project's repositories, the
   * instructions), keeping what follows Shellie's note: the work item, the brain's Context, the dream and the person's
   * notes. Run after each `shellie use` and on Reopen. A task made before task folders, and a file whose note line was
   * edited away, are left as they are.
   */
  const writeBrief = async (taskId: string): Promise<void> => {
    if (!taskById(taskId).taskFolder) return;
    const repositories = await briefListOf(taskId);
    const task = taskById(taskId);
    const file = taskFileOf(task);
    const repoPaths = Object.fromEntries(
      taskWorkspaces(task).flatMap((w) => {
        const r = repos.find(w.repoId);
        return r ? [[w.repoId, r.path]] : [];
      }),
    );
    const head = renderTaskMd(
      { ...task, dreamBriefing: undefined, agreed: undefined },
      repoPaths,
      undefined,
      repositories,
    );
    const old = await fs.readFile(file, 'utf8').catch(() => null);
    const next =
      old === null
        ? renderTaskMd(task, repoPaths, undefined, repositories)
        : rewriteBriefHead(old, head, [TASK_MD_NOTE, NO_REPO_TASK_MD_NOTE]);
    if (next === null || next === old) return;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, next, 'utf8');
  };

  return {
    initialTerminals,
    restoredTerminals,
    startsItem,
    startWorkItem,
    homeWaited,
    setupWaited,
    buildPlan,
    projectReads,
    writeBrief,
  };
}
