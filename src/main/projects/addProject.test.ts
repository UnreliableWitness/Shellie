import { describe, expect, it } from 'vitest';
import type { GithubAuth, GithubOwner } from '../../shared/ipc';
import type {
  BlockedOwner,
  RepositoryChoice,
  TeamBrain,
} from '../../shared/addProject';
import type { FetchItem } from '../../shared/projectFetch';
import type { Connection, ConnectionInput, Repo } from '../../shared/types';
import { TrackerError } from '../trackers/TrackerError';
import {
  createAddProjectHandlers,
  ownRepositoryItems,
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
    owners?: GithubOwner[];
    blocked?: BlockedOwner[];
    findFails?: Error;
    /** The project's brain, and what adding pages to it does. */
    brain?: 'none' | 'ready' | 'old' | 'newer' | 'undescribed';
    pagesFail?: string;
    /** What each project works on, as its brain says. */
    listed?: Record<string, string[]>;
    /** GitHub's repositories by the name asked for; KWITO for any other. */
    github?: Record<string, Partial<RepositoryChoice>>;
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
  const askedBlocked: string[] = [];
  const removed: string[] = [];
  const order: string[] = [];
  let forgotten = 0;
  let queuedAtForget = 0;
  let worksOn = 0;
  let remotesRead = 0;
  const d: AddProjectDeps = {
    connections: { list: () => connections },
    probe: async (auth) => {
      asked.push(auth);
      return {
        token: 'gho_secret',
        probe: {
          owners: async () => ({
            login: 'anna-x',
            owners: o.owners ?? [],
            missingScopes: ['project'],
          }),
          person: async () => ({ name: 'Anna', email: 'a@b.be' }),
          blocked: async (owners) => {
            askedBlocked.push(...owners);
            return o.blocked ?? [];
          },
          repositories: async () => ({ repositories: [KWITO], more: false }),
          repository: async (_owner, name) => {
            if (o.findFails) throw o.findFails;
            return { ...KWITO, ...o.github?.[name] };
          },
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
        if (o.addFails && !folder.includes('fine')) throw new Error(o.addFails);
        added.push({ folder, connectionId: options?.connectionId });
        return repo({ path: folder });
      },
      remove: async (id) => void removed.push(id),
    },
    remoteUrl: async (folder) => {
      remotesRead++;
      return remotes[folder] ?? null;
    },
    worksOn: async () => {
      worksOn++;
      return new Map(
        connections
          .filter((c) => c.github)
          .map((c) => [c.id, o.listed?.[c.id] ?? []]),
      );
    },
    folderExists: async () => true,
    brainOf: async () => o.brain ?? 'none',
    addPages: async (_c, repositories) => {
      if (o.pagesFail) throw new Error(o.pagesFail);
      order.push(`pages ${repositories.map((r) => `${r.name}:${r.role}`)}`);
    },
    fetch: async (connectionId, items) => {
      order.push('fetch');
      queued.push({ connectionId, items });
    },
    reposChanged: () => undefined,
    forgetSignIn: () => {
      forgotten++;
      queuedAtForget = queued.length;
    },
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
    askedBlocked,
    saved,
    queued,
    linked,
    added,
    removed,
    order,
    events,
    forgotten: () => forgotten,
    queuedAtForget: () => queuedAtForget,
    worksOn: () => worksOn,
    remotesRead: () => remotesRead,
  };
}
const pick = (
  name: string,
  role: 'work' | 'reference' | 'sample' = 'work',
  folder: string | null = null,
) => ({ name, role, folder });
const createAdd = (
  h: ReturnType<typeof createAddProjectHandlers>,
  over: object,
) =>
  h['addProject:add']({
    auth: { connectionId: 'c1' },
    owner: 'acme',
    title: 'Kwito',
    repositories: [pick('kwito')],
    board: null,
    workItemOnStart: START,
    ...over,
  });

const MINE = (folder: string) => ({
  repositories: [pick('kwito', 'work', folder)],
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

describe('addProject:person', () => {
  it('asks only the sign-in of a GitHub project', async () => {
    const t = setup({
      connections: [
        connection({
          id: 'g',
          provider: 'github',
          github: { owner: 'acme', ownerKind: 'organization', board: null },
        }),
      ],
    });
    expect(await t.h['addProject:person']('g')).toEqual({
      name: 'Anna',
      email: 'a@b.be',
    });
    expect(await t.h['addProject:person']('gone')).toBeNull();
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
      blocked: [],
    });
    expect(JSON.stringify(r)).not.toContain('gho_secret');
  });

  it('asks only the organizations nothing was found of why', async () => {
    const t = setup({
      owners: [
        { login: 'anna-x', kind: 'user' },
        { login: 'Acme', kind: 'organization' },
        { login: 'corp', kind: 'organization' },
      ],
      blocked: [{ owner: 'corp', why: 'approval', url: null }],
    });
    const r = await t.h['addProject:repositories']({ signIn: true });
    expect(t.askedBlocked).toEqual(['corp']);
    expect(r.blocked).toEqual([{ owner: 'corp', why: 'approval', url: null }]);
  });

  it('a link into an organization that keeps Shellie out says so', async () => {
    const t = setup({
      findFails: new TrackerError(
        'http',
        'the organization has enabled OAuth App access restrictions',
        403,
      ),
    });
    expect(
      await t.h['addProject:find']({ signIn: true }, 'acme', 'kwito'),
    ).toEqual({ owner: 'acme', why: 'approval', url: null });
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

describe('addProject:states', () => {
  it('says which project and which folder each repository has here', async () => {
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
    expect(await t.h['addProject:states']('acme', ['kwito', 'other'])).toEqual([
      { projectId: 'k', here: { repoId: 'r1', folder: '/code/kwito' } },
      { projectId: null, here: null },
    ]);
  });

  it('reads the brains and the folders here once for all names', async () => {
    const t = setup({
      connections: [
        connection({ id: 'a', project: 'A' }),
        connection({ id: 'b', project: 'B' }),
      ],
      listed: { a: ['github.com/acme/web'], b: ['github.com/acme/docs'] },
      repos: [repo({}), repo({ id: 'r2', path: '/code/web' })],
      remotes: {
        '/code/kwito': 'https://github.com/acme/kwito',
        '/code/web': 'https://github.com/acme/web',
      },
    });
    expect(
      await t.h['addProject:states']('Acme', ['Kwito', 'WEB', 'docs']),
    ).toEqual([
      { projectId: null, here: { repoId: 'r1', folder: '/code/kwito' } },
      { projectId: 'a', here: { repoId: 'r2', folder: '/code/web' } },
      { projectId: 'b', here: null },
    ]);
    expect([t.worksOn(), t.remotesRead()]).toEqual([1, 2]);
  });
});

describe('a repository only a brain names', () => {
  const shop = () =>
    connection({
      id: 'shop',
      project: 'Shop',
      github: {
        owner: 'acme',
        ownerKind: 'organization',
        board: null,
        repository: 'api',
      },
    });
  const listed = { shop: ['github.com/acme/api', 'github.com/acme/kwito'] };

  it('is of that project', async () => {
    const t = setup({ connections: [shop()], listed });
    expect(
      (await t.h['addProject:states']('Acme', ['Kwito']))[0].projectId,
    ).toBe('shop');
  });

  it('starts no other project', async () => {
    const t = setup({ connections: [shop()], listed });
    await expect(t.add()).rejects.toThrow('is already in the project Shop.');
    expect(t.saved).toEqual([]);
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
            startsWith: [{ name: 'kwito', role: 'work' }],
          },
          workItemOnStart: START,
        },
      },
    ]);
    expect(t.queued).toEqual([{ connectionId: 'new1', items: [ITEM] }]);
    expect(r.repositories).toEqual([
      { identity: ITEM.identity, name: 'kwito', state: 'downloading' },
    ]);
    expect(r.connection.id).toBe('new1');
    expect(t.forgotten()).toBe(1);
    // The page keeps its account until all is under way.
    expect(t.queuedAtForget()).toBe(1);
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
      'kwito is already in the project Kwito.',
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
    expect((await t.add()).repositories[0].state).toBe('here');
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
    expect((await t.add(MINE('/mine/k'))).repositories[0].state).toBe('here');
    expect(t.added).toEqual([{ folder: '/mine/k', connectionId: undefined }]);
    expect(t.linked).toEqual([['r1', 'new1']]);
    expect(t.queued).toEqual([]);
  });

  it('makes no project when the folder cannot be taken in', async () => {
    const t = setup({
      remotes: { '/mine/k': 'git@github.com:acme/kwito.git' },
      addFails: 'k: .shellie.yml is not valid YAML',
    });
    await expect(t.add(MINE('/mine/k'))).rejects.toThrow('not valid YAML');
    expect(t.saved).toEqual([]);
  });

  it('refuses a folder of another repository with both addresses, and one without a git address', async () => {
    const t = setup({
      remotes: { '/mine/k': 'https://anna:pw@github.com/acme/other.git' },
    });
    await expect(t.add(MINE('/mine/k'))).rejects.toThrow(
      'That folder is github.com/acme/other, not github.com/acme/kwito.',
    );
    await expect(t.add(MINE('/mine/none'))).rejects.toThrow(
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

const SHOP = {
  github: {
    web: { name: 'web', address: 'https://github.com/acme/web.git' },
    docs: { name: 'docs', address: 'https://github.com/acme/docs.git' },
    old: { name: 'api', address: 'https://github.com/acme/api.git' },
    hers: {
      owner: 'anna',
      name: 'hers',
      address: 'https://github.com/anna/hers.git',
    },
    brain: {
      name: 'shop-brain',
      address: 'https://github.com/acme/shop-brain.git',
      brain: true,
    },
  },
};

describe('addProject:add with several repositories', () => {
  const three = {
    title: 'Shop',
    repositories: [pick('kwito'), pick('old'), pick('docs', 'reference')],
  };

  it('makes one project of them and queues every download at once, each asking first', async () => {
    const t = setup(SHOP);
    const r = await t.add(three);
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0].input.github).toMatchObject({
      repository: 'kwito',
      // A renamed one goes by its present name.
      startsWith: [
        { name: 'kwito', role: 'work' },
        { name: 'api', role: 'work' },
        { name: 'docs', role: 'reference' },
      ],
    });
    expect(t.queued).toHaveLength(1);
    expect(t.queued[0].items.map((i) => [i.identity, i.asksFirst])).toEqual([
      ['github.com/acme/kwito', true],
      ['github.com/acme/api', true],
      ['github.com/acme/docs', true],
    ]);
    expect(r.repositories.map((x) => [x.name, x.state])).toEqual([
      ['kwito', 'downloading'],
      ['api', 'downloading'],
      ['docs', 'downloading'],
    ]);
  });

  it('reads the brains and the folders here once', async () => {
    const t = setup({
      ...SHOP,
      connections: [
        connection({ id: 'a', project: 'A' }),
        connection({ id: 'b', project: 'B' }),
      ],
      repos: [repo({}), repo({ id: 'r2', path: '/code/web' })],
      remotes: {
        '/code/kwito': 'https://github.com/acme/kwito',
        '/code/web': 'https://github.com/acme/web',
      },
    });
    await t.add(three);
    expect([t.worksOn(), t.remotesRead()]).toEqual([1, 2]);
  });

  it('begins with one that is worked on', async () => {
    const t = setup(SHOP);
    await t.add({ repositories: [pick('docs', 'reference'), pick('web')] });
    expect(t.saved[0].input.github?.repository).toBe('web');
  });

  it('uses the folders that are there and downloads the rest', async () => {
    const t = setup({
      ...SHOP,
      repos: [repo({})],
      remotes: {
        '/code/kwito': 'https://github.com/acme/kwito',
        '/mine/web': 'git@github.com:acme/web.git',
      },
    });
    const r = await t.add({
      repositories: [
        pick('kwito'),
        pick('web', 'work', '/mine/web'),
        pick('docs'),
      ],
    });
    expect(r.repositories.map((x) => x.state)).toEqual([
      'here',
      'here',
      'downloading',
    ]);
    expect(t.linked).toHaveLength(2);
    expect(t.queued[0].items).toHaveLength(1);
  });

  it.each([
    ['none', [], 'Choose a repository first.'],
    [
      'only ones to read',
      [pick('web', 'reference')],
      'Choose at least one repository whose code you change.',
    ],
    ['the same twice', [pick('web'), pick('web')], 'web is in the list twice.'],
    [
      'a second owner',
      [pick('kwito'), pick('hers')],
      'hers is of anna. All repositories of a project are of one owner.',
    ],
    [
      'a brain',
      [pick('kwito'), pick('brain')],
      'shop-brain holds a brain, not code.',
    ],
    [
      'one of another project',
      [pick('kwito'), pick('web')],
      'web is already in the project Webshop.',
    ],
    [
      'one another project began with',
      [pick('kwito'), pick('docs', 'reference')],
      'docs is already in the project Webshop.',
    ],
    [
      'the folder of another repository',
      [pick('kwito'), pick('old', 'work', '/code/web')],
      'That folder is github.com/acme/web, not github.com/acme/api.',
    ],
  ])('refuses %s, and saves nothing', async (what, repositories, why) => {
    const t = setup({
      ...SHOP,
      connections: [
        connection({
          id: 'shop',
          project: 'Webshop',
          github: {
            owner: 'acme',
            ownerKind: 'organization',
            board: null,
            repository: 'first',
            startsWith: [
              { name: 'first', role: 'work' },
              { name: 'Docs', role: 'reference' },
            ],
          },
        }),
      ],
      repos:
        what === 'one of another project'
          ? [
              repo({
                id: 'w',
                name: 'web',
                path: '/code/web',
                connectionId: 'shop',
              }),
            ]
          : [],
      remotes: { '/code/web': 'https://github.com/acme/web' },
    });
    await expect(t.add({ repositories })).rejects.toThrow(why);
    expect([t.saved, t.queued, t.linked, t.added]).toEqual([[], [], [], []]);
  });

  it('takes back the folders it took in when a later one cannot be', async () => {
    const t = setup({
      ...SHOP,
      addFails: 'not valid YAML',
      remotes: {
        '/mine/fine': 'https://github.com/acme/kwito',
        '/mine/web': 'https://github.com/acme/web',
      },
    });
    await expect(
      t.add({
        repositories: [
          pick('kwito', 'work', '/mine/fine'),
          pick('web', 'work', '/mine/web'),
        ],
      }),
    ).rejects.toThrow('not valid YAML');
    expect(t.saved).toEqual([]);
    expect(t.removed).toEqual(['r1']);
  });
});

describe('addProject:into', () => {
  const shop = connection({
    id: 'shop',
    project: 'Shop',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      repository: 'kwito',
    },
  });
  const into = (
    t: ReturnType<typeof setup>,
    repositories = [pick('web'), pick('docs', 'reference')],
    everyone = true,
  ) =>
    t.h['addProject:into']({
      connectionId: 'shop',
      auth: { connectionId: 'shop' },
      repositories,
      everyone,
    });

  it('puts them in the brain for everyone first, then downloads them', async () => {
    const t = setup({ ...SHOP, connections: [shop], brain: 'ready' });
    const r = await into(t);
    expect(t.order).toEqual(['pages web:work,docs:reference', 'fetch']);
    expect(t.queued[0].items.map((i) => [i.identity, i.asksFirst])).toEqual([
      ['github.com/acme/web', true],
      ['github.com/acme/docs', true],
    ]);
    expect(r.note).toBeNull();
    expect(t.saved).toEqual([]);
  });

  it.each([
    ['ready', false, 'Only on this computer.'],
    ['none', true, 'Only on this computer: the project has no brain yet.'],
    [
      'old',
      true,
      'Only on this computer: update the skills of the project’s brain first, then add it there.',
    ],
    [
      'newer',
      true,
      'Only on this computer: update Shellie first, then add it to the project’s brain.',
    ],
    [
      'undescribed',
      true,
      'Only on this computer: the brain does not list the project’s repositories yet. Add them on the Project page.',
    ],
  ] as const)(
    'with a brain that is %s (everyone: %s) says it is here only',
    async (brain, everyone, note) => {
      const t = setup({ ...SHOP, connections: [shop], brain });
      expect((await into(t, [pick('web')], everyone)).note).toBe(note);
      expect(t.order).toEqual(['fetch']);
    },
  );

  it('uses one that is in the project already where it is', async () => {
    const t = setup({
      connections: [shop],
      repos: [repo({ connectionId: 'shop' })],
      remotes: { '/code/kwito': 'https://github.com/acme/kwito' },
      brain: 'ready',
    });
    const r = await into(t, [pick('kwito')]);
    expect(r.repositories[0].state).toBe('here');
    expect(t.queued).toEqual([]);
  });

  it('takes one another brain works on too when this project’s brain does', async () => {
    const t = setup({
      ...SHOP,
      brain: 'ready',
      connections: [connection({ id: 'site', project: 'Site' }), shop],
      listed: {
        site: ['github.com/acme/web'],
        shop: ['github.com/acme/kwito', 'github.com/acme/web'],
      },
    });
    const r = await into(t, [pick('web'), pick('docs', 'reference')]);
    expect(r.repositories.map((x) => x.name)).toEqual(['web', 'docs']);
    expect(t.worksOn()).toBe(1);
  });

  it('refuses another owner’s, and one of another project by its name', async () => {
    const t = setup({
      ...SHOP,
      brain: 'ready',
      connections: [
        shop,
        connection({
          id: 'site',
          project: 'Site',
          github: { ...shop.github!, repository: 'web' },
        }),
      ],
    });
    await expect(into(t, [pick('hers')])).rejects.toThrow(
      'hers is of anna. All repositories of a project are of one owner.',
    );
    await expect(into(t, [pick('web')])).rejects.toThrow(
      'web is already in the project Site.',
    );
    expect(t.order).toEqual([]);
  });

  it('downloads nothing and takes no folder in when the brain could not be changed', async () => {
    const t = setup({
      ...SHOP,
      connections: [shop],
      brain: 'ready',
      pagesFail: 'A page has a change that is not committed.',
      remotes: { '/mine/web': 'https://github.com/acme/web' },
    });
    await expect(
      into(t, [pick('web', 'work', '/mine/web'), pick('docs')]),
    ).rejects.toThrow('not committed');
    expect(t.removed).toEqual(['r1']);
    expect([t.queued, t.linked]).toEqual([[], []]);
  });
});

describe('ownRepositoryItems', () => {
  it('is what the project started with, on the branch GitHub has', () => {
    const own = (github: Partial<Connection['github']>) =>
      ownRepositoryItems(
        connection({
          github: {
            owner: 'acme',
            ownerKind: 'user',
            board: null,
            ...github,
          },
        }),
      );
    expect(own({})).toEqual([]);
    // Made before a project could start with several.
    expect(own({ repository: 'kwito' })).toEqual([
      { ...ITEM, defaultBranch: '' },
    ]);
    expect(
      own({
        repository: 'kwito',
        startsWith: [
          { name: 'kwito', role: 'work' },
          { name: 'web', role: 'reference' },
        ],
      }).map((i) => i.identity),
    ).toEqual(['github.com/acme/kwito', 'github.com/acme/web']);
  });
});
