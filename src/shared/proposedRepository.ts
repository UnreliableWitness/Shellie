/**
 * Which of the project's repositories a new task starts in, and why a task may not use one of them. Roles come from
 * the brain's repository pages (`projectRepositories` in main).
 */
import type { RepositoryRole } from './projectPages';
import type { Connection, Repo, WorkItemRef } from './types';

/** One of the project's repositories as the window sees it: its role from its page, and whether it is here. */
export type ProjectRepository = {
  /** The registered repository; `page:<identity>` for one whose page names no folder on this computer. */
  repoId: string;
  name: string;
  role: RepositoryRole | null;
  /** Its folder is on this computer. */
  here: boolean;
};

/**
 * The repository a picked work item clearly belongs to, as a repo id; null when there is none to propose. A GitHub
 * issue: its own repository (`issueRepo`, the one the picker found by its name on GitHub, else a repository of the
 * connection named like the issue's). An Azure DevOps item: the connection's single repository with role `work`.
 */
export function proposedRepository(
  item: WorkItemRef,
  connection: Connection,
  repos: Repo[],
  roles: Map<string, string | null>,
  issueRepo?: string | null,
): string | null {
  const own = repos.filter(
    (r) => r.connectionId === connection.id && !r.removing,
  );
  if (connection.provider === 'github') {
    if (issueRepo && own.some((r) => r.id === issueRepo)) return issueRepo;
    const name = item.project?.toLowerCase();
    const named = name ? own.filter((r) => r.name.toLowerCase() === name) : [];
    return named.length === 1 ? named[0].id : null;
  }
  const work = own.filter((r) => roles.get(r.id) === 'work');
  return work.length === 1 ? work[0].id : null;
}

/** Why a task may not use the repository, as one short sentence; null when it may. */
export function useReason(r: ProjectRepository): string | null {
  if (r.role === 'reference' || r.role === 'sample')
    return `A ${r.role} repository: read it, do not change it.`;
  if (!r.here) return 'Not on this computer. Fetch it in the Project view.';
  return null;
}
