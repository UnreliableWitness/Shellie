/**
 * The `addProject:*` channels: what the Add project page lists (the repositories the stored GitHub sign-ins reach) and
 * the making of a project from one of them. A sign-in is copied from project to project here; it never goes to the
 * window.
 */
import { createHash } from 'node:crypto';
import type { RepositoryChoice, TeamBrains } from '../../shared/addProject';
import type { GithubAuth, Handlers } from '../../shared/ipc';
import type { FetchItem } from '../../shared/projectFetch';
import { remoteIdentity } from '../../shared/remoteIdentity';
import { sameGithubProject } from '../../shared/trackers';
import type { Connection, ConnectionInput, Repo } from '../../shared/types';
import { serial } from '../async';
import type { connectProbe } from '../github/connectProbe';
import { pathExists } from '../fsRetry';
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
      'owners' | 'repositories' | 'repository' | 'brains'
    >;
  }>;
  /** Checks the sign-in and saves the project. */
  saveConnection: (
    input: ConnectionInput,
    way?: 'sign-in' | 'token',
  ) => Promise<Connection>;
  repos: Pick<RepoRegistry, 'list' | 'setConnection' | 'add'>;
  remoteUrl: RemoteUrl;
  folderExists?: (folder: string) => Promise<boolean>;
  /** `FetchQueue.fetch`. */
  fetch: (connectionId: string, items: FetchItem[]) => Promise<void>;
  reposChanged: () => void;
  /** The connect sign-in lets go of its token: the project has it. */
  forgetSignIn: () => void;
  event: (name: string, props: Record<string, string | boolean>) => void;
  now?: () => number;
};

/** What was found under an owner is good for this long. */
const BRAINS_KEPT_MS = 5 * 60_000;

const itemOf = (address: string, defaultBranch: string): FetchItem | null => {
  const identity = remoteIdentity(address);
  return identity
    ? { identity, address, defaultBranch, asksFirst: true }
    : null;
};

/** The repository a project was made from, to download it without a brain; null for a project without one. */
export function ownRepositoryItem(
  c: Pick<Connection, 'github'>,
): FetchItem | null {
  const g = c.github;
  // No branch named: git takes the repository's own.
  return g?.repository
    ? itemOf(`https://github.com/${g.owner}/${g.repository}.git`, '')
    : null;
}

export function createAddProjectHandlers(
  d: AddProjectDeps,
): Pick<Handlers, AddProjectChannel> {
  /** One at a time: two clicks never make two projects. */
  const locked = serial();
  const projectOf = (owner: string, repository: string) =>
    d.connections
      .list()
      .find(
        (c) =>
          c.provider === 'github' &&
          c.github &&
          sameGithubProject(c.github, { owner, repository, board: null }),
      );
  /** What each account found per owner, by a digest of its token. */
  const looks = new Map<string, { at: number; look: Promise<TeamBrains> }>();
  const now = d.now ?? Date.now;
  /** The registered repository whose folder is there and has this identity; one in a project first. */
  const hereOf = async (identity: string): Promise<Repo | null> => {
    const all = await remotesOf(
      d.repos.list(),
      { remoteUrl: d.remoteUrl },
      'read',
    );
    const found = all
      .filter((x) => x.remote?.ok && x.remote.identity === identity)
      .map((x) => x.repo);
    const there = [];
    for (const r of found)
      if (await (d.folderExists ?? pathExists)(r.path)) there.push(r);
    return there.find((r) => r.connectionId !== null) ?? there[0] ?? null;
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
      const [{ login, missingScopes }, { repositories, more }] =
        await Promise.all([probe.owners(), probe.repositories()]);
      return { login, missingScopes, repositories, more };
    },
    'addProject:find': async (auth, owner, name) =>
      (await d.probe(auth)).probe.repository(owner, name),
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
    'addProject:state': async (owner, name) => {
      const identity = remoteIdentity(`https://github.com/${owner}/${name}`);
      const here = identity ? await hereOf(identity) : null;
      return {
        projectId: projectOf(owner, name)?.id ?? null,
        here: here && { repoId: here.id, folder: here.path },
      };
    },
    'addProject:add': (input) =>
      locked(async () => {
        const { auth, board, folder } = input;
        const { token, probe } = await d.probe(auth);
        // As GitHub names it now: a renamed one is saved under its present name.
        const found: RepositoryChoice = await probe.repository(
          input.owner,
          input.name,
        );
        const { owner, ownerKind, name } = found;
        const item = itemOf(found.address, found.defaultBranch);
        if (!item)
          throw new Error('GitHub gave an address Shellie cannot download.');
        const project = input.title.trim() || name;
        if (projectOf(owner, name))
          throw new Error('This project is already connected.');
        // The brain's shared folder and the sidebar tell projects of one owner apart by name.
        const namesake = d.connections
          .list()
          .find(
            (c) =>
              c.github?.owner.toLowerCase() === owner.toLowerCase() &&
              c.project.toLowerCase() === project.toLowerCase(),
          );
        if (namesake)
          throw new Error(
            `Another project of ${owner} is called ${namesake.project}. Give this one another name.`,
          );
        const here = await hereOf(item.identity);
        if (here?.connectionId) {
          const other = d.connections
            .list()
            .find((c) => c.id === here.connectionId);
          throw new Error(
            `${here.name} is already in the project ${other?.project ?? 'of another sign-in'}.`,
          );
        }
        if (!here && folder) {
          const remote = await readRemote({ remoteUrl: d.remoteUrl }, folder);
          if (!remote.ok) throw new Error(remote.reason);
          if (remote.identity !== item.identity)
            throw new Error(
              `That folder is ${remote.identity}, not ${item.identity}.`,
            );
        }
        // Before the project is saved: a folder that cannot be taken in leaves nothing half made.
        const own = here ?? (folder ? await d.repos.add(folder) : null);
        const connection = await d.saveConnection(
          {
            provider: 'github',
            organizationUrl: `https://github.com/${owner}`,
            project,
            pat: token,
            github: { owner, ownerKind, board, repository: name },
            workItemOnStart: input.workItemOnStart,
          },
          'signIn' in auth ? 'sign-in' : 'pat' in auth ? 'token' : undefined,
        );
        d.forgetSignIn();
        const uses = here ? 'linked' : folder ? 'folder' : 'download';
        if (own) await d.repos.setConnection(own.id, connection.id);
        else await d.fetch(connection.id, [item]);
        if (own) d.reposChanged();
        d.event('project.added', { uses, board: board !== null });
        return {
          connection,
          repository: uses === 'download' ? 'downloading' : 'here',
        };
      }),
  };
}
