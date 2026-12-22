import path from 'node:path';
import type { Connection, Repo, Task } from '../../../shared/types';
import { taskConnectionId } from '../../../shared/workspaces';
import { readShelliePages } from '../../brain/project/pages';
import { readRemote, type RemoteReader } from '../../projects/remotes';
import { organizationOf } from '../../services/azureRepos';
import type { GitClient } from '../../services/GitClient';
import type { Tracker } from '../../trackers/Tracker';
import { projectRepositories } from '../../workspaces/useRepository';
import { prepareRun } from '../prepare';
import type { BotJob, BotResult } from '../run/driver';
import type { TriageDeps } from '../triage';
import { clearItem, postClearTry, tryClear, type ImplementDeps } from './clear';
import { checkProps, type ImplementEvent } from './implementTelemetry';
import { lookTriaged } from './look';

/** How long a repository that was private is taken for private by the look. */
export const PRIVATE_KEPT_MS = 10 * 60_000;

export type ImplementWiringDeps = {
  git: GitClient;
  /** How the remotes of the project's folders are read. */
  remotes: RemoteReader;
  baseBranch: (repo: { path: string }) => Promise<string>;
  connection: (project: string) => Connection | null;
  tracker: (project: string) => Tracker | null;
  brainOf: (project: string) => { dir: string } | null;
  repos: () => Repo[];
  /** Every task on this computer, finished ones included. */
  tasks: () => Task[];
  /** Checks the connection's sign-in and keeps who it is, as Start does for one saved without the name. */
  verify: (project: string) => Promise<Connection>;
  /** The agent call, usage and clock of a run, as Triage has them; made anew for every run. */
  triageDeps: (project: string) => TriageDeps;
  /** The project's folder for bot runs. */
  rootOf: (project: string) => string;
  now: () => number;
  /** Counts the checks that ran (`docs/telemetry.md`). */
  event?: ImplementEvent;
};

type WorkRepository = {
  name: string;
  here: boolean;
  place: string;
  path: string;
};

/**
 * Where the connection's tracker knows a repository, for `repos.isPublic`: its Azure DevOps project, which need not be
 * the connection's, or on GitHub the repository itself. Empty for one of another organization, owner or host: this
 * connection cannot tell who sees it.
 */
function placeOf(conn: Connection, identity: string): string {
  const [host, owner, place] = identity.split('/');
  const mine =
    conn.provider === 'github'
      ? host === 'github.com' && owner === conn.github?.owner.toLowerCase()
      : host === 'dev.azure.com' &&
        owner === organizationOf(conn.organizationUrl);
  return mine ? place : '';
}

/** The Implementer's look, runs and post, on the app's services. */
export function createImplementWiring(d: ImplementWiringDeps) {
  /** When a repository was last told to be private, for the look only. */
  const privateAt = new Map<string, number>();
  /** The connections whose sign-in was checked and has no name: the next look would get the same answer. */
  const nameless = new Set<string>();

  const workOf = async (
    project: string,
    conn: Connection,
  ): Promise<WorkRepository[]> => {
    const pagesDir = d.brainOf(project)?.dir ?? null;
    const [{ targets }, pages] = await Promise.all([
      projectRepositories({
        repos: d.repos(),
        connectionId: project,
        pagesDir,
        remotes: d.remotes,
      }),
      pagesDir ? readShelliePages(pagesDir) : null,
    ]);
    // Pages that could not be read are not "no pages": a repository that is only for reading would count as work.
    const described =
      pages !== null &&
      (pages.repositories.size > 0 ||
        pages.unread !== undefined ||
        pages.folderUnread === true);
    return Promise.all(
      targets
        .filter((t) => !described || t.role === 'work')
        .map(async (t) => {
          const remote = t.path ? await readRemote(d.remotes, t.path) : null;
          return {
            name: t.name,
            here: t.path !== '',
            place: remote?.ok ? placeOf(conn, remote.identity) : '',
            path: t.path,
          };
        }),
    );
  };

  const depsOf = async (
    project: string,
    looking: boolean,
  ): Promise<ImplementDeps> => {
    const base = d.triageDeps(project);
    const conn = d.connection(project);
    const t = d.tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    // Not known, items of the person's own would be left as somebody else's.
    let me = conn.userUniqueName || null;
    if (me === null && !nameless.has(project)) {
      const checked = await d.verify(project).catch(() => null);
      me = checked?.userUniqueName || null;
      if (checked && me === null) nameless.add(project);
    }
    const isPublic = async (place: string, repo: string) => {
      if (place === '') return null;
      // The place decides, and an item's comes as the tracker writes it, a folder's in lower case.
      const key = JSON.stringify([
        project,
        conn.organizationUrl,
        place.toLowerCase(),
      ]);
      const now = d.now();
      const at = privateAt.get(key);
      // Before a run it is always asked: what follows trusts whoever wrote the item.
      if (looking && at !== undefined && now - at < PRIVATE_KEPT_MS)
        return false;
      privateAt.delete(key);
      const answer = await t.repos.isPublic(place, repo);
      if (answer === false) privateAt.set(key, now);
      return answer;
    };
    return {
      ...base,
      tracker: { items: t.items, marks: t.marks, repos: { isPublic } },
      // As Start names the person to the tracker.
      me,
      github: conn.provider === 'github',
      brain: d.brainOf(project) !== null,
      hasTask: (repo, itemId) =>
        d.tasks().some((task) => {
          const item = task.workItem;
          if (!item || Number(item.id) !== itemId) return false;
          if (taskConnectionId(task, d.repos()) !== project) return false;
          // An issue typed by hand names no repository: it may be this one.
          return (
            repo === null ||
            item.project === null ||
            item.project.toLowerCase() === repo.toLowerCase()
          );
        }),
      workRepositories: () => workOf(project, conn),
      prepare: async ({ repositories, ...o }) => {
        const brain = d.brainOf(project);
        if (!brain) throw new Error('The project has no brain');
        const work = await workOf(project, conn);
        return prepareRun(
          { git: d.git, baseBranch: d.baseBranch },
          {
            // A folder of its own: a run takes away the repositories it does not name, and these are not Triage's.
            root: path.join(d.rootOf(project), 'implement'),
            brainDir: brain.dir,
            repos: work
              .filter((r) => r.here && repositories.includes(r.name))
              .map((r) => ({ name: r.name, path: r.path })),
            ...o,
          },
        );
      },
    };
  };

  /** Counts a check once it ended, however it did. One that got no claim or was not allowed never began. */
  const counted = async (
    { project }: BotJob,
    deps: ImplementDeps,
    result: Promise<BotResult>,
  ): Promise<BotResult> => {
    const { runId } = await result;
    const run = runId === null ? null : deps.store.run(project, runId);
    try {
      if (run) d.event?.('bot.implement', checkProps(run));
    } catch {
      /* counting never fails a run */
    }
    return result;
  };

  return {
    look: async ({
      project,
      ...o
    }: { project: string } & Parameters<typeof lookTriaged>[1]) =>
      lookTriaged(await depsOf(project, true), o),
    run: async (job: BotJob): Promise<BotResult> => {
      const deps = await depsOf(job.project, false);
      return counted(job, deps, clearItem(deps, job));
    },
    tryRun: async (job: BotJob): Promise<BotResult> => {
      const deps = await depsOf(job.project, false);
      return counted(job, deps, tryClear(deps, job));
    },
    post: async (o: { project: string; place: string; runId: string }) =>
      postClearTry(await depsOf(o.project, false), o),
  };
}
