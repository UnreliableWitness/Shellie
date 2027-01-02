import type { Events, GithubAuth, Handlers } from '../../shared/ipc';
import type { SetupReport } from '../../shared/setup';
import type {
  Connection,
  ConnectionInput,
  GithubConnection,
  Task,
  WorkItemTypeMeta,
} from '../../shared/types';
import { sameGithubProject } from '../../shared/trackers';
import type { BrainStore } from '../brain/BrainStore';
import type { DreamApi } from '../dreams/dreamHandlers';
import { connectProbe } from '../github/connectProbe';
import type { ConnectSignIn } from '../github/connectSignIn';
import { connectionInUse } from '../projects/connectionInUse';
import { AdoClient, AdoError } from '../services/AdoClient';
import {
  TokenUnavailableError,
  type ConnectionStore,
} from '../services/ConnectionStore';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { TaskBuilds } from '../tasks/taskServices';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import type { SettingsStore } from '../usage/SettingsStore';
import { githubRepos } from './github/repos';
import { fixSignIn } from './fixSignIn';
import { checkToken } from './tokenCheck';
import { TrackerError } from './TrackerError';
import type { TrackerRegistry } from './TrackerRegistry';

type ConnectionChannels = Extract<
  keyof Handlers,
  | `connections:${string}`
  | `github:connect:${string}`
  | `workItems:${string}`
  | 'token:check'
>;

type ConnectionDeps = {
  connections: ConnectionStore;
  trackers: () => TrackerRegistry;
  repos: Pick<RepoRegistry, 'list' | 'setConnection'>;
  tasks: () => Task[];
  /** Asked on each call: the brains and the setup check are made after these handlers. */
  brains: () => BrainStore;
  setupCheck: () => {
    cached: () => SetupReport | null;
    recheck: (id: `ado:${string}`) => Promise<SetupReport>;
  };
  settings: Pick<SettingsStore, 'get' | 'update'>;
  dreams: Pick<DreamApi, 'projectsChanged'>;
  builds?: Pick<TaskBuilds, 'whyNotDisconnect'>;
  projects?: Pick<Handlers, 'project:fetchStates'>;
  projectGone?: (connectionId: string, why: 'connection') => void;
  githubConnect?: ConnectSignIn;
  githubFetch?: typeof fetch;
  telemetry: Pick<Telemetry, 'event'>;
  broadcast: <K extends keyof Events>(event: K, payload: Events[K]) => void;
  reposChanged: () => void;
};

const NO_ORGANIZATION =
  'Azure DevOps has no organization with that name. Check the organization URL.';

