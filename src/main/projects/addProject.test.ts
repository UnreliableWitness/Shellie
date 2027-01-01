import { describe, expect, it } from 'vitest';
import type { GithubAuth } from '../../shared/ipc';
import type { RepositoryChoice, TeamBrain } from '../../shared/addProject';
import type { FetchItem } from '../../shared/projectFetch';
import type { Connection, ConnectionInput, Repo } from '../../shared/types';
import {
  createAddProjectHandlers,
  ownRepositoryItem,
  type AddProjectDeps,
} from './addProject';

const START = { moveToInProgress: true, assignToMe: true, stateOverrides: {} };

const connection = (over: Partial<Connection>): Connection => ({
  id: 'c1',
  name: 'acme',
  organizationUrl: 'https://github.com/acme',
  project: 'acme',
  user: 'Anna',
  status: 'ok',
  checkedAt: null,
  userUniqueName: 'anna-x',
  provider: 'github',
  workItemOnStart: START,
  github: { owner: 'acme', ownerKind: 'organization', board: null },
  ...over,
});

const KWITO: RepositoryChoice = {
  owner: 'acme',
  ownerKind: 'organization',
  name: 'kwito',
  private: true,
  address: 'https://github.com/acme/kwito.git',
  defaultBranch: 'develop',
  issues: true,
  mayPush: true,
  pushedAt: null,
  brain: false,
};

const TEAM: TeamBrain = {
  repository: 'webshop-brain',
  name: 'Webshop brain',
  project: 'Webshop',
  joinLink: 'shellie://join?repo=x',
  repositories: [],
};

const repo = (over: Partial<Repo>): Repo =>
  ({
    id: 'r1',
    name: 'kwito',
    path: '/code/kwito',
    connectionId: null,
    ...over,
  }) as Repo;

function setup(
  o: {
    connections?: Connection[];
    repos?: Repo[];
    remotes?: Record<string, string>;
    addFails?: string;
    brains?: () => Promise<{ brains: TeamBrain[]; unread: number }>;
    now?: () => number;
  } = {},
) {
  const connections = [...(o.connections ?? [])];
  const repos = [...(o.repos ?? [])];
  const remotes: Record<string, string> = { ...o.remotes };
  const asked: GithubAuth[] = [];
  const saved: { input: ConnectionInput; way?: string }[] = [];
  const queued: { connectionId: string; items: FetchItem[] }[] = [];
  const linked: [string, string | null][] = [];
  const added: { folder: string; connectionId?: string | null }[] = [];
  const events: [string, unknown][] = [];
  const looked: string[] = [];
  let forgotten = 0;
  const d: AddProjectDeps = {
    connections: { list: () => connections },
    probe: async (auth) => {
      asked.push(auth);
      return {
        token: 'gho_secret',
        probe: {
          owners: async () => ({
            login: 'anna-x',
            owners: [],
            missingScopes: ['project'],
          }),
          repositories: async () => ({ repositories: [KWITO], more: false }),
          repository: async () => KWITO,
          brains: async (owner) => {
            looked.push(owner);
            return o.brains?.() ?? { brains: [], unread: 0 };
          },
        },
      };
    },
    saveConnection: async (input, way) => {
      saved.push({ input, way });
      const c = connection({
        id: `new${saved.length}`,
        project: input.project,
        github: input.github,
      });
      connections.push(c);
      return c;
    },
    repos: {
      list: () => repos,
      setConnection: async (id, connectionId) => {
        linked.push([id, connectionId]);
        return repos.find((r) => r.id === id) ?? repo({ id });
      },
      add: async (folder, options) => {
        if (o.addFails) throw new Error(o.addFails);
        added.push({ folder, connectionId: options?.connectionId });
        return repo({ path: folder });
      },
    },
    remoteUrl: async (folder) => remotes[folder] ?? null,
    folderExists: async () => true,
    fetch: async (connectionId, items) => {
      queued.push({ connectionId, items });
    },
    reposChanged: () => undefined,
    forgetSignIn: () => void forgotten++,
    event: (name, props) => events.push([name, props]),
    now: o.now,
  };
  const add = (over: object = {}) => createAdd(h, over);
  const h = createAddProjectHandlers(d);
  return {
    h,
    add,
    asked,
    looked,
    saved,
    queued,
    linked,
    added,
    events,
    forgotten: () => forgotten,
  };
}
const createAdd = (
  h: ReturnType<typeof createAddProjectHandlers>,
  over: object,
) =>
  h['addProject:add']({
    auth: { connectionId: 'c1' },
    owner: 'acme',
    name: 'kwito',
    title: 'Kwito',
    board: null,
    folder: null,
    workItemOnStart: START,
    ...over,
  });

