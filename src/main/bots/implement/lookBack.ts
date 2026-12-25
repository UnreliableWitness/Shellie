import { isEnded, type Build } from '../../../shared/botBuild';
import { ownReady, usesReady, type Brain } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import type { Task } from '../../../shared/types';
import { taskWork } from '../../brain/ways/taskWork';
import type { WorkToLearn } from '../../brain/ways/WaysQueue';
import { sessionsOf } from './steps';

/**
 * For `BuildStore.onSaved`: when a build ends for good, its sessions wait to be asked which steps of the ways its task
 * was given they followed and, from skills 27 on, which route of its own the bot took: that is asked of a build that was
 * given no ways too, when it has a pull request, which tells how that route did. Once per build, for one that ended never changes state again. The task is read at once: the
 * end may take it away. One that is discarded is gone before its build ends, so that is not looked back at. It never
 * fails the save.
 */
export function createBuildLookBack(d: {
  tasks: () => Task[];
  /** The brain of the task's project, which its agents were given ways of. */
  brainOf: (task: Task) => Brain | null;
  learn: (work: WorkToLearn) => Promise<void>;
}): (was: Build | null, now: Build) => void {
  const failed = (e: unknown) =>
    console.error('[builds] a build was not looked back at', errorMessage(e));
  return (was, now) => {
    if (!isEnded(now) || (was && isEnded(was))) return;
    try {
      const task = d
        .tasks()
        .find((t) => t.id === now.taskId || t.botBuild === now.id);
      if (!task) return;
      // The build knows only the last session of each round.
      const ids = new Set([...(task.botSessions ?? []), ...sessionsOf(now)]);
      for (const id of task.lookSessions ?? []) ids.delete(id);
      const brain = d.brainOf(task);
      if (!ids.size || !brain || !usesReady(brain)) return;
      if (!task.ways?.length && !(ownReady(brain) && now.pulls.length)) return;
      const sessions = [...ids].map((id) => ({ agent: now.agent, id }));
      d.learn(
        taskWork(task, {
          brainId: brain.id,
          sessions,
          by: 'bot',
          buildId: now.id,
        }),
      ).catch(failed);
    } catch (e) {
      failed(e);
    }
  };
}
