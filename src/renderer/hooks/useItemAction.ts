import { trackerWords } from '../../shared/trackers';
import type { TaskView } from '../../shared/types';
import { useStore, useTaskConnectionId } from '../store';

/**
 * Giving the task a work item, or changing the one it has: the words for it and the way there. Null for a task of no
 * project, for the Implementer's, and while the task is set up or finished.
 */
export function useItemAction(
  task: TaskView,
): { label: string; run: () => void } | null {
  const connectionId = useTaskConnectionId(task);
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === connectionId),
  );
  if (
    !connection ||
    task.botBuild !== undefined ||
    !['ready', 'setup-failed', 'done'].includes(task.status)
  )
    return null;
  const { item } = trackerWords(connection);
  return {
    label: task.workItem
      ? `Change ${item}…`
      : `Give it ${item === 'issue' ? 'an' : 'a'} ${item}…`,
    run: () => useStore.getState().go({ kind: 'task-item', taskId: task.id }),
  };
}