const ITEM: FetchItem = {
  identity: 'github.com/acme/kwito',
  address: 'https://github.com/acme/kwito.git',
  defaultBranch: 'develop',
  asksFirst: true,
};

describe('addProject:sources', () => {
  it('gives each GitHub login once, by the project whose sign-in works', async () => {
    const t = setup({
      connections: [
        connection({ id: 'old', status: 'unauthorized' }),
        connection({ id: 'good', userUniqueName: 'Anna-X' }),
        connection({ id: 'ado', provider: 'azure-devops', github: undefined }),
        connection({
          id: 'other',
          userUniqueName: 'work-anna',
          status: 'unauthorized',
        }),
      ],
    });
    expect(await t.h['addProject:sources']()).toEqual([
      { connectionId: 'good', login: 'Anna-X', host: 'github' },
      { connectionId: 'other', login: 'work-anna', host: 'github' },
    ]);
  });
});

describe('addProject:repositories', () => {
  it('lists what the sign-in reaches and what its token lacks, never the token', async () => {
    const t = setup();
    const r = await t.h['addProject:repositories']({ signIn: true });
    expect(r).toEqual({
      login: 'anna-x',
      missingScopes: ['project'],
      repositories: [KWITO],
      more: false,
    });
    expect(JSON.stringify(r)).not.toContain('gho_secret');
  });
});

describe('addProject:brains', () => {
  const ask = (t: ReturnType<typeof setup>, owner = 'acme', fresh?: boolean) =>
    t.h['addProject:brains']({ signIn: true }, owner, 'organization', fresh);

  it('keeps what it found for five minutes, per owner, and looks again when asked', async () => {
    let at = 0;
    const t = setup({
      brains: async () => ({ brains: [TEAM], unread: 0 }),
      now: () => at,
    });
    const both = await Promise.all([ask(t), ask(t, 'Acme')]);
    expect(both[0]).toEqual({ brains: [TEAM], unread: 0 });
    expect(both[1]).toEqual(both[0]);
    expect(t.looked).toEqual(['acme']);
    await ask(t, 'other');
    expect(t.looked).toEqual(['acme', 'other']);
    await ask(t, 'acme', true);
    expect(t.looked).toHaveLength(3);
    at = 5 * 60_000;
    await ask(t);
    expect(t.looked).toHaveLength(4);
  });

  it('does not keep an answer that misses a brain, nor a failure', async () => {
    let n = 0;
    const t = setup({
      brains: async () => {
        if (++n === 1) throw new Error('no answer');
        return { brains: [TEAM], unread: n === 2 ? 1 : 0 };
      },
    });
    await expect(ask(t)).rejects.toThrow('no answer');
    expect((await ask(t)).unread).toBe(1);
    expect((await ask(t)).unread).toBe(0);
    await ask(t);
    expect(t.looked).toHaveLength(3);
  });
});

describe('addProject:state', () => {
  it('says which project and which folder a repository has here', async () => {
    const t = setup({
      connections: [
        connection({
          id: 'k',
          github: {
            owner: 'Acme',
            ownerKind: 'organization',
            board: null,
            repository: 'Kwito',
          },
        }),
      ],
      repos: [repo({ connectionId: 'k' })],
      remotes: { '/code/kwito': 'git@github.com:acme/kwito.git' },
    });
    expect(await t.h['addProject:state']('acme', 'kwito')).toEqual({
      projectId: 'k',
      here: { repoId: 'r1', folder: '/code/kwito' },
    });
    expect(await t.h['addProject:state']('acme', 'other')).toEqual({
      projectId: null,
      here: null,
    });
  });
});

