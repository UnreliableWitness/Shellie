/**
 * Whether a tracker connection a join made a moment ago is used by now, so that undoing the join must keep it: a
 * repository or a task on it, a brain recorded on it, its bots' settings, or a fetch of its repositories.
 */
import type { Repo, Task } from '../../shared/types';
import { taskConnectionId } from '../../shared/workspaces';

export type ConnectionUses = {
  repos: Pick<Repo, 'id' | 'connectionId'>[];
  tasks: Pick<Task, 'connectionId' | 'repoId'>[];
  brains: { connectionId: string }[];
  /** The connection ids with bot settings. */
  botProjects: Record<string, unknown>;
  /** The fetches asked for the connection (`project:fetchStates`); a failure to read them counts as none. */
  fetchStates?: (connectionId: string) => Promise<Record<string, unknown>>;
};

export async function connectionInUse(
  id: string,
  u: ConnectionUses,
): Promise<boolean> {
  if (
    u.repos.some((r) => r.connectionId === id) ||
    u.tasks.some((t) => taskConnectionId(t, u.repos) === id) ||
    u.brains.some((b) => b.connectionId === id) ||
    Object.hasOwn(u.botProjects, id)
  )
    return true;
  const fetches = await u.fetchStates?.(id).catch(() => ({}));
  return Object.keys(fetches ?? {}).length > 0;
}
