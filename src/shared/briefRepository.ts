import type { RepositoryRole } from './projectPages';

/**
 * A repository of the project as a task folder's brief lists it: what its page says (role, the line on what it is
 * for, its relations as `Calls api`), where to read it and the commit the task was first given.
 */
export type BriefRepository = {
  /** The registered repository; `page:<identity>` for one whose page names no folder on this computer. */
  repoId: string;
  name: string;
  role: RepositoryRole | null;
  line: string | null;
  relations: string[];
  /** Its folder on this computer (Shellie's clone or the person's own folder); '' when it is not here. */
  readAt: string;
  /** The task's worktree of it; null when the task does not use it. */
  worktree: string | null;
  /** `HEAD` of `readAt` when it first appeared in the brief; null when it could not be read. */
  commit: string | null;
};
