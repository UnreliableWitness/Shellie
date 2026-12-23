import type { Handlers } from '../../../shared/ipc';
import type { Task } from '../../../shared/types';
import type { TaskServices } from '../../tasks/taskServices';

/** What the lane does to a build's task by itself. */
export function createLaneTasks(
  handlers: Pick<Handlers, 'terminals:restart'>,
  services: {
    setup: Pick<TaskServices['setup'], 'retry'>;
    removeEmpty: TaskServices['removeEmpty'];
  },
) {
  return {
    /** `TaskServices.removeEmpty`: the only way the lane takes a task away. */
    removeTask: (task: Task): Promise<TaskRemoval> =>
      services.removeEmpty(task.id),
    /** Runs a setup that failed or was cut off again; of one that was done but for its commands, only those. */
    setupAgain: async (task: Task): Promise<void> => {
      if (task.status === 'setup-failed') return services.setup.retry(task.id);
      const tab = task.terminals.find((t) => t.setupCommands && !t.workspaceId);
      if (tab) await handlers['terminals:restart'](tab.id);
    },
  };
}

export type TaskRemoval = Awaited<ReturnType<TaskServices['removeEmpty']>>;
