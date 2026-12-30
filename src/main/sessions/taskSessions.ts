/**
 * What was said in a task's agent sessions (Claude Code and OpenCode), for its lessons at Finish and for dreams.
 * Shellie's own PR-description requests and their answers are never part of it.
 */

import type { Task } from '../../shared/types';
import type { Turn } from '../brain/sessionDigest';
import { withoutPrRequests } from '../prDraft/protocol';
import { readClaudeTurns, type TurnAt } from './claudeTranscript';
import { claudeSessionIds, hasTab, opencodeDirs } from './taskTabs';

/**
 * What was said in the task's OpenCode sessions (in any of its worktrees, since it was created); none without an
 * OpenCode tab or without `texts`, and none when OpenCode's database cannot be read (logged under `tag`, so the
 * Claude sessions still count).
 */
export async function opencodeSessionTurns<T extends Turn>(
  task: Task,
  texts:
    | ((dirs: readonly string[], since: number) => T[][] | Promise<T[][]>)
    | undefined,
  tag = '[sessions] OpenCode sessions not read',
): Promise<T[][]> {
  if (!texts || !hasTab(task, 'opencode')) return [];
  const dirs = opencodeDirs(task);
  try {
    return (await texts(dirs, Date.parse(task.createdAt) || 0)).map((turns) =>
      withoutPrRequests(turns),
    );
  } catch (e) {
    console.error(tag, e);
    return [];
  }
}

/** The turns of the task's Claude Code sessions (open and closed tabs), each session's in order; unsaved ones are skipped. */
export async function claudeSessionTurns(
  task: Task,
  sessionFile: (sessionId: string) => string | null,
): Promise<TurnAt[][]> {
  const out: TurnAt[][] = [];
  for (const id of claudeSessionIds(task)) {
    const file = sessionFile(id);
    if (!file) continue;
    const { turns } = await readClaudeTurns(file);
    if (turns.length > 0) out.push(withoutPrRequests(turns));
  }
  return out;
}
