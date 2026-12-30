/**
 * Dreams as the app runs them: the store loaded, the runner on the pty host, the limit from OpenCode's database, and
 * the scheduler, swept once before its first check. `src/main.ts` passes the app's own pieces.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { AGENT_IDS } from '../../shared/agents';
import type { AttentionState } from '../../shared/attention';
import {
  brainTicked,
  dreamingOf,
  pruneDreaming,
  splitLegacyDreaming,
} from '../../shared/dreams';
import type { PulseSnapshot } from '../../shared/pulse';
import type { Repo, Task } from '../../shared/types';
import { HOME_ID } from '../../shared/workspaces';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import type { TurnAt } from '../sessions/claudeTranscript';
import { targetBranch } from '../services/azureRepos';
import type { GitClient } from '../services/GitClient';
import {
  claudeSessionTurns,
  opencodeSessionTurns,
} from '../sessions/taskSessions';
import { claudeSessionIds, hasTab, opencodeDirs } from '../sessions/taskTabs';
import { DreamRunner, type DreamRunnerDeps } from './DreamRunner';
import type { DreamStore } from './DreamStore';
import { unattendedConfig } from './dreamGit';
import type { limitChecks } from './limit';
import { tasksWithin, type TaskSessions } from './material';
import {
  brainSessions,
  startDreamScheduler,
  type DreamSchedulerDeps,
} from './scheduler';
import { mergeOf, readCode, type TaskMerge } from './taskCode';

/** The folder (under `dreamsDir`) of the empty hooks a code read's git calls use; a leftover goes in the sweep. */
const CODE_HOOKS_PREFIX = '.sweep-code-';

const AGENTS = ['claude', 'opencode'] as const;
/** The tabs that use the owner's agent licences. */
const AGENT_TABS: ReadonlySet<string> = new Set(AGENT_IDS);

/**
 * Some open task's agent tab last reported `working`. Only agent tabs of tasks count: every tab gets the attention
 * route in its environment (src/main.ts `terminalEnv`), so a shell could post a state too, and the brain terminal
 * is no task's. Brain jobs and PR descriptions run headless and have no tab.
 */
export function taskAgentWorking(
  tasks: Task[],
  state: (terminalId: string) => AttentionState | null,
): boolean {
  return tasks.some((t) =>
    t.terminals.some(
      (x) => AGENT_TABS.has(x.kind) && state(x.id) === 'working',
    ),
  );
}

type SessionReads = {
  sessionFile: (sessionId: string) => string | null;
  /** OpenCode's turns with their times (epoch ms), as Claude's carry them. */
  opencodeSessionTurns: (
    dirs: readonly string[],
    since: number,
  ) => TurnAt[][] | Promise<TurnAt[][]>;
  /** When the task's OpenCode session updated last changed (epoch ms); null when it has none. */
  opencodeUpdatedAt?: (
    dirs: readonly string[],
    since: number,
  ) => number | null | Promise<number | null>;
};

/**
 * Whether something of the task's sessions may have been said after `mark` (epoch ms): a Claude transcript written
 * after it, or an OpenCode session updated after it. Only a prefilter (`pickMaterial` decides), so any doubt (a file
 * that cannot be stat'ed, OpenCode's time unknown) says yes.
 */
async function changedAfter(
  t: Task,
  mark: number,
  read: SessionReads,
): Promise<boolean> {
  for (const id of claudeSessionIds(t)) {
    const file = read.sessionFile(id);
    if (!file) continue;
    const st = await fs.stat(file).catch(() => null);
    if (!st || st.mtimeMs > mark) return true;
  }
  if (!hasTab(t, 'opencode')) return false;
  if (!read.opencodeUpdatedAt) return true;
  try {
    const at = await read.opencodeUpdatedAt(
      opencodeDirs(t),
      Date.parse(t.createdAt) || 0,
    );
    return at !== null && at > mark;
  } catch {
    return true;
  }
}

/**
 * What was said in each stored task (open and finished) whose home is the repo. With `covered` (the repo's marks), a
 * task whose sessions did not change after its mark is left out unread: it would hold no new material.
 */
