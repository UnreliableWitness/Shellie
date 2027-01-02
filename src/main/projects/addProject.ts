/**
 * The `addProject:*` channels: what the Add project page lists (the repositories the stored GitHub sign-ins reach) and
 * the making of a project from one of them. A sign-in is copied from project to project here; it never goes to the
 * window.
 */
import { createHash } from 'node:crypto';
import type {
  AddedRepository,
  PickedRepository,
  RepositoryChoice,
  TeamBrains,
} from '../../shared/addProject';
import type { GithubAuth, Handlers } from '../../shared/ipc';
import type { FetchItem } from '../../shared/projectFetch';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { repositoriesStarted } from '../../shared/repositoriesStarted';
import { sameName } from '../../shared/text';
import type { Connection, ConnectionInput, Repo } from '../../shared/types';
import { mapLimit, serial } from '../async';
import { blockedBy, type connectProbe } from '../github/connectProbe';
import { pathExists } from '../fsRetry';
import type { NewRepository } from '../brain/project/ownPages';
import type { WorksOn } from '../services/azureRepos';
import type { RepoRegistry } from '../services/RepoRegistry';
import { readRemote, remotesOf, type RemoteUrl } from './remotes';

type AddProjectChannel = Extract<keyof Handlers, `addProject:${string}`>;

export type AddProjectDeps = {
  connections: { list: () => Connection[] };
  /** A GitHub client for a sign-in, with its token (`createConnectionHandlers`). */
  probe: (auth: GithubAuth) => Promise<{
    token: string;
    probe: Pick<
      ReturnType<typeof connectProbe>,
      'person' | 'owners' | 'repositories' | 'blocked' | 'repository' | 'brains'
    >;
  }>;
  /** Checks the sign-in and saves the project. */
  saveConnection: (
    input: ConnectionInput,
    way?: 'sign-in' | 'token',
  ) => Promise<Connection>;
  repos: Pick<RepoRegistry, 'list' | 'setConnection' | 'add' | 'remove'>;
  /** What each GitHub project works on, by its id (`repositoriesListed`). */
  worksOn: () => Promise<WorksOn>;
  remoteUrl: RemoteUrl;
  folderExists?: (folder: string) => Promise<boolean>;
  /** `FetchQueue.fetch`. */
  fetch: (connectionId: string, items: FetchItem[]) => Promise<void>;
  reposChanged: () => void;
  /** The project's brain: `old`, its skills do not know pages yet; `newer`, a newer Shellie made it; `undescribed`, it has no repository pages. */
  brainOf: (
    connectionId: string,
  ) => Promise<'none' | 'old' | 'newer' | 'undescribed' | 'ready'>;
  /** Gives the project's brain a page for each of these it has none for. */
  addPages: (
    connectionId: string,
    repositories: NewRepository[],
  ) => Promise<void>;
  /** The connect sign-in lets go of its token: the project has it. */
  forgetSignIn: () => void;
  event: (
    name: string,
    props: Record<string, string | number | boolean>,
  ) => void;
  now?: () => number;
};

/** Why a repository went to this computer only. */
const HERE_ONLY = {
  none: 'Only on this computer: the project has no brain yet.',
  old: 'Only on this computer: update the skills of the project’s brain first, then add it there.',
  newer:
    'Only on this computer: update Shellie first, then add it to the project’s brain.',
  undescribed:
    'Only on this computer: the brain does not list the project’s repositories yet. Add them on the Project page.',
} as const;

/** What was found under an owner is good for this long. */
const BRAINS_KEPT_MS = 5 * 60_000;

const itemOf = (address: string, defaultBranch: string): FetchItem | null => {
  const identity = remoteIdentity(address);
  return identity
    ? { identity, address, defaultBranch, asksFirst: true }
    : null;
};