/** The projects' connections and their work items; hands back what the other handlers check, save and call them with. */
export function createConnectionHandlers(d: ConnectionDeps) {
  const { connections } = d;
  const connectionsChanged = () =>
    d.broadcast('connections:changed', connections.list());
  /** Work item types per connection, with icons, for the session. A failed load is not kept, so the next call retries. */
  const typesCache = new Map<string, Promise<WorkItemTypeMeta[]>>();
  /** The types already fetched, by connection: a new task's summary names the real In Progress state from them. */
  const typesKnown = new Map<string, WorkItemTypeMeta[]>();
  const dropTypes = (connectionId: string) => {
    typesCache.delete(connectionId);
    typesKnown.delete(connectionId);
  };

  /** A single sign-on refusal names the connection's owner and the page that authorises the token. */
  const hinted = (connectionId: string, e: TrackerError): TrackerError => {
    const owner = connections.find(connectionId)?.github?.owner;
    if (e.hint !== 'sso' || !owner) return e;
    const url =
      /https:\/\/github\.com\/\S+/.exec(e.message)?.[0] ??
      `https://github.com/orgs/${encodeURIComponent(owner)}/sso`;
    return new TrackerError(
      e.kind,
      `Authorise this token for ${owner}: ${url}`,
      e.status,
      e.hint,
    );
  };

  /** Runs an Azure DevOps call for a connection; a rejected token flips the status so Settings and the footer turn red. */
  const withConnection = async <T>(
    connectionId: string,
    run: () => Promise<T>,
  ): Promise<T> => {
    let result: T;
    try {
      result = await run();
    } catch (e) {
      // Single sign-on or a missing scope: the token is fine, the connection keeps its status.
      if (e instanceof TrackerError && e.hint) throw hinted(connectionId, e);
      const status =
        (e instanceof TrackerError && e.kind === 'unauthorized') ||
        e instanceof TokenUnavailableError
          ? 'unauthorized'
          : e instanceof TrackerError && e.kind === 'unreachable'
            ? 'unreachable'
            : null;
      if (status) {
        try {
          await connections.setStatus(connectionId, status);
          connectionsChanged();
        } catch {
          // The connection may be gone; keep the original error.
        }
      }
      throw e;
    }
    // A working call proves the token is fine again; heal a stale red status (of a connection still there).
    const current = connections.find(connectionId);
    if (current && current.status !== 'ok')
      try {
        await connections.setStatus(connectionId, 'ok');
        connectionsChanged();
      } catch {
        // Status bookkeeping must never fail a successful call.
      }
    return result;
  };

  /**
   * A connection's sign-in was saved or proved good: the setup check's line for it is probed again (once the check has
   * run), so the setup list and the project reports that read it say so without a Check again.
   */
  const signInChanged = (connectionId: string) => {
    if (!d.setupCheck().cached()) return;
    void d
      .setupCheck()
      .recheck(`ado:${connectionId}`)
      .catch(() => undefined);
  };

  const verifyConnection = async (
    connectionId: string,
  ): Promise<Connection> => {
    const c = connections.get(connectionId);
    const { user, uniqueName } = await withConnection(connectionId, () =>
      d.trackers().tracker(connectionId).repos.probe(c.project),
    );
    const updated = await connections.setStatus(
      connectionId,
      'ok',
      user,
      uniqueName,
    );
    connectionsChanged();
    signInChanged(connectionId);
    return updated;
  };

  /** A GitHub connect call's client for its token; throws for a fine-grained or missing token. */
  const githubProbe = async (auth: GithubAuth) => {
    let token: string | null;
    if ('connectionId' in auth) {
      const c = connections.get(auth.connectionId);
      if (c.provider !== 'github')
        throw new TrackerError('http', 'This is not a GitHub project.');
      token = await connections.token(c.id);
    } else if ('pat' in auth) {
      token = auth.pat.trim();
      if (!token)
        throw new TrackerError('http', 'Enter a personal access token');
    } else {
      token = d.githubConnect?.token() ?? null;
      if (!token)
        throw new TrackerError('unauthorized', 'Sign in with GitHub first.');
    }
    return { token, probe: connectProbe(token, d.githubFetch ?? fetch) };
  };

  /** Throws unless the sign-in reaches the project's repository, or its owner for one without a repository. */
  const reaches = async (
    auth: GithubAuth,
    { owner, repository }: Pick<GithubConnection, 'owner' | 'repository'>,
  ): Promise<void> => {
    const { probe } = await githubProbe(auth);
    if (repository) {
      await probe.repository(owner, repository);
      return;
    }
    const { owners } = await probe.owners();
    if (!owners.some((o) => o.login.toLowerCase() === owner.toLowerCase()))
      throw new TrackerError(
        'unauthorized',
        `This token cannot reach ${owner}. Sign in as an account that can.`,
      );
  };

  /** The account a new connection's token signs in as, checked with a throwaway client before anything is written. */
  const checkConnection = async (
    input: ConnectionInput,
  ): Promise<{ user: string; uniqueName: string | null }> => {
    if (input.provider === 'github') {
      // assertCanSave has made sure of the block.
      const gh = input.github!;
      const { client } = connectProbe(input.pat.trim(), d.githubFetch ?? fetch);
      return githubRepos(client, {
        ...gh,
        repos: async () => [],
      }).probe('');
    }
    const organizationUrl = connections.normalizeUrl(
      input.organizationUrl,
      input.provider,
    );
    const probe = new AdoClient(organizationUrl, async () => input.pat.trim());
    return probe.verify(input.project.trim()).catch((e: unknown) => {
      // A 404 says which of the two is not there by its route: say that in words, not the route.
      if (e instanceof AdoError && e.status === 404)
        throw new AdoError(
          e.kind,
          e.path,
          e.path.includes('/_apis/projects/')
            ? `Azure DevOps has no project named "${input.project.trim()}" in that organization. Check the name.`
            : NO_ORGANIZATION,
          404,
        );
      throw e;
    });
  };

  /** Everything a save refuses, writing nothing: the store's own refusals, then the token's account. */
  const checkBeforeSave = async (input: ConnectionInput) => {
    await connections.assertCanSave(input);
    return checkConnection(input);
  };

  /**
   * Removes a connection a join made a moment ago, when the join failed after, unless something uses it by now: a
   * repository, a task, a brain, its bots' settings or a fetch. True when it was removed.
   */
  const forgetMadeConnection = async (id: string): Promise<boolean> => {
    const fetchStates = d.projects?.['project:fetchStates'];
    const used = await connectionInUse(id, {
      repos: d.repos.list(),
      tasks: d.tasks(),
      brains: d.brains().list(),
      botProjects: d.settings.get().bots.projects,
      fetchStates: fetchStates && ((c) => fetchStates(c)),
    });
    if (used) return false;
    await connections.remove(id);
    d.trackers().invalidate(id);
    dropTypes(id);
    connectionsChanged();
    d.projectGone?.(id, 'connection');
    return true;
  };

  /**
   * `way`: how a GitHub token was come by, for telemetry; absent when a saved token is kept. Also the save of a
   * connection made from a project page (`connectionForProject`, with `checkBeforeSave` for its dry run).
   */
  const saveConnection = async (
    input: ConnectionInput,
    way?: 'sign-in' | 'token',
  ): Promise<Connection> => {
    // Verify with a throwaway client before anything is written, so a bad token never lands on disk.
    const { user, uniqueName } = await checkBeforeSave(input);
    const saved = await connections.save(input);
    d.trackers().invalidate(saved.id);
    dropTypes(saved.id);
    // The unique name is what "assign to me" writes on start; without it a new connection never assigns.
    const verified = await connections.setStatus(
      saved.id,
      'ok',
      user,
      uniqueName,
    );
    connectionsChanged();
    signInChanged(saved.id);
    d.telemetry.event('connection.saved', {
      connections: connections.list().length,
      provider: saved.provider,
      ...(way && { way }),
    });
    // A tracker after all: the earlier No-tracker choice no longer holds.
    if (d.settings.get().onboarding.tracker === 'none')
      await d.settings.update((cur) =>
        cur.onboarding.tracker === 'none'
          ? { ...cur, onboarding: { ...cur.onboarding, tracker: null } }
          : cur,
      );
    return verified;
  };

  const handlers: Pick<Handlers, ConnectionChannels> = {
    'connections:list': async () => connections.list(),
    'connections:save': (input) =>
      saveConnection(input, input.provider === 'github' ? 'token' : undefined),
    'connections:update': async (id, patch) => {
      const updated = await connections.patch(id, patch);
      connectionsChanged();
      return updated;
    },
    'connections:probe': async (input) => {
      const stored = input.connectionId
        ? connections.get(input.connectionId)
        : null;
      // A GitHub project has no project list to pick from: its own probe says who the token is.
      if (stored?.provider === 'github') {
        // A refused token marks the project, as verifying it does.
        const who = await withConnection(stored.id, () =>
          d.trackers().tracker(stored.id).repos.probe(''),
        );
        return { ...who, projects: [], canListProjects: false };
      }
      // A stored token only ever goes to its own organization, whatever URL came with it.
      const organizationUrl = input.connectionId
        ? connections.get(input.connectionId).organizationUrl
        : connections.normalizeUrl(input.organizationUrl);
      const pat = input.connectionId
        ? await connections.token(input.connectionId)
        : (input.pat ?? '').trim();
      if (!pat) throw new Error('Enter a personal access token');
      const client = new AdoClient(organizationUrl, async () => pat);
      try {
        // A 404 on the sign-in call means the organization itself is not there: say that, not the API route.
        const who = await client.whoAmI().catch((e: unknown) => {
          if (e instanceof AdoError && e.status === 404)
            throw new AdoError(e.kind, e.path, NO_ORGANIZATION, 404);
          throw e;
        });
        let projects: { id: string; name: string }[] = [];
        let canListProjects = true;
        try {
          projects = await client.projects();
        } catch (e) {
          if (!(
            e instanceof AdoError &&
            (e.status === 401 || e.status === 403)
          ))
            throw e;
          canListProjects = false;
        }
        return { ...who, projects, canListProjects };
      } catch (e) {
        d.telemetry.event('connection.probeFailed', {
          status: e instanceof AdoError ? (e.status ?? 0) : 0,
        });
        throw e;
      }
    },
    'connections:saveMany': async (input) => {
      const organizationUrl = input.connectionId
        ? connections.get(input.connectionId).organizationUrl
        : connections.normalizeUrl(input.organizationUrl, input.provider);
      const pat = input.connectionId
        ? await connections.token(input.connectionId)
        : (input.pat ?? '');
      const known = new Set(
        connections
          .list()
          .filter((c) => c.organizationUrl === organizationUrl)
          .map((c) => c.project.toLowerCase()),
      );
      const saved: Connection[] = [];
      for (const raw of input.projects) {
        const project = raw.trim();
        if (!project || known.has(project.toLowerCase())) continue;
        known.add(project.toLowerCase());
        saved.push(
          await saveConnection({
            organizationUrl,
            project,
            pat,
            provider: input.provider,
            workItemOnStart: input.workItemOnStart,
          }),
        );
      }
      return saved;
    },
    'connections:remove': async (id) => {
      connections.get(id);
      // A build could not tell its item any more how it ended.
      const build = await d.builds?.whyNotDisconnect(id);
      if (build) throw new Error(build);
      for (const r of d.repos.list())
        if (r.connectionId === id) await d.repos.setConnection(r.id, null);
      const archived = await d.brains().archiveByConnection(id);
      await connections.remove(id);
      d.projectGone?.(id, 'connection');
      d.trackers().invalidate(id);
      dropTypes(id);
      connectionsChanged();
      d.reposChanged();
      // The project's dream setup goes with it.
      await d.dreams.projectsChanged();
      for (const brainId of archived) d.broadcast('brain:changed', { brainId });
      d.telemetry.event('connection.removed');
    },
    'connections:verify': async (id) => verifyConnection(id),
    'token:check': async (input) => {
      const r = await checkToken(
        input.host === 'github'
          ? input
          : {
              ...input,
              organizationUrl: connections.normalizeUrl(input.organizationUrl),
            },
        input.host === 'github' ? (d.githubFetch ?? fetch) : fetch,
      );
      d.telemetry.event('token.checked', {
        host: input.host,
        ok: r.ok,
        missing: r.lines.filter((l) => l.state === 'missing').length,
        refused: r.problem !== null,
      });
      return r;
    },
    'connections:fixSignIn': async (connectionId, auth, o) => {
      const r = await fixSignIn(
        {
          list: () => connections.list(),
          signIn: async (c, a) => {
            if (c.provider === 'github') {
              const { token, probe } = await githubProbe(a);
              return { token, who: (await probe.owners()).login };
            }
            if (!('pat' in a) || !a.pat.trim())
              throw new Error('Enter a personal access token');
            const token = a.pat.trim();
            const { uniqueName } = await new AdoClient(
              c.organizationUrl,
              async () => token,
            ).whoAmI();
            return { token, who: uniqueName };
          },
          save: async (input, a) => {
            // GitHub answers for any owner that exists: a private repository or an organization shows who may.
            if (input.github) await reaches(a, input.github);
            await saveConnection(
              input,
              input.provider !== 'github'
                ? undefined
                : 'signIn' in a
                  ? 'sign-in'
                  : 'token',
            );
          },
          forgetSignIn: () => d.githubConnect?.forget(),
        },
        connectionId,
        auth,
        o,
      );
      if ('fixed' in r)
        d.telemetry.event('connection.signInFixed', {
          fixed: r.fixed.length,
          skipped: r.skipped.length,
        });
      return r;
    },
    'github:connect:start': async () => {
      if (!d.githubConnect)
        throw new Error(
          "Shellie's GitHub sign-in is not set up in this build. Paste a token instead.",
        );
      return d.githubConnect.start();
    },
    'github:connect:cancel': async () => d.githubConnect?.cancel(),
    'github:connect:held': async () => d.githubConnect?.login() ?? null,
    'github:connect:openPage': async () => d.githubConnect?.openPage(),
    'github:connect:probe': async (auth) =>
      (await githubProbe(auth)).probe.owners(),
    'github:connect:boards': async (auth, owner) =>
      (await githubProbe(auth)).probe.boards(owner),
    'github:connect:save': async (input) => {
      const { auth, board, ownerKind, workItemOnStart } = input;
      const owner = input.owner.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner))
        throw new Error('Choose the GitHub owner from the list.');
      const { token } = await githubProbe(auth);
      const ofOwner = (c: Connection) =>
        c.provider === 'github' &&
        c.github?.owner.toLowerCase() === owner.toLowerCase();
      // Changing the board keeps the stored token; Update token replaces it. Either way the owner stays.
      const ownId = 'connectionId' in auth ? auth.connectionId : input.tokenFor;
      const own = ownId === undefined ? null : connections.get(ownId);
      if (own && !ofOwner(own))
        throw new Error(
          'A project keeps its owner. Connect a new project for another owner.',
        );
      const id = own?.id;
      // One project per owner and board: another would silently take over its token and on-start settings.
      const next = { owner, board, repository: own?.github?.repository };
      const same = (c: Connection | null) =>
        !!c?.github && sameGithubProject(c.github, next);
      if (!same(own) && connections.list().some((c) => c.id !== id && same(c)))
        throw new Error('This board is already connected.');
      // Another account's token would save, then fail on every call: it must reach the project's owner.
      if (input.tokenFor !== undefined && !('connectionId' in auth))
        await reaches(auth, next);
      const saved = await saveConnection(
        {
          id,
          provider: 'github',
          organizationUrl: `https://github.com/${owner}`,
          project: board?.title ?? owner,
          pat: token,
          github: { owner, ownerKind, board },
          workItemOnStart,
        },
        'signIn' in auth ? 'sign-in' : 'pat' in auth ? 'token' : undefined,
      );
      // A project is saved: the sign-in lets go of any token it holds.
      d.githubConnect?.forget();
      return saved;
    },
    'workItems:currentIteration': async (connectionId) => {
      const c = connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = d.trackers().tracker(connectionId).sprints;
        return sprints ? sprints.current(c.project) : null;
      });
    },
    'workItems:search': async (connectionId, search) => {
      const c = connections.get(connectionId);
      d.telemetry.event('workItems.search', {
        scope: search.scope,
        hasText: search.text.trim().length > 0,
        screen: search.screen,
      });
      return withConnection(connectionId, async () => {
        const client = d.trackers().tracker(connectionId);
        const iteration =
          search.scope === 'sprint' && client.sprints
            ? await client.sprints.current(c.project)
            : null;
        if (search.scope === 'sprint' && !iteration) return [];
        return client.items.search({
          place: c.project,
          scope: search.scope,
          text: search.text,
          iterationPath: iteration?.path ?? null,
        });
      });
    },
    'workItems:byNumber': async (connectionId, n) => {
      const c = connections.get(connectionId);
      // Azure DevOps refuses a query with a larger number.
      if (!Number.isInteger(n) || n < 1 || n > 2147483647) return [];
      return withConnection(connectionId, () =>
        d.trackers().tracker(connectionId).items.byNumber(c.project, n),
      );
    },
    'workItems:sprint': async (connectionId, iterationId, team) => {
      const c = connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = d.trackers().tracker(connectionId).sprints;
        return sprints
          ? sprints.sprint(c.project, iterationId, team)
          : { iteration: null, rows: [] };
      });
    },
    'workItems:iterations': async (connectionId) => {
      const c = connections.get(connectionId);
      return withConnection(connectionId, async () => {
        const sprints = d.trackers().tracker(connectionId).sprints;
        return sprints ? sprints.list(c.project) : [];
      });
    },
    'workItems:types': async (connectionId) => {
      const c = connections.get(connectionId);
      let hit = typesCache.get(connectionId);
      if (!hit) {
        const client = d.trackers().tracker(connectionId);
        hit = withConnection(connectionId, () =>
          client.items.types(c.project),
        ).then((types) =>
          Promise.all(
            types.map(async ({ iconUrl, ...t }) => ({
              ...t,
              icon: iconUrl ? await client.items.icon(iconUrl) : null,
            })),
          ),
        );
        typesCache.set(connectionId, hit);
        const fetched = hit;
        hit.then(
          (types) => {
            if (typesCache.get(connectionId) === fetched)
              typesKnown.set(connectionId, types);
          },
          () => {},
        );
        hit.catch(() => {
          if (typesCache.get(connectionId) === hit) dropTypes(connectionId);
        });
      }
      return hit;
    },
    'workItems:get': async (connectionId, id, project) => {
      const c = connections.get(connectionId);
      const n = Number(id);
      if (!Number.isInteger(n) || n < 1) return null;
      const [item] = await withConnection(connectionId, () =>
        d
          .trackers()
          .tracker(connectionId)
          .items.list(project ?? c.project, [n]),
      );
      return item ?? null;
    },
  };

  return {
    handlers,
    withConnection,
    hinted,
    verifyConnection,
    checkBeforeSave,
    saveConnection,
    githubProbe,
    forgetMadeConnection,
    typesKnown: (connectionId: string) => typesKnown.get(connectionId) ?? null,
  };
}