export async function dreamSessionsOf(
  tasks: Task[],
  repoId: string,
  read: SessionReads,
  covered?: Record<string, number>,
  /** Tasks it says yes to are read although their sessions did not change (a merge may be new material). */
  keep?: (taskId: string) => Promise<boolean>,
): Promise<TaskSessions[]> {
  const out: TaskSessions[] = [];
  for (const t of tasks) {
    if (t.repoId !== repoId) continue;
    const mark = covered?.[t.id];
    if (
      mark !== undefined &&
      !(await changedAfter(t, mark, read)) &&
      !(await keep?.(t.id))
    )
      continue;
    const id = Number(t.workItem?.id);
    out.push({
      taskId: t.id,
      label: t.workItem?.title ?? t.name,
      workItemId: Number.isInteger(id) ? id : null,
      createdAt: t.createdAt,
      agents: AGENTS.filter((a) => hasTab(t, a)),
      merge: null,
      sessions: [
        ...(await claudeSessionTurns(t, read.sessionFile)),
        ...(await opencodeSessionTurns(
          t,
          read.opencodeSessionTurns,
          '[dreams] OpenCode sessions not read',
        )),
      ],
    });
  }
  return out;
}

/** The task's completed pull request (the pulse's snapshot, else the stored one); null when there is none. */
async function completedPr(
  pulse: () => Promise<PulseSnapshot>,
  task: Task,
): Promise<{ id: number } | null> {
  const home = (await pulse().catch(() => null))?.tasks[task.id]?.find(
    (p) => p.workspaceId === HOME_ID,
  )?.pr;
  if (home?.status === 'completed') return home;
  return task.pullRequest?.status === 'completed' ? task.pullRequest : null;
}

/**
 * Whether the task may have merged code a dream has not read: its pull request completed or its branch is gone. Only
 * a prefilter (`dreamMergeOf` decides).
 */
async function mayBeMerged(
  d: Pick<Parameters<typeof dreamMergeOf>[0], 'tasks' | 'repos' | 'pulse'> & {
    git: Pick<GitClient, 'branchExists'>;
  },
  repoId: string,
  taskId: string,
): Promise<boolean> {
  const task = d.tasks().find((t) => t.id === taskId && t.repoId === repoId);
  const repo = d.repos().find((r) => r.id === repoId);
  if (!task || !repo || !task.branch) return false;
  try {
    if (await completedPr(d.pulse, task)) return true;
    return !(await d.git.branchExists(repo.path, task.branch));
  } catch {
    return false;
  }
}

/**
 * Where the task merged into the repo's PR target (not its code). Git runs only for a task whose pull request
 * completed (the pulse's snapshot, else the stored one) or whose branch is gone; any failure is null (a fixed phrase
 * is logged, never what git said).
 */
export async function dreamMergeOf(
  d: {
    tasks: () => Task[];
    repos: () => Repo[];
    git: Pick<GitClient, 'run' | 'branchExists'>;
    baseBranch: (repo: Repo) => Promise<string>;
    pulse: () => Promise<PulseSnapshot>;
    dreamsDir: string;
  },
  repoId: string,
  taskId: string,
): Promise<TaskMerge | null> {
  const task = d.tasks().find((t) => t.id === taskId && t.repoId === repoId);
  const repo = d.repos().find((r) => r.id === repoId);
  if (!task || !repo || !task.branch) return null;
  let hooks: string | null = null;
  try {
    const pr = await completedPr(d.pulse, task);
    if (!pr && (await d.git.branchExists(repo.path, task.branch))) return null;
    await fs.mkdir(d.dreamsDir, { recursive: true });
    hooks = await fs.mkdtemp(path.join(d.dreamsDir, CODE_HOOKS_PREFIX));
    const target = await d.baseBranch(repo);
    for (const targetRef of [`origin/${target}`, target]) {
      const merge = await mergeOf(d.git, repo.path, {
        targetRef,
        branch: task.branch,
        baseSha: task.baseSha,
        prId: pr?.id ?? task.pullRequest?.id ?? null,
        config: unattendedConfig(hooks),
      });
      if (merge) return merge;
    }
    return null;
  } catch {
    console.error('[dreams] the merge of a task could not be read');
    return null;
  } finally {
    if (hooks) await fs.rm(hooks, { recursive: true, force: true });
  }
}

/**
 * The repos with a task added, removed or changed since `seen` (each task as JSON, with its repo, by id), which is
 * brought up to date. A task moved to another repo counts for both.
 */
