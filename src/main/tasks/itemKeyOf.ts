import type { ItemKey } from '../../shared/tracker';
import type { Connection, Task } from '../../shared/types';
import { TrackerError } from '../trackers/TrackerError';

/**
 * The key of a task's work item: its own project is the place. Azure DevOps falls back to the connection's
 * project; a GitHub issue without a repository has no place to look in.
 */
export const itemKeyOf = (
  task: Task,
  connection: Pick<Connection, 'provider' | 'project'>,
): ItemKey => {
  const own = task.workItem!.project;
  if (connection.provider === 'github' && !own)
    throw new TrackerError(
      'http',
      "This task's issue has no repository. Pick the issue again.",
    );
  return { place: own ?? connection.project, id: Number(task.workItem!.id) };
};
