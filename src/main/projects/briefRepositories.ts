/**
 * The project's repositories as a task folder's brief lists them (`renderTaskMd`'s "## Repositories"): from the
 * brain's repository pages (role, the line on what it is for, relations), else the connection's repositories by name.
 * Each gets the commit the task was first given: its read folder's `HEAD` the first time it appears, kept after.
 */
import type { BriefRepository } from '../../shared/briefRepository';
import type { Repo, Task } from '../../shared/types';
import { activeWorkspaces } from '../../shared/workspaces';
import { projectRepositories } from '../workspaces/useRepository';
import type { RemoteReader } from './remotes';

export type { BriefRepository } from '../../shared/briefRepository';

export type BriefDeps = {
  repos: readonly Repo[];
  /** The project's brain folder; null when the project has none (then no roles, lines or relations). */
  pagesDir: string | null;
  remotes: RemoteReader;
  /** `git rev-parse HEAD` in a folder; a rejection gives no commit. */
  head: (dir: string) => Promise<string | null>;
};

/** The repositories of the project of `connectionId` for `task`'s brief, the task's own first. */
export async function briefRepositories(
  connectionId: string,
  task: Task,
  d: BriefDeps,
): Promise<BriefRepository[]> {
  const active = activeWorkspaces(task);
  const project = await projectRepositories({
    repos: d.repos,
    connectionId,
    pagesDir: d.pagesDir,
    remotes: d.remotes,
    prefer: new Set(active.map((w) => w.repoId)),
  });
  return Promise.all(
    project.targets.map(async (t): Promise<BriefRepository> => {
      const kept = task.repoCommits[t.repoId];
      const commit =
        kept ?? (t.path ? await d.head(t.path).catch(() => null) : null);
      return {
        repoId: t.repoId,
        name: t.name,
        role: t.role,
        line: project.lines.get(t.repoId) ?? null,
        relations: project.relations.get(t.repoId) ?? [],
        readAt: t.path,
        worktree:
          active.find((w) => w.repoId === t.repoId)?.worktreePath ?? null,
        commit: commit || null,
      };
    }),
  );
}

/** `task.repoCommits` with the commits `listed` gives for the first time; null when there is none new. */
export function newRepoCommits(
  task: Pick<Task, 'repoCommits'>,
  listed: readonly BriefRepository[],
): Record<string, string> | null {
  const fresh = listed.filter(
    (r) => r.commit && task.repoCommits[r.repoId] === undefined,
  );
  if (fresh.length === 0) return null;
  return {
    ...task.repoCommits,
    ...Object.fromEntries(fresh.map((r) => [r.repoId, r.commit!])),
  };
}
