import type { Repo, TaskSummary, TerminalDef } from '../../shared/types';
import type { WorkspaceView } from '../../shared/workspaces';
import type { LeakWatch } from '../secrets/LeakWatch';
import type { GatedConfig } from '../services/commandsFor';
import type { AgentLaunch } from './agentLaunch';
import type { TaskOps } from './taskOps';
import type { TaskPulls } from './taskPulls';
import type { TaskSetup } from './taskSetup';

/**
 * What works on tasks, as the windows use it. There is one of each per app: a bot that made its own would not see the
 * claims and the setups of the other, and two could work on one task at once.
 */
export type TaskServices = {
  ops: TaskOps;
  setup: TaskSetup;
  pulls: TaskPulls;
  launch: AgentLaunch;
  /**
   * Opens a Claude Code tab in the task, as the person's own. `session`: the conversation it goes on in; null starts a
   * new one. A tab that has that session already is given back as it is.
   */
  openClaude: (taskId: string, session: string | null) => Promise<TerminalDef>;
  /**
   * The same with OpenCode, with the person's own settings and permissions. `model`: the one that conversation was
   * with, which OpenCode would else change for the person's own. A new conversation starts with it too.
   */
  openOpencode: (
    taskId: string,
    session: string | null,
    model: string,
  ) => Promise<TerminalDef>;
  /**
   * Closes the task's tabs that have this conversation, and those in `also` by their id, for good. Resolves once their processes are gone, and throws,
   * in words for the person, when one is still there after a while: the tab then stays on the task.
   */
  closeAgentTab: (
    taskId: string,
    session: string | null,
    also?: readonly string[],
  ) => Promise<void>;
  /**
   * Whether anybody wrote in this conversation after `at` (epoch ms), or in another one that its tab went on with, as
   * after `/clear`. Null when that cannot be told.
   */
  wroteSince: (
    taskId: string,
    session: string,
    at: number,
  ) => Promise<boolean | null>;
  /** When a person last did something in the task or an agent's tab there last printed; null when neither is known. */
  activeAt: (taskId: string) => number | null;
  /** What may run of a repository's settings on this computer. */
  commandsFor: (repo: Repo) => Promise<GatedConfig>;
  /** What a repository's tests get in their environment on Development, as its Tests tab does. */
  testsEnv: (repo: Repo) => Record<string, string>;
  /** What a workspace's branch did since its base; null when git cannot say. */
  summaryOf: (
    w: Pick<WorkspaceView, 'worktreePath' | 'baseRef' | 'baseSha' | 'branch'>,
  ) => Promise<TaskSummary | null>;
  /**
   * Takes a task away, folders and branches, when it is proven that it holds nothing of anybody: the only removal that
   * nobody confirmed. `stays`: something is in it, a person has a terminal open there, or it cannot be told. `later`:
   * its setup still runs, or something else is at it, so ask again.
   */
  removeEmpty: (taskId: string) => Promise<'removed' | 'stays' | 'later'>;
  /** Counts a stretch in which Claude Code worked on the task, in epoch ms; the same one twice counts once. */
  addHours: (taskId: string, worked: [number, number]) => Promise<void>;
  /** Finds the stored secrets of a task's repositories in a text. */
  leaks: Pick<LeakWatch, 'prepare' | 'mask'>;
};

/** What a bot that builds in a task means for the windows' own actions on it. */
export type TaskBuilds = {
  /** Why a person cannot finish the task now, as the bot works on it or may do so; null when they can. */
  whyNotFinish: (taskId: string) => string | null;
  /** What the bot last said it did in the task, or why it stopped; null when it did not work there. */
  reportOf: (taskId: string) => string | null;
  /** Why the project's connection cannot be removed now, as a build needs it; null when it can. */
  whyNotDisconnect: (project: string) => Promise<string | null>;
  /**
   * The person discards the task: resolves when the bot has let go of its folders. What it gives is called with
   * whether the task is gone; until then the bot does not go on.
   */
  discarding: (taskId: string) => Promise<(gone: boolean) => void>;
};

/** For a build this Shellie cannot read: there is no page of it to take the task over on. */
export const buildUnreadHere = (isOfTask: boolean): string =>
  isOfTask
    ? 'A newer Shellie began a build in this task, and this one cannot read it. Update Shellie, then finish the task.'
    : 'A newer Shellie began a build in this project, and this one cannot read in which task. Update Shellie, then finish the task.';
