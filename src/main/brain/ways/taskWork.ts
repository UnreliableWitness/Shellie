import type { Task } from '../../../shared/types';
import { workKey } from '../../../shared/ways';
import { taskWorkspaces } from '../../../shared/workspaces';
import type { WorkToLearn } from './WaysQueue';

/** A task's work as the brain looks back at it (`WaysQueue`), with these sessions and the ways the task was given. */
export const taskWork = (
  task: Task,
  {
    buildId = task.botBuild,
    ...o
  }: Pick<WorkToLearn, 'brainId' | 'sessions' | 'by' | 'buildId'>,
): WorkToLearn => ({
  ...o,
  work: workKey(task),
  title: task.workItem?.title ?? task.name,
  from: 'finish',
  repoIds: [...new Set(taskWorkspaces(task).flatMap((w) => w.repoId || []))],
  ...(task.ways?.length ? { given: task.ways } : {}),
  taskId: task.id,
  ...(buildId ? { buildId } : {}),
});