export function changedTaskRepos(
  seen: Map<string, { repoId: string | null; json: string }>,
  tasks: Task[],
): Set<string> {
  const repos = new Set<string>();
  const add = (id: string | null) => {
    if (id !== null) repos.add(id);
  };
  const ids = new Set<string>();
  for (const t of tasks) {
    ids.add(t.id);
    const json = JSON.stringify(t);
    const was = seen.get(t.id);
    if (was?.json === json) continue;
    add(t.repoId);
    if (was) add(was.repoId);
    seen.set(t.id, { repoId: t.repoId, json });
  }
  for (const [id, was] of seen)
    if (!ids.has(id)) {
      add(was.repoId);
      seen.delete(id);
    }
  return repos;
}

/**
 * Dreams of before 2026-11-21 had one setup for the whole app: it becomes one per project, once, here, where the
 * repos (and so their projects) are known. No project is switched on that had no repo switched on. Then the old
 * switch-off record goes to the project of its repo (to every project on its model when it names none), and repos
 * that are no longer their block's project's leave it.
 */
export async function toProjects(
  settings: Pick<DreamSchedulerDeps['settings'], 'get' | 'updateDreaming'>,
  store: Pick<DreamStore, 'adoptLegacySwitchedOff'>,
  repos: { id: string; connectionId: string | null }[],
  /** What a project dreams on now. */
  modelOf: (project: string) => string | null,
): Promise<void> {
  const legacy = settings.get().dreaming.legacy;
  // With no repo known (a repo list that did not load) the old setup is kept for the next start, not lost.
  const waits =
    legacy !== null &&
    repos.length === 0 &&
    Object.keys(legacy.repos).length > 0;
  if (!waits)
    await settings.updateDreaming((cur) =>
      pruneDreaming(
        {
          projects: {
            ...(cur.legacy ? splitLegacyDreaming(cur.legacy, repos) : {}),
            // A project set up since wins over the copy.
            ...cur.projects,
          },
          legacy: null,
        },
        repos,
      ),
    );
  // While the old setup waits, its switch-off record waits with it (it keeps every project off meanwhile).
  if (waits) return;
  await store.adoptLegacySwitchedOff((record) => {
    const home = repos.find((r) => r.id === record.repoId)?.connectionId;
    if (home) return [home];
    return Object.keys(settings.get().dreaming.projects).filter(
      (p) => modelOf(p) === record.chosen,
    );
  });
}

/** What the page says of an ask whose run a quit ended. */
export const ASK_LEFT_BY_QUIT =
  'Shellie was closed while the change was being made';

