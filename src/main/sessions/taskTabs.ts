/** A task's tabs (open and closed) and the agent sessions they hold. */

import type { TerminalDef, Task } from '../../shared/types';
import { taskWorkspaces } from '../../shared/workspaces';
import { folderPaths } from '../paths';

/** Every tab the task had: its closed tabs, then its open ones. */
function allTabs(task: Task): TerminalDef[] {
  return [...task.closedTerminals, ...task.terminals];
}

/** Whether the task has (or had) a tab of `kind`. */
export function hasTab(task: Task, kind: TerminalDef['kind']): boolean {
  return allTabs(task).some((t) => t.kind === kind);
}

/** The session ids of the task's tabs (open and closed), any kind, each once. */
export function tabSessionIds(task: Task): string[] {
  return [
    ...new Set(
      allTabs(task).flatMap((t) => (t.sessionId ? [t.sessionId] : [])),
    ),
  ];
}

/** The session ids of the task's Claude Code tabs (open and closed), each once. */
export function claudeSessionIds(task: Task): string[] {
  return [
    ...new Set(
      allTabs(task).flatMap((t) =>
        t.kind === 'claude' && t.sessionId ? [t.sessionId] : [],
      ),
    ),
  ];
}

/** The folders OpenCode records the task's sessions under: each worktree's path and its real path. */
export function opencodeDirs(task: Task): string[] {
  return [
    ...new Set(
      taskWorkspaces(task).flatMap((w) => folderPaths(w.worktreePath)),
    ),
  ];
}
