import type { PageState } from './ipc';
import type { Connection, Repo, Task } from './types';

/** A finished task still counts as the project's recent work for this long after it finished. */
export const RECENT_DAYS = 90;

export type ProjectRepo = {
  repoId: string;
  name: string;
  openTasks: number;
  /** Neither settings on its page nor a `.shellie.yml`: Shellie's defaults. */
  setupMissing: boolean;
  /** Its settings may be in the project and could not be read. */
  settingsUnread: boolean;
  projectName: string | null;
};

/**
 * The tasks of a project, finished ones of any age: those whose home repo is linked to it now (a task without a
 * repo follows its own connection).
 */
export function tasksOfProject(
  tasks: Task[],
  repos: Repo[],
  connectionId: string,
): Task[] {
  return tasks.filter((t) => {
    const home =
      t.repoId === null
        ? t.connectionId
        : (repos.find((r) => r.id === t.repoId)?.connectionId ?? null);
    return home === connectionId;
  });
}

/** The tasks of a project ({@link tasksOfProject}), unless finished longer ago than `RECENT_DAYS`. */
export function projectTasks(
  tasks: Task[],
  repos: Repo[],
  connectionId: string,
  now: Date,
): Task[] {
  const cutoff = now.getTime() - RECENT_DAYS * 86_400_000;
  return tasksOfProject(tasks, repos, connectionId).filter(
    (t) =>
      t.status !== 'done' ||
      (t.finishedAt !== null && Date.parse(t.finishedAt) >= cutoff),
  );
}

/** A project's repositories on this computer, and those of other projects its recent tasks also worked in. */
export function projectRepos(input: {
  tasks: Task[];
  repos: Repo[];
  connections: Pick<Connection, 'id' | 'project'>[];
  connectionId: string;
  now: Date;
  /** The repositories whose settings are in their project, by id (`repos:pageStates`). */
  pages?: Record<string, PageState>;
}): { linked: ProjectRepo[]; elsewhere: ProjectRepo[] } {
  const { repos, connections, connectionId, now } = input;
  const tasks = projectTasks(input.tasks, repos, connectionId, now);

  const row = (r: Repo): ProjectRepo => {
    const page = input.pages?.[r.id] ?? { state: 'none' };
    return {
      repoId: r.id,
      name: r.name,
      openTasks: tasks.filter((t) => t.status !== 'done' && t.repoId === r.id)
        .length,
      // Settings on the repository's page in the project count as found: its file is not read then.
      setupMissing:
        page.state === 'none' &&
        !r.configFound &&
        r.overrides.setup === undefined,
      settingsUnread: page.state === 'unreadable',
      projectName:
        connections.find((c) => c.id === r.connectionId)?.project ?? null,
    };
  };

  const used = new Set(
    tasks.flatMap((t) =>
      t.extraWorkspaces.filter((w) => !w.dropped).map((w) => w.repoId),
    ),
  );
  return {
    linked: repos.filter((r) => r.connectionId === connectionId).map(row),
    elsewhere: repos
      .filter((r) => r.connectionId !== connectionId && used.has(r.id))
      .map(row),
  };
}
