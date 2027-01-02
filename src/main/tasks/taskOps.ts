import type { Events } from '../../shared/ipc';
import type {
  PullRequestRef,
  Task,
  TaskStatus,
  TaskSummary,
  TaskView,
} from '../../shared/types';
import { activeHome, HOME_ID } from '../../shared/workspaces';
import { pathExists } from '../fsRetry';
import type { TaskStore } from '../services/TaskStore';

/** The claims (by action) refused while a `shellie use` runs: they change or remove the task's worktrees. */
const WAITS_FOR_USE = new Set([
  'finish',
  'discard',
  'reopen',
  'retry the setup of',
  'cancel the setup of',
  // It writes task.md, as `shellie use` does.
  'change the item of',
]);

/** Sets a workspace's own fields: the task's flat ones for the home, else its entry in extraWorkspaces. */
export const setWorkspace = (
  t: Task,
  id: string,
  patch: {
    summary?: TaskSummary | null;
    pullRequest?: PullRequestRef;
    dropped?: boolean;
  },
) => {
  if (id === HOME_ID) {
    if (patch.summary !== undefined) t.summary = patch.summary;
    if (patch.pullRequest !== undefined) t.pullRequest = patch.pullRequest;
    if (patch.dropped !== undefined) t.homeDropped = patch.dropped;
    return;
  }
  const w = t.extraWorkspaces.find((x) => x.id === id);
  if (w) Object.assign(w, patch);
};

/**
 * Finding, claiming and changing stored tasks: one per app, shared by everything in main that acts on a task, so two
 * of them never work on the same task at once.
 */
export function createTaskOps(deps: {
  store: TaskStore;
  broadcast: (event: 'tasks:changed', payload: Events['tasks:changed']) => void;
}) {
  const { store, broadcast } = deps;
  const inFlight = new Set<string>();
  /** Tasks a `shellie use` is adding a repository to now; it holds no claim, so tabs and `shellie run` go on. */
  const usingRepository = new Set<string>();

  const taskById = (id: string): Task => {
    const t = store.state.tasks.find((x) => x.id === id);
    if (!t) throw new Error(`Unknown task ${id}`);
    return t;
  };

  /** Refuses while a `shellie use` adds a repository to the task. */
  const refuseWhileUsing = (taskId: string) => {
    if (usingRepository.has(taskId))
      throw new Error(
        'A repository is being added to this task. Try again when it is done.',
      );
  };

  /** Takes the task's claim whatever its status; false when something else holds it. */
  const tryClaim = (taskId: string): boolean => {
    if (inFlight.has(taskId)) return false;
    inFlight.add(taskId);
    return true;
  };

  /** Synchronous guard: call before the first await of an operation that changes a task's status. */
  const claim = (taskId: string, allowed: TaskStatus[], action: string) => {
    if (WAITS_FOR_USE.has(action)) refuseWhileUsing(taskId);
    const status = taskById(taskId).status;
    if (!allowed.includes(status))
      throw new Error(`Cannot ${action} a task that is ${status}`);
    if (!tryClaim(taskId)) throw new Error('Task is busy');
  };
  const release = (taskId: string) => {
    inFlight.delete(taskId);
  };
  /** Runs `fn` holding the task's claim, released when it ends however it ends. */
  const withClaim = async <T>(
    taskId: string,
    allowed: TaskStatus[],
    action: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    claim(taskId, allowed, action);
    try {
      return await fn();
    } finally {
      release(taskId);
    }
  };

  /** Marks that a `shellie use` adds a repository to the task, until `endUsing`; false when the task is claimed. */
  const startUsing = (taskId: string): boolean => {
    if (inFlight.has(taskId)) return false;
    usingRepository.add(taskId);
    return true;
  };
  const endUsing = (taskId: string) => {
    usingRepository.delete(taskId);
  };

  const listTasks = async (): Promise<TaskView[]> =>
    Promise.all(
      store.state.tasks.map(async (t) => ({
        ...t,
        worktreeMissing:
          t.status !== 'done' &&
          t.status !== 'setting-up' &&
          // The task's working folder: the home unless Finish dropped it, then the repo that took over.
          !(await pathExists(activeHome(t).worktreePath)),
      })),
    );

  const listeners = new Set<() => void>();
  /** Calls `listener` after every change of a stored task (also when one is removed) until the returned stop. */
  const onChanged = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const tasksChanged = async () => {
    for (const listener of listeners) listener();
    broadcast('tasks:changed', await listTasks());
  };

  /** Changes one stored task (if it is still there) in a single store write, then tells the windows. */
  const mutateTask = async (id: string, change: (t: Task) => void) => {
    await store.update((st) => {
      const t = st.tasks.find((x) => x.id === id);
      if (t) change(t);
    });
    await tasksChanged();
  };

  const patchTask = (id: string, patch: Partial<Task>) =>
    mutateTask(id, (t) => Object.assign(t, patch));

  /** `setWorkspace` on a stored task. */
  const patchWorkspace = (
    taskId: string,
    id: string,
    patch: Parameters<typeof setWorkspace>[2],
  ) => mutateTask(taskId, (t) => setWorkspace(t, id, patch));

  return {
    taskById,
    claim,
    tryClaim,
    release,
    withClaim,
    startUsing,
    endUsing,
    refuseWhileUsing,
    listTasks,
    onChanged,
    tasksChanged,
    mutateTask,
    patchTask,
    patchWorkspace,
  };
}

export type TaskOps = ReturnType<typeof createTaskOps>;