describe('addProject:add', () => {
  it('saves the project under its title with its repository and queues one download that asks first', async () => {
    const t = setup();
    const r = await t.add();
    expect(t.saved).toEqual([
      {
        way: undefined,
        input: {
          provider: 'github',
          organizationUrl: 'https://github.com/acme',
          project: 'Kwito',
          pat: 'gho_secret',
          github: {
            owner: 'acme',
            ownerKind: 'organization',
            board: null,
            repository: 'kwito',
          },
          workItemOnStart: START,
        },
      },
    ]);
    expect(t.queued).toEqual([{ connectionId: 'new1', items: [ITEM] }]);
    expect(r.repository).toBe('downloading');
    expect(r.connection.id).toBe('new1');
    expect(t.forgotten()).toBe(1);
  });

  it('names the project after the repository when the title is empty', async () => {
    const t = setup();
    await t.add({ title: '  ' });
    expect(t.saved[0].input.project).toBe('kwito');
  });

  it('two calls at once make one project', async () => {
    const t = setup();
    const r = await Promise.allSettled([t.add(), t.add()]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect((r[1] as PromiseRejectedResult).reason.message).toBe(
      'This project is already connected.',
    );
    expect(t.saved).toHaveLength(1);
    expect(t.queued).toHaveLength(1);
  });

  it('refuses the name another project of the owner has', async () => {
    const t = setup({ connections: [connection({ project: 'kwito' })] });
    await expect(t.add()).rejects.toThrow(
      'Another project of acme is called kwito. Give this one another name.',
    );
    expect(t.saved).toEqual([]);
  });

  it('links a repository that is here in no project, and downloads nothing', async () => {
    const t = setup({
      repos: [repo({})],
      remotes: { '/code/kwito': 'https://github.com/Acme/kwito' },
    });
    expect((await t.add()).repository).toBe('here');
    expect(t.linked).toEqual([['r1', 'new1']]);
    expect(t.queued).toEqual([]);
  });

  it('refuses one that is in another project, naming it, before anything is saved', async () => {
    const t = setup({
      connections: [connection({ id: 'shop', project: 'Webshop' })],
      repos: [repo({ connectionId: 'shop' })],
      remotes: { '/code/kwito': 'https://github.com/acme/kwito' },
    });
    await expect(t.add()).rejects.toThrow(
      'kwito is already in the project Webshop.',
    );
    expect(t.saved).toEqual([]);
  });

  it('uses the folder the person picks', async () => {
    const t = setup({
      remotes: { '/mine/k': 'git@github.com:acme/kwito.git' },
    });
    expect((await t.add({ folder: '/mine/k' })).repository).toBe('here');
    expect(t.added).toEqual([{ folder: '/mine/k', connectionId: undefined }]);
    expect(t.linked).toEqual([['r1', 'new1']]);
    expect(t.queued).toEqual([]);
  });

  it('makes no project when the folder cannot be taken in', async () => {
    const t = setup({
      remotes: { '/mine/k': 'git@github.com:acme/kwito.git' },
      addFails: 'k: .shellie.yml is not valid YAML',
    });
    await expect(t.add({ folder: '/mine/k' })).rejects.toThrow(
      'not valid YAML',
    );
    expect(t.saved).toEqual([]);
  });

  it('refuses a folder of another repository with both addresses, and one without a git address', async () => {
    const t = setup({
      remotes: { '/mine/k': 'https://anna:pw@github.com/acme/other.git' },
    });
    await expect(t.add({ folder: '/mine/k' })).rejects.toThrow(
      'That folder is github.com/acme/other, not github.com/acme/kwito.',
    );
    await expect(t.add({ folder: '/mine/none' })).rejects.toThrow(
      'This folder has no git address.',
    );
    expect(t.saved).toEqual([]);
  });

  it('says how the sign-in was come by', async () => {
    const t = setup();
    await t.add({ auth: { pat: 'ghp_x' } });
    expect(t.saved[0].way).toBe('token');
    expect(JSON.stringify(t.events)).not.toMatch(/kwito|acme|ghp_x/i);
  });
});

describe('ownRepositoryItem', () => {
  it('is the project’s own repository on the branch GitHub has, or null', () => {
    expect(ownRepositoryItem(connection({}))).toBeNull();
    expect(
      ownRepositoryItem(
        connection({
          github: {
            owner: 'acme',
            ownerKind: 'user',
            board: null,
            repository: 'kwito',
          },
        }),
      ),
    ).toEqual({ ...ITEM, defaultBranch: '' });
  });
});