export async function startDreams(
  d: Pick<
    DreamSchedulerDeps,
    | 'settings'
    | 'models'
    | 'idleSeconds'
    | 'onBattery'
    | 'agentWorking'
    | 'broadcast'
    | 'dreamsDir'
    | 'event'
    | 'brainDirs'
    | 'repoHeld'
    | 'dreamsWith'
    | 'budgetStops'
  > &
    Pick<DreamRunnerDeps, 'git' | 'platform' | 'run' | 'onUsed'> & {
      store: DreamStore;
      reader: Pick<
        OpenCodeAsk,
        'sessionModels' | 'sessionTurns' | 'latestSession'
      >;
      /** The day's limit, the one `dream:get` shows the usage of. */
      limit: ReturnType<typeof limitChecks>;
      tasks: () => Task[];
      repos: () => Repo[];
      sessionFile: (sessionId: string) => string | null;
      /** The repo's configured base (`origin/main`), as a new task starts from it. */
      configBase: (repoPath: string) => Promise<string>;
      /** The pull requests of the tasks, as the pulse last saw them. */
      pulse: () => Promise<PulseSnapshot>;
      /**
       * The brain of the repo's project a dream may read and change: null when there is none, it is archived, or its
       * skills are newer than this Shellie knows.
       */
      brainOf: DreamRunnerDeps['brainOf'];
      pinnedWays: DreamRunnerDeps['pinnedWays'];
    },
) {
  await d.store.load();
  // A run of `dream:adjust` does not outlive the app: the next ask rebuilds the worktree it may have left changed.
  await d.store
    .clearLeftAsks(ASK_LEFT_BY_QUIT)
    .catch((e: unknown) =>
      console.error('[dreams] an ask left by a quit was not cleared', e),
    );
  await toProjects(
    d.settings,
    d.store,
    d.repos(),
    (p) => d.dreamsWith(p)?.model ?? null,
  ).catch((e: unknown) =>
    console.error('[dreams] the dream settings were not moved to projects', e),
  );
  const now = Date.now;
  const checks = d.limit;
  const sessionsOf = (
    repoId: string,
    covered?: Record<string, number>,
    keep?: (taskId: string) => Promise<boolean>,
  ) =>
    dreamSessionsOf(
      d.tasks(),
      repoId,
      {
        sessionFile: d.sessionFile,
        opencodeSessionTurns: (dirs, since) =>
          d.reader.sessionTurns(dirs, since),
        opencodeUpdatedAt: async (dirs, since) =>
          (await d.reader.latestSession(dirs, since))?.updatedAt ?? null,
      },
      covered,
      keep,
    );
  // The PR target, as a task's pull request resolves it from its base.
  const baseBranch = async (repo: { path: string }) =>
    targetBranch(
      await d.configBase(repo.path),
      await d.git.remotes(repo.path).catch(() => []),
    );
  const mergeOfTask = (repoId: string, t: TaskSessions) =>
    dreamMergeOf({ ...d, baseBranch }, repoId, t.taskId);
  const mayBe = (repoId: string, taskId: string) =>
    mayBeMerged(d, repoId, taskId);
  const settingsOf = (repoId: string) => {
    const project = d.repos().find((x) => x.id === repoId)?.connectionId;
    return project
      ? dreamingOf(d.settings.get().dreaming, project).repos[repoId]
      : undefined;
  };
  // The repo's brain only with its brain tick on, confirmed for that very brain.
  const brainOf = (repoId: string) => {
    const b = d.brainOf(repoId);
    return brainTicked(settingsOf(repoId), b?.id ?? null) ? b : null;
  };
  const runner: DreamRunner = new DreamRunner({
    git: d.git,
    platform: d.platform,
    run: d.run,
    ...(d.onUsed ? { onUsed: d.onUsed } : {}),
    store: d.store,
    dreamsDir: d.dreamsDir,
    // Read as the scheduler reads it, so a task merged without new turns reaches the dream too.
    sessionsOf: (repoId, o) =>
      o.brain
        ? brainSessions(
            { sessionsOf, mergeOf: mergeOfTask, mayBeMerged: mayBe },
            repoId,
            { covered: d.store.repo(repoId).covered, merged: o.merged },
            o.catchUp,
          )
        : sessionsOf(repoId),
    readCode: (repoPath, config, merge) =>
      readCode(d.git, repoPath, config, merge),
    sessionModels: (id) => d.reader.sessionModels(id),
    dreamTokens: (since, until) =>
      checks.tokens(runner.running()?.project ?? '', since, until),
    baseBranch,
    now,
    overLimit: () => {
      const r = runner.running();
      return checks.overLimitFor(
        r?.project ?? '',
        r?.startedAt ?? now(),
        r?.asked,
      );
    },
    folders: (repoId) => {
      const r = settingsOf(repoId);
      return r?.on ? r.folders : [];
    },
    brainOf,
    pinnedWays: d.pinnedWays,
    pickOptions: (repoId) => {
      const state = d.store.repo(repoId);
      const brain = brainOf(repoId) !== null;
      return {
        merged: state.merged,
        brain,
        // A dream the daily limit stopped is not made again as large.
        max: tasksWithin(state.overLimit),
        // The first dream of the brain reads the past work again, once.
        catchUp: brain && state.brainSince === null,
      };
    },
  });
  const scheduler = startDreamScheduler({
    ...d,
    store: d.store,
    runner,
    repos: () =>
      d.repos().map(({ id, name, path, connectionId }) => ({
        id,
        name,
        path,
        connectionId,
      })),
    sessionsOf,
    mergeOf: mergeOfTask,
    mayBeMerged: mayBe,
    brainIdOf: (repoId) => d.brainOf(repoId)?.id ?? null,
    limit: checks,
    now,
  });
  // Queued before the first check.
  void scheduler
    .sweep()
    .catch((e: unknown) => console.error('[dreams] sweep failed', e));
  return scheduler;
}
