import path from 'node:path';
import { sameName } from '../../../shared/text';
import type { Connection, Repo, Task } from '../../../shared/types';
import { taskConnectionId } from '../../../shared/workspaces';
import { readShelliePages } from '../../brain/project/pages';
import { readRemote, type RemoteReader } from '../../projects/remotes';
import { unusualPort } from '../../../shared/remoteIdentity';
import { organizationOf } from '../../services/azureRepos';
import type { GitClient } from '../../services/GitClient';
import type { Tracker } from '../../trackers/Tracker';
import { projectRepositories } from '../../workspaces/useRepository';
import { prepareRun } from '../prepare';
import type { BotJob, BotResult } from '../run/driver';
import type { TriageDeps } from '../triage';
import {
  buildCleared,
  builtFrom,
  clearedHere,
  putRight,
  settle,
  type Builder,
} from './handOver';
import type { ItemDeps } from './item';
import {
  clearItem,
  postClearTry,
  settleStart,
  tryClear,
  type ImplementDeps,
} from './clear';
import type { BotWish } from '../../../shared/botStart';
import { checkProps, type ImplementEvent } from './implementTelemetry';
import { gitPushUrls, type PushUrls } from './pushPlace';
import { freeStart, isRowOver, itemBlocked } from '../itemBlocked';
import type { ItemAsked } from '../scheduler';
import {
  lookTriaged,
  type RepositoryPlace,
  type RepositoryPlaces,
  type WorkRepository,
} from './look';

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
  /** What builds the clear items; left out, none is built and they wait with their tag. */
  builder?: Builder;
  /** Counts the checks that ran (`docs/telemetry.md`). */
  event?: ImplementEvent;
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

export type StartLeft = { project: string; place: string; wish: BotWish };

/** The Implementer's look, runs and post, on the app's services. */
export function createImplementWiring(d: ImplementWiringDeps) {
  /** When a repository was last told to be private, for the look only. */
  const privateAt = new Map<string, number>();
  /** The connections whose sign-in was checked and has no name: the next look would get the same answer. */
  const nameless = new Set<string>();

  const whereIs = async (
    conn: Connection,
    folder: string,
  ): Promise<Omit<RepositoryPlace, 'name'>> => {
    const remote = await readRemote(d.remotes, folder);
    return remote.ok
      ? {
          place: placeOf(conn, remote.identity),
          identity: remote.identity,
          port: unusualPort(remote.address),
        }
      : { place: '', identity: null };
  };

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
          return {
            name: t.name,
            here: t.path !== '',
            place: t.path ? (await whereIs(conn, t.path)).place : '',
            path: t.path,
          };
        }),
    );
  };

  const buildsOf = (
    project: string,
    builder: Builder,
    store: ImplementDeps['store'],
  ): Pick<ImplementDeps, 'builder' | 'cleared' | 'setupWaits'> => ({
    builder,
    setupWaits: async (r, bot) =>
      r.path !== '' &&
      (bot === undefined || builder.mayBuild?.(project, bot) === true) &&
      (await builder.setupWaits?.(r.path)) === true,
    cleared: {
      free: (bot) => builder.free({ project, bot, practising: false }),
      run: (key) => clearedHere(store, project, key),
      rests: async (repository) =>
        (await builder.rests?.(project, repository)) === true,
    },
  });

  /** What a build needs to write on its item (`item.ts`). */
  const itemDepsOf = async (
    project: string,
  ): Promise<
    ItemDeps & ImplementDeps & RepositoryPlaces & { pushUrls: PushUrls }
  > => {
    const deps = await depsOf(project, false);
    const conn = d.connection(project);
    const t = d.tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    return {
      ...deps,
      tracker: { ...deps.tracker, items: t.items, marks: t.marks },
      place: conn.project,
      pushUrls: d.remotes.pushUrls ?? gitPushUrls(d.git),
      placesOf: (repos) =>
        Promise.all(
          repos.map(async (r) => ({
            name: r.name,
            ...(await whereIs(conn, r.path)),
          })),
        ),
    };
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
      hasTask: (repo, itemId, own) =>
        d.tasks().some((task) => {
          if (own && (task.id === own.taskId || task.botBuild === own.id))
            return false;
          const item = task.workItem;
          if (!item || Number(item.id) !== itemId) return false;
          if (taskConnectionId(task, d.repos()) !== project) return false;
          // An issue typed by hand names no repository: it may be this one.
          return (
            repo === null ||
            item.project === null ||
            sameName(item.project, repo)
          );
        }),
      workRepositories: () => workOf(project, conn),
      ...(d.builder ? buildsOf(project, d.builder, base.store) : {}),
      prepare: async ({ repositories, ...o }) => {
        const brain = d.brainOf(project);
        if (!brain) throw new Error('The project has no brain');
        return prepareRun(
          { git: d.git, baseBranch: d.baseBranch },
          {
            // A folder of its own: a run takes away the repositories it does not name, and these are not Triage's.
            root: path.join(d.rootOf(project), 'implement'),
            brainDir: brain.dir,
            builds: true,
            repos: repositories
              .filter((r) => r.here)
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
    }: { project: string } & Parameters<typeof lookTriaged>[1]) => {
      const deps = await depsOf(project, true);
      await settle({ ...deps, place: o.place }, project);
      return lookTriaged(deps, o);
    },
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
    /**
     * Builds the item of a check that came to clear, because a person says so: also one they gave the bot, whatever
     * its size or tags. A practising bot practises on it.
     */
    build: async (job: BotJob, runId: string): Promise<BotResult> =>
      buildCleared(await depsOf(job.project, false), {
        job,
        runId,
        practising: job.bot.shadow === true,
      }),
    /** Why a person cannot start this bot, or Triage, on this item now. A repository is private as the look knows it. */
    itemBlocked: async (o: ItemAsked): Promise<string | null> =>
      itemBlocked(await depsOf(o.project, true), o),
    /** What a start by a person left halfway: its question is put right, or its claim taken off. */
    settleStart: async (o: StartLeft) =>
      settleStart(await depsOf(o.project, true), o),
    freeStart: async (o: StartLeft) =>
      freeStart(await depsOf(o.project, true), o),
    isRowOver: async (
      o: { project: string } & Parameters<typeof isRowOver>[1],
    ) => isRowOver(await depsOf(o.project, true), o),
    itemDeps: itemDepsOf,
    /** The project's repositories to work in, those not on this computer too. */
    repositories: async (project: string): Promise<WorkRepository[]> => {
      const conn = d.connection(project);
      return conn ? workOf(project, conn) : [];
    },
    /** `putRight` for the project; to be called before `releaseOwnClaims`, which then gets `built`. */
    putRight: async (project: string, silent?: readonly string[]) => {
      if (!d.builder) return [];
      const deps = await itemDepsOf(project);
      return putRight({ ...deps, builder: d.builder }, project, silent);
    },
    built: d.builder && builtFrom(d.builder.builds),
  };
}
