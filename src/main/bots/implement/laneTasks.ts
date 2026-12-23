import type { Handlers } from '../../../shared/ipc';
import type { Task } from '../../../shared/types';
import type { TaskSetup } from '../../tasks/taskSetup';

type Acts = Pick<
  Handlers,
  | 'tasks:discardChecks'
  | 'tasks:discard'
  | 'tasks:cancelSetup'
  | 'terminals:restart'
>;

/** What the lane does to a build's task by itself, as a person does it in the windows. */
export function createLaneTasks(
  handlers: Acts,
  setup: Pick<TaskSetup, 'retry'>,
) {
  return {
    /** Takes the task away, folders and branch, unless there is work in it: then false, and it stays. */
    removeTask: async (task: Task): Promise<boolean> => {
      const { blank } = await handlers['tasks:discardChecks'](task.id);
      if (!blank) return false;
      if (task.status === 'setup-failed')
        await handlers['tasks:cancelSetup'](task.id);
      else await handlers['tasks:discard'](task.id);
      return true;
    },
    /** Runs a setup that failed or was cut off again; of one that was done but for its commands, only those. */
    setupAgain: async (task: Task): Promise<void> => {
      if (task.status === 'setup-failed') return setup.retry(task.id);
      const tab = task.terminals.find((t) => t.setupCommands && !t.workspaceId);
      if (tab) await handlers['terminals:restart'](tab.id);
    },
  };
}