/** The repositories a project started with, to download them without a brain. */
export function ownRepositoryItems(c: Pick<Connection, 'github'>): FetchItem[] {
  // No branch named: git takes the repository's own.
  return repositoriesStarted(c).flatMap(
    ({ name }) =>
      itemOf(`https://github.com/${c.github!.owner}/${name}.git`, '') ?? [],
  );
}

/** A repository that may go into the project: as GitHub has it, what it is for and where it comes from. */
type Chosen = {
  choice: RepositoryChoice;
  role: PickedRepository['role'];
  item: FetchItem;
  /** Registered already, in no project or in this one. */
  here: Repo | null;
  folder: string | null;
};

export function createAddProjectHandlers(
  d: AddProjectDeps,
): Pick<Handlers, AddProjectChannel> {
  /** One at a time: two clicks never make two projects. */
  const locked = serial();
  /**
   * The project on this computer that has a repository: made with it, or its brain works on it; `into` first when several
   * do.
   */
  const projectOf = (
    works: WorksOn,
    owner: string,
    repository: string,
    into?: string,
  ) => {
    const began = madeWith(owner, repository);
    if (began) return began;
    const identity = remoteIdentity(
      `https://github.com/${owner}/${repository}`,
    );
    const working = d.connections
      .list()
      .filter(
        (c) =>
          c.github && identity !== null && works.get(c.id)?.includes(identity),
      );
    return working.find((c) => c.id === into) ?? working[0];
  };
  const madeWith = (owner: string, repository: string) =>
    d.connections
      .list()
      .find(
        (c) =>
          c.provider === 'github' &&
          c.github &&
          sameName(c.github.owner, owner) &&
          repositoriesStarted(c).some((r) => sameName(r.name, repository)),
      );
  /** What each account found per owner, by a digest of its token. */
  const looks = new Map<string, { at: number; look: Promise<TeamBrains> }>();
  const now = d.now ?? Date.now;
  /** The registered repositories whose folder is there, by identity; one in a project first. */
  const registered = async (): Promise<(identity: string) => Repo | null> => {
    const all = await remotesOf(
      d.repos.list(),
      { remoteUrl: d.remoteUrl },
      'read',
    );
    const found = new Map<string, Repo>();
    for (const { repo, remote } of all) {
      if (!remote?.ok) continue;
      const was = found.get(remote.identity);
      if (was && (was.connectionId !== null || repo.connectionId === null))
        continue;
      if (await (d.folderExists ?? pathExists)(repo.path))
        found.set(remote.identity, repo);
    }
    return (identity) => found.get(identity) ?? null;
  };

  /**
   * The repositories as GitHub names them now, each checked: of one owner, no brain, in no other project than `into`,
   * and a folder that is really it. Says what is wrong before anything is saved.
   */
  const check = async (
    probe: { repository: (o: string, n: string) => Promise<RepositoryChoice> },
    owner: string,
    asked: readonly PickedRepository[],
    into?: string,
  ): Promise<Chosen[]> => {
    if (asked.length === 0) throw new Error('Choose a repository first.');
    const [choices, hereOf, works] = await Promise.all([
      mapLimit(asked, 3, (r) => probe.repository(owner, r.name)),
      registered(),
      d.worksOn(),
    ]);
    const first = choices[0];
    const seen = new Set<string>();
    const out: Chosen[] = [];
    for (const [i, choice] of choices.entries()) {
      const { folder, role } = asked[i];
      const item = itemOf(choice.address, choice.defaultBranch);
      if (!item)
        throw new Error('GitHub gave an address Shellie cannot download.');
      if (seen.has(item.identity))
        throw new Error(`${choice.name} is in the list twice.`);
      seen.add(item.identity);
      if (!sameName(choice.owner, into ? owner : first.owner))
        throw new Error(
          `${choice.name} is of ${choice.owner}. All repositories of a project are of one owner.`,
        );
      if (choice.brain)
        throw new Error(`${choice.name} holds a brain, not code.`);
      const here = hereOf(item.identity);
      const other =
        here?.connectionId && here.connectionId !== into
          ? (d.connections.list().find((c) => c.id === here.connectionId) ??
            null)
          : projectOf(works, choice.owner, choice.name, into);
      if (other !== undefined && other?.id !== into)
        throw new Error(
          `${choice.name} is already in the project ${other?.project ?? 'of another sign-in'}.`,
        );
      if (!here && folder) {
        const remote = await readRemote({ remoteUrl: d.remoteUrl }, folder);
        if (!remote.ok) throw new Error(remote.reason);
        if (remote.identity !== item.identity)
          throw new Error(
            `That folder is ${remote.identity}, not ${item.identity}.`,
          );
      }
      out.push({ choice, role, item, here, folder: here ? null : folder });
    }
    return out;
  };

  /** Takes in the folders that are used where they are, all or none; gives each repository's registered id, or null. */
  const takeIn = async (chosen: readonly Chosen[]) => {
    const added: string[] = [];
    const ids: (string | null)[] = [];
    try {
      for (const { here, folder } of chosen) {
        if (here || !folder) {
          ids.push(here?.id ?? null);
          continue;
        }
        const { id } = await d.repos.add(folder);
        added.push(id);
        ids.push(id);
      }
    } catch (e) {
      await undo(added);
      throw e;
    }
    return { ids, undo: () => undo(added) };
  };
  const undo = async (ids: readonly string[]) => {
    for (const id of ids) await d.repos.remove(id).catch(() => undefined);
  };

  /** Links what is here to the project and queues the other downloads together. */
  const place = async (
    connectionId: string,
    chosen: readonly Chosen[],
    ids: readonly (string | null)[],
  ): Promise<AddedRepository[]> => {
    for (const id of ids) if (id) await d.repos.setConnection(id, connectionId);
    const items = chosen.filter((_, i) => !ids[i]).map((c) => c.item);
    if (items.length > 0) await d.fetch(connectionId, items);
    if (ids.some(Boolean)) d.reposChanged();
    return chosen.map(({ choice, item }, i) => ({
      identity: item.identity,
      name: choice.name,
      state: ids[i] ? 'here' : 'downloading',
    }));
  };

  return {
    'addProject:sources': async () => {
      const byLogin = new Map<string, Connection>();
      for (const c of d.connections.list()) {
        if (c.provider !== 'github') continue;
        const key = c.userUniqueName?.toLowerCase() ?? `id:${c.id}`;
        const was = byLogin.get(key);
        if (!was || (was.status !== 'ok' && c.status === 'ok'))
          byLogin.set(key, c);
      }
      return [...byLogin.values()].map((c) => ({
        connectionId: c.id,
        login: c.userUniqueName,
        host: 'github' as const,
      }));
    },
    'addProject:repositories': async (auth) => {
      const { probe } = await d.probe(auth);
      const [{ login, owners, missingScopes }, { repositories, more }] =
        await Promise.all([probe.owners(), probe.repositories()]);
      const blocked = await probe.blocked(
        owners
          .filter(
            (o) =>
              o.kind === 'organization' &&
              !repositories.some((r) => sameName(r.owner, o.login)),
          )
          .map((o) => o.login),
      );
      return { login, missingScopes, repositories, more, blocked };
    },
    'addProject:find': async (auth, owner, name) =>
      (await d.probe(auth)).probe
        .repository(owner, name)
        .catch((e: unknown) => {
          const blocked = blockedBy(e, owner);
          if (blocked) return blocked;
          throw e;
        }),
    'addProject:brains': async (auth, owner, ownerKind, fresh) => {
      const { token, probe } = await d.probe(auth);
      const key = `${createHash('sha256').update(token).digest('hex')} ${owner.toLowerCase()}`;
      const kept = looks.get(key);
      if (kept && !fresh && now() - kept.at < BRAINS_KEPT_MS) return kept.look;
      const look = probe.brains(owner, ownerKind);
      looks.set(key, { at: now(), look });
      const drop = () => {
        if (looks.get(key)?.look === look) looks.delete(key);
      };
      look.then((r) => {
        if (r.unread > 0) drop();
      }, drop);
      return look;
    },
    'addProject:person': async (connectionId) =>
      d.connections.list().some((c) => c.id === connectionId && c.github)
        ? (await d.probe({ connectionId })).probe.person()
        : null,
    'addProject:states': async (owner, names) => {
      const [hereOf, works] = await Promise.all([registered(), d.worksOn()]);
      return names.map((name) => {
        const identity = remoteIdentity(`https://github.com/${owner}/${name}`);
        const here = identity ? hereOf(identity) : null;
        return {
          projectId: projectOf(works, owner, name)?.id ?? null,
          here: here && { repoId: here.id, folder: here.path },
        };
      });
    },
    'addProject:add': (input) =>
      locked(async () => {
        const { auth, board } = input;
        const { token, probe } = await d.probe(auth);
        const chosen = await check(probe, input.owner, input.repositories);
        const began = chosen.find((c) => c.role === 'work')?.choice;
        if (!began)
          throw new Error(
            'Choose at least one repository whose code you change.',
          );
        const { owner, ownerKind } = began;
        const project = input.title.trim() || began.name;
        // The brain's shared folder and the sidebar tell projects of one owner apart by name.
        const namesake = d.connections
          .list()
          .find(
            (c) =>
              c.github &&
              sameName(c.github.owner, owner) &&
              sameName(c.project, project),
          );
        if (namesake)
          throw new Error(
            `Another project of ${owner} is called ${namesake.project}. Give this one another name.`,
          );
        // Before the project is saved: a folder that cannot be taken in leaves nothing half made.
        const taken = await takeIn(chosen);
        const connection = await d
          .saveConnection(
            {
              provider: 'github',
              organizationUrl: `https://github.com/${owner}`,
              project,
              pat: token,
              github: {
                owner,
                ownerKind,
                board,
                repository: began.name,
                startsWith: chosen.map(({ choice, role }) => ({
                  name: choice.name,
                  role,
                })),
              },
              workItemOnStart: input.workItemOnStart,
            },
            'signIn' in auth ? 'sign-in' : 'pat' in auth ? 'token' : undefined,
          )
          .catch(async (e: unknown) => {
            await taken.undo();
            throw e;
          });
        const repositories = await place(
          connection.id,
          chosen,
          taken.ids,
        ).finally(d.forgetSignIn);
        d.event('project.added', {
          repositories: chosen.length,
          here: repositories.filter((r) => r.state === 'here').length,
          board: board !== null,
        });
        return { connection, repositories };
      }),
    'addProject:into': (input) =>
      locked(async () => {
        const c = d.connections.list().find((x) => x.id === input.connectionId);
        if (!c?.github)
          throw new Error('This project is not on GitHub, or it is gone.');
        const { probe } = await d.probe(input.auth);
        const chosen = await check(
          probe,
          c.github.owner,
          input.repositories,
          c.id,
        );
        const brain = input.everyone ? await d.brainOf(c.id) : 'ready';
        const taken = await takeIn(chosen);
        if (input.everyone && brain === 'ready')
          await d
            .addPages(
              c.id,
              chosen.map(({ choice, role }) => ({
                name: choice.name,
                address: choice.address,
                defaultBranch: choice.defaultBranch,
                role,
              })),
            )
            .catch(async (e: unknown) => {
              await taken.undo();
              throw e;
            });
        const repositories = await place(c.id, chosen, taken.ids);
        d.forgetSignIn();
        d.event('project.repositoriesAdded', {
          repositories: chosen.length,
          everyone: input.everyone && brain === 'ready',
        });
        return {
          repositories,
          note: !input.everyone
            ? 'Only on this computer.'
            : brain === 'ready'
              ? null
              : HERE_ONLY[brain],
        };
      }),
  };
}
