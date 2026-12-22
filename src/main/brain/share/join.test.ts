import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema } from '../../../shared/brain';
import { joinLink, type BrainHome } from '../../../shared/brainShare';
import { AdoError, CODE_READ_DENIED } from '../../services/AdoClient';
import { GitClient } from '../../services/GitClient';
import type {
  JoinPreview,
  JoinProjectChoice,
} from '../../../shared/brainShare';
import type { FetchItem } from '../../../shared/projectFetch';
import {
  PROJECT_PAGE,
  type ProjectFacts,
  writeProjectPage,
  writeRepositoryPage,
} from '../../../shared/projectPages';
import type { Connection, ConnectionInput } from '../../../shared/types';
import { BrainStore } from '../BrainStore';
import { taskBrainOf } from '../context';
import { LeftOutStore } from '../project/leftOutStore';
import { scaffoldBrain } from '../scaffold';
import { readMembers, upsertMember, writeOrigin, writeShared } from './files';
import {
  discoverCustomerBrains,
  joinBrain,
  previewJoin,
  type DiscoverCache,
  type JoinDeps,
} from './join';
import { WaitingClones } from './joinWaiting';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const NOW = new Date('2026-11-13T12:00:00.000Z');
const CUSTOMER = 'https://dev.azure.com/customer';
const COMPANY = 'https://dev.azure.com/company';
const WIKI = {
  wikiId: 'w1',
  wikiName: 'Webshop.wiki',
  type: 'projectWiki' as const,
  repositoryId: 'wr1',
  mappedPath: '/',
  version: 'wikiMaster',
  gitUrl: 'https://dev.azure.com/customer/Webshop/_git/Webshop.wiki',
  rootPath: '/',
};

let root: string;
let server: string;
let userData: string;
let brains: BrainStore;
let home: BrainHome | null;
let saved: { organizationUrl: string; project: string; pat: string }[];
let calls: { org: string; token: string; what: string }[];
let originDenied: boolean;
let repoDenied: boolean;
let repoUrl: string;
let extraRepos: { id: string; name: string; origin: string | null }[];

const companyLink = joinLink({
  organizationUrl: COMPANY,
  project: 'Brains',
  repositoryId: 'repo-1',
});
const customerLink = joinLink({
  organizationUrl: CUSTOMER,
  project: 'Webshop',
  repositoryId: 'repo-1',
});

/** The keeper's machine: a brain shared to the server, with its share files. */
async function keeperShares(dir: string) {
  await scaffoldBrain(git, dir, 'Webshop brain');
  await writeOrigin(dir, {
    format: 1,
    organizationUrl: CUSTOMER,
    project: 'Webshop',
    name: 'Webshop brain',
    keeper: { installId: 'install-1', name: 'Dries' },
    sharedAt: '2026-11-13T10:00:00.000Z',
  });
  await upsertMember(dir, {
    installId: 'install-1',
    name: 'Dries',
    joinedAt: '2026-11-13T10:00:00.000Z',
  });
  await writeShared(
    dir,
    {
      wiki: WIKI,
      lastRefreshAt: '2026-11-12T09:00:00.000Z',
      lastDigestAt: '2026-11-10T09:00:00.000Z',
      templatesVersion: 7,
    },
    new Date('2026-11-13T10:00:00.000Z'),
  );
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', 'Brain: shared']);
  await git.run(dir, ['remote', 'add', 'origin', server]);
  await git.run(dir, ['push', '-q', 'origin', 'HEAD:main']);
}

const serverFile = (rel: string) =>
  git.run(root, ['--git-dir', server, 'show', `main:${rel}`]).catch(() => null);

function deps(over: Partial<JoinDeps> = {}): JoinDeps {
  return {
    brains,
    git,
    home: {
      get: () => home,
      save: async (input) => {
        saved.push(input);
        home = {
          organizationUrl: input.organizationUrl,
          project: input.project,
          user: 'Ann',
        };
        return home;
      },
      token: async () => 'home-token',
    },
    connections: {
      list: () => [
        {
          id: 'c1',
          organizationUrl: CUSTOMER,
          project: 'Webshop',
          user: 'Ann',
        },
      ],
      token: async (id) => `token-${id}`,
    },
    userData,
    installId: async () => 'install-2',
    ado: (org, token) => ({
      itemText: async (project, repositoryId, p) => {
        calls.push({ org, token: await token(), what: `item ${repositoryId}` });
        if (originDenied)
          throw new AdoError('unauthorized', p, CODE_READ_DENIED, 403);
        const extra = extraRepos.find((r) => r.id === repositoryId);
        if (extra) return p === '/brain/origin.json' ? extra.origin : null;
        return repositoryId === 'repo-1' ? serverFile(p.slice(1)) : null;
      },
      repositoryById: async (id) => {
        calls.push({ org, token: await token(), what: `repo ${id}` });
        if (repoDenied)
          throw new AdoError('unauthorized', 'x', CODE_READ_DENIED, 403);
        return {
          id,
          name: 'webshop-brain',
          remoteUrl: repoUrl,
          project: org === COMPANY ? 'Brains' : 'Webshop',
          defaultBranch: 'refs/heads/main',
        };
      },
      repositories: async (project) => {
        calls.push({ org, token: await token(), what: `repos ${project}` });
        return [
          {
            id: 'repo-1',
            name: 'webshop-brain',
            remoteUrl: repoUrl,
            defaultBranch: 'refs/heads/main',
          },
          ...extraRepos.map((r) => ({
            id: r.id,
            name: r.name,
            remoteUrl: `${repoUrl}-${r.id}`,
            defaultBranch: null,
          })),
        ];
      },
    }),
    now: () => NOW,
    ...over,
  };
}

const brainFolders = () =>
  fs.readdir(path.join(userData, 'brains')).catch(() => [] as string[]);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-join-'));
  server = path.join(root, 'server.git');
  repoUrl = server;
  userData = path.join(root, 'userData');
  await fs.mkdir(userData);
  await git.run(root, ['init', '-q', '--bare', '-b', 'main', server]);
  await keeperShares(path.join(root, 'keeper'));
  brains = new BrainStore(path.join(root, 'brains.json'));
  await brains.load();
  home = { organizationUrl: COMPANY, project: 'Brains', user: 'Ann' };
  saved = [];
  calls = [];
  originDenied = false;
  repoDenied = false;
  extraRepos = [];
});

afterEach(async () => {
  await fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

describe('previewJoin', () => {
  it("gives the brain's name and customer project, read with the brain home's token", async () => {
    expect(await previewJoin(deps(), companyLink)).toEqual({
      name: 'Webshop brain',
      organizationUrl: CUSTOMER,
      project: 'Webshop',
      connectionId: 'c1',
      needsToken: false,
      alreadyHave: false,
    });
    expect(
      calls.every((c) => c.org === COMPANY && c.token === 'home-token'),
    ).toBe(true);
  });

  it('prefers a connection in the link organization over the brain home', async () => {
    await previewJoin(deps(), customerLink);
    expect(calls.map((c) => c.token)).toEqual(['token-c1', 'token-c1']);
  });

  it('has no connection id when the person has no connection for the customer project, and writes nothing', async () => {
    const d = deps({
      connections: {
        list: () => [
          {
            id: 'c2',
            organizationUrl: CUSTOMER,
            project: 'Intranet',
            user: 'Ann',
          },
        ],
        token: async (id) => `token-${id}`,
      },
    });
    const p = await previewJoin(d, companyLink);
    expect(p.connectionId).toBeNull();
    expect(p.name).toBe('Webshop brain');
    await expect(joinBrain(d, companyLink, {})).rejects.toThrow(
      'Add the Webshop project in Shellie first',
    );
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('asks for a token when no connection or brain home covers the organization', async () => {
    home = null;
    expect(await previewJoin(deps(), companyLink)).toMatchObject({
      needsToken: true,
      organizationUrl: COMPANY,
      connectionId: null,
    });
    expect(calls).toEqual([]);
  });

  it('names what the join needs of a token when it cannot read the brain, not only Work Items', async () => {
    originDenied = true;
    const e = await previewJoin(deps(), companyLink).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AdoError);
    expect((e as AdoError).kind).toBe('unauthorized');
    expect((e as AdoError).message).toBe(
      'Azure DevOps refused this token. The join needs a token with Code (Read), to fetch the brain, and Work Items (Read), for the project.',
    );
  });

  it('names the keeper when access is refused once origin.json is known', async () => {
    repoDenied = true;
    const e = await previewJoin(deps(), companyLink).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AdoError);
    expect((e as AdoError).kind).toBe('unauthorized');
    expect((e as AdoError).message).toBe(
      "You don't have access to this brain; ask Dries",
    );
  });

  it('says so when the repo holds no shared brain', async () => {
    const link = joinLink({
      organizationUrl: COMPANY,
      project: 'Brains',
      repositoryId: 'nope',
    });
    await expect(previewJoin(deps(), link)).rejects.toThrow(
      'This repo holds no shared brain',
    );
  });

  it('refuses anything that is not a join link', async () => {
    await expect(previewJoin(deps(), 'https://example.com')).rejects.toThrow(
      'not a Shellie join link',
    );
  });

  it('makes no Azure DevOps call for a link to another host', async () => {
    const evil = joinLink({
      organizationUrl: 'https://evil.example/x',
      project: 'Brains',
      repositoryId: 'repo-1',
    });
    await expect(previewJoin(deps(), evil, { pat: 'typed' })).rejects.toThrow(
      'not a Shellie join link',
    );
    await expect(joinBrain(deps(), evil, { pat: 'typed' })).rejects.toThrow(
      'not a Shellie join link',
    );
    expect(calls).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('refuses a brain in another organization than the brain home, with nothing to reach it', async () => {
    const elsewhere = joinLink({
      organizationUrl: 'https://dev.azure.com/elsewhere',
      project: 'Brains',
      repositoryId: 'repo-1',
    });
    const message =
      'This brain is in https://dev.azure.com/elsewhere. Your brain home is https://dev.azure.com/company; Shellie has one brain home for now.';
    await expect(
      previewJoin(deps(), elsewhere, { pat: 'typed' }),
    ).rejects.toThrow(message);
    await expect(
      joinBrain(deps(), elsewhere, { pat: 'typed' }),
    ).rejects.toThrow(message);
    expect(calls).toEqual([]);
    expect(saved).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('knows when the person already has a brain for that connection and project', async () => {
    await brains.add(
      BrainSchema.parse({
        id: 'mine',
        name: 'Mine',
        connectionId: 'c1',
        project: 'Webshop',
        path: path.join(root, 'mine'),
        createdAt: '2026-11-01T09:00:00.000Z',
      }),
    );
    expect((await previewJoin(deps(), companyLink)).alreadyHave).toBe(true);
    await expect(joinBrain(deps(), companyLink, {})).rejects.toThrow(
      'You already have a brain for this project',
    );
    expect(brains.list()).toHaveLength(1);
    expect(await brainFolders()).toEqual([]);
  });
});

describe('joinBrain', () => {
  it("clones the brain and records it on the person's connection with the shared facts", async () => {
    const b = await joinBrain(deps(), companyLink, {});
    expect(path.dirname(b.path)).toBe(path.join(userData, 'brains'));
    expect(path.basename(b.path)).toBe(b.id);
    expect(brains.get(b.id)).toEqual(b);
    expect(b).toMatchObject({
      name: 'Webshop brain',
      connectionId: 'c1',
      project: 'Webshop',
      wiki: WIKI,
      lastRefreshAt: '2026-11-12T09:00:00.000Z',
      lastDigestAt: '2026-11-10T09:00:00.000Z',
      templatesVersion: 7,
      createdAt: NOW.toISOString(),
      sharing: {
        home: 'company',
        remoteUrl: server,
        repositoryId: 'repo-1',
        homeOrganizationUrl: COMPANY,
        homeProject: 'Brains',
        joinedAt: NOW.toISOString(),
        lastPullAt: null,
        lastPushAt: null,
        status: 'pending',
        heldFile: null,
      },
    });
    expect(b.options).toEqual(BrainSchema.parse({ ...b, options: {} }).options);
    const members = await readMembers(b.path);
    expect(members?.members.map((m) => [m.installId, m.name])).toEqual([
      ['install-1', 'Dries'],
      ['install-2', 'Ann'],
    ]);
    expect(
      (await git.run(b.path, ['log', '-1', '--format=%s|%ae|%an'])).trim(),
    ).toBe('Brain: joined|install-2@install.shellie|Ann');
    expect(
      (await git.run(b.path, ['config', '--local', 'user.email'])).trim(),
    ).toBe('install-2@install.shellie');
    expect((await git.run(b.path, ['status', '--porcelain'])).trim()).toBe('');
    // The sync pushes it; the join itself does not.
    expect(await serverFile('brain/members.json')).not.toContain('install-2');
  });

  it('marks a brain joined in the customer project as such', async () => {
    const b = await joinBrain(deps(), customerLink, {});
    expect(b.sharing).toMatchObject({
      home: 'customer',
      homeOrganizationUrl: CUSTOMER,
      homeProject: 'Webshop',
    });
  });

  it('leaves no folder and no record when the clone fails', async () => {
    repoUrl = path.join(root, 'gone.git');
    await expect(joinBrain(deps(), companyLink, {})).rejects.toThrow();
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('removes the clone and records nothing when a step after the clone fails', async () => {
    const d = deps({
      installId: async () => {
        throw new Error('disk full');
      },
    });
    await expect(joinBrain(d, companyLink, {})).rejects.toThrow('disk full');
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('signs the clone in with the token it found, never on the command line', async () => {
    repoUrl = 'https://dev.azure.com/company/Brains/_git/webshop-brain';
    const seen: { args: string[]; env?: Record<string, string> }[] = [];
    const spy = new GitClient();
    vi.spyOn(spy, 'run').mockImplementation(async (_cwd, args, opts) => {
      seen.push({ args, env: opts?.env });
      throw new Error('offline');
    });
    await expect(
      joinBrain(deps({ git: spy }), companyLink, {}),
    ).rejects.toThrow('offline');
    const clone = seen.find((s) => s.args.includes('clone'));
    expect(clone?.args.join(' ')).not.toContain('home-token');
    const header = Buffer.from(':home-token').toString('base64');
    expect(Object.values(clone?.env ?? {}).join(' ')).toContain(header);
    expect(await brainFolders()).toEqual([]);
  });

  it('saves a token typed at the link as the brain home when there is none', async () => {
    home = null;
    const d = deps({ connections: { list: () => [], token: async () => '' } });
    expect(
      (await previewJoin(d, companyLink, { pat: 'typed' })).needsToken,
    ).toBe(false);
    expect(calls.every((c) => c.token === 'typed')).toBe(true);
    // No connection for the customer project yet: nothing is saved.
    await expect(joinBrain(d, companyLink, { pat: 'typed' })).rejects.toThrow(
      'Add the Webshop project',
    );
    expect(saved).toEqual([]);
    const withConnection = deps({
      home: { ...d.home },
    });
    await joinBrain(withConnection, companyLink, { pat: 'typed' });
    expect(saved).toEqual([
      { organizationUrl: COMPANY, project: 'Brains', pat: 'typed' },
    ]);
  });

  it('never makes a customer organization the brain home', async () => {
    home = null;
    const b = await joinBrain(deps(), customerLink, { pat: 'typed' });
    expect(b.sharing?.home).toBe('customer');
    expect(saved).toEqual([]);
  });

  it('saves no brain home when the join fails after the clone', async () => {
    home = null;
    const d = deps({
      installId: async () => {
        throw new Error('disk full');
      },
    });
    await expect(joinBrain(d, companyLink, { pat: 'typed' })).rejects.toThrow(
      'disk full',
    );
    expect(saved).toEqual([]);
  });

  it('records nothing when the brain home cannot be saved', async () => {
    home = null;
    const d = deps();
    d.home.save = async () => {
      throw new Error('Token encryption is not available');
    };
    await expect(joinBrain(d, companyLink, { pat: 'typed' })).rejects.toThrow(
      'Token encryption is not available',
    );
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('keeps an existing brain home when a token is typed', async () => {
    await joinBrain(deps(), companyLink, { pat: 'typed' });
    expect(saved).toEqual([]);
  });
});

describe('discoverCustomerBrains', () => {
  it("lists the project's repos whose origin.json is that project's, once per session", async () => {
    const otherOrigin = JSON.stringify({
      format: 1,
      organizationUrl: CUSTOMER,
      project: 'Intranet',
      name: 'Intranet brain',
      keeper: { installId: 'x', name: 'Bo' },
      sharedAt: '2026-11-13T10:00:00.000Z',
    });
    extraRepos = [
      { id: 'repo-2', name: 'webshop', origin: null },
      { id: 'repo-3', name: 'intranet-brain', origin: otherOrigin },
      { id: 'repo-4', name: 'broken', origin: '{not json' },
    ];
    const cache: DiscoverCache = new Map();
    const want = [
      {
        repositoryId: 'repo-1',
        name: 'Webshop brain',
        joinLink: customerLink,
      },
    ];
    expect(await discoverCustomerBrains(deps(), 'c1', { cache })).toEqual(want);
    const listed = () => calls.filter((c) => c.what.startsWith('repos')).length;
    expect(listed()).toBe(1);
    expect(
      calls.every((c) => c.org === CUSTOMER && c.token === 'token-c1'),
    ).toBe(true);
    expect(await discoverCustomerBrains(deps(), 'c1', { cache })).toEqual(want);
    expect(listed()).toBe(1);
    await discoverCustomerBrains(deps(), 'c1', { cache, refresh: true });
    expect(listed()).toBe(2);
  });

  it('finds none in a GitHub project, and asks nothing', async () => {
    const d = deps();
    const github = {
      ...d,
      connections: {
        ...d.connections,
        list: () => [
          {
            id: 'g1',
            organizationUrl: 'https://github.com/acme',
            project: 'Roadmap',
            user: null,
            provider: 'github' as const,
          },
        ],
      },
    };
    expect(
      await discoverCustomerBrains(github, 'g1', { cache: new Map() }),
    ).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("a brain in a repo of the keeper's own", () => {
  const parseRepo = (url: string) => ({
    remoteUrl: url,
    host: 'github.com',
    owner: 'acme',
    name: 'brain',
  });
  const own = () => deps({ parseRepo, ado: undefined });

  it('of a GitHub project joins on the connection of that owner and board', async () => {
    const keeper = path.join(root, 'keeper');
    await writeOrigin(keeper, {
      format: 1,
      organizationUrl: 'https://github.com/Acme',
      project: 'Webshop',
      name: 'Webshop brain',
      keeper: { installId: 'install-1', name: 'Dries' },
      sharedAt: '2026-11-13T10:00:00.000Z',
    });
    await git.run(keeper, ['commit', '-qam', 'origin']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
    const on = (owner: string) => ({
      ...own(),
      connections: {
        list: () => [
          {
            id: 'g1',
            organizationUrl: `https://github.com/${owner}`,
            project: 'Webshop',
            user: 'ann',
            provider: 'github' as const,
          },
        ],
        token: async () => '',
      },
    });
    await expect(joinBrain(on('other'), server)).rejects.toThrow(
      'Add the Webshop project in Shellie first',
    );
    expect((await joinBrain(on('acme'), server)).connectionId).toBe('g1');
  });

  it('previews and joins by the pasted address, with no Azure DevOps call and no token', async () => {
    home = null;
    expect(await previewJoin(own(), server)).toEqual({
      name: 'Webshop brain',
      organizationUrl: CUSTOMER,
      project: 'Webshop',
      connectionId: 'c1',
      needsToken: false,
      alreadyHave: false,
      own: true,
    });
    const b = await joinBrain(
      own(),
      `shellie://join?url=${encodeURIComponent(server)}`,
    );
    expect(b.sharing).toMatchObject({
      home: 'repo',
      remoteUrl: server,
      repositoryId: '',
      homeOrganizationUrl: 'https://github.com/acme',
      homeProject: 'brain',
    });
    expect(b.connectionId).toBe('c1');
    expect(calls).toEqual([]);
    expect(saved).toEqual([]);
    expect((await readMembers(b.path))?.members.map((m) => m.name)).toEqual([
      'Dries',
      'Ann',
    ]);
    expect(
      (await git.run(b.path, ['config', '--get', 'core.autocrlf'])).trim(),
    ).toBe('false');
    await expect(joinBrain(own(), server)).rejects.toThrow(
      /already have a brain/,
    );
  });

  it('says so when the repo holds no brain, or git cannot open it', async () => {
    const empty = path.join(root, 'empty.git');
    await git.run(root, ['init', '-q', '--bare', '-b', 'main', empty]);
    await expect(previewJoin(own(), empty)).rejects.toThrow(
      /holds no shared brain/,
    );
    await expect(
      previewJoin(own(), path.join(root, 'nowhere.git')),
    ).rejects.toThrow(/acme\/brain on github.com/);
    await expect(previewJoin(deps(), 'not a link')).rejects.toThrow(
      /not a Shellie join link or the address/,
    );
    expect(await brainFolders()).toEqual([]);
  });
});

describe('a brain with a project page', () => {
  const PAT = 'typed-pat-1234';
  let conns: Connection[];
  let checked: ConnectionInput[];
  let savedConnections: ConnectionInput[];
  let forgotten: string[];
  let fetched: { connectionId: string; items: FetchItem[] }[];
  let refuse: string | null;
  let inUse: boolean;
  let leftOut: LeftOutStore;
  let waiting: WaitingClones;

  const conn = (over: Partial<Connection>): Connection =>
    ({
      id: 'c1',
      name: 'Webshop',
      organizationUrl: CUSTOMER,
      project: 'Webshop',
      user: 'Ann',
      provider: 'azure-devops',
      ...over,
    }) as Connection;

  const waitingFolders = () =>
    fs
      .readdir(path.join(userData, 'brains-joining'))
      .catch(() => [] as string[]);

  /** The keeper's brain at skills version 20 with a project page and repository pages, pushed to the server. */
  async function keeperDescribes(
    o: {
      project?: string;
      templatesVersion?: number;
      tracker?: ProjectFacts['tracker'];
      name?: string;
    } = {},
  ) {
    const keeper = path.join(root, 'keeper');
    await writeShared(
      keeper,
      {
        wiki: WIKI,
        lastRefreshAt: null,
        lastDigestAt: null,
        templatesVersion: o.templatesVersion ?? 20,
      },
      NOW,
    );
    const today = '2026-12-21';
    await fs.writeFile(
      path.join(keeper, PROJECT_PAGE),
      o.project ??
        writeProjectPage(
          {
            name: o.name ?? 'Webshop',
            tracker: o.tracker ?? {
              kind: 'azure-devops',
              organization: 'customer',
              project: 'Webshop',
            },
            signIns: ['Azure DevOps customer'],
            bots: ['triage', 'keeper'],
          },
          { summary: 'The webshop.', body: '', today },
        ),
    );
    const repo = (address: string) =>
      writeRepositoryPage(
        'x',
        {
          address,
          role: 'work',
          defaultBranch: 'main',
          needs: [],
          callsRepository: [],
          dependsOnRepository: [],
          usesRepositoryAsReference: [],
          showsHowToUseRepository: [],
          settings: null,
        },
        { summary: 'A repository.', body: '', today },
      );
    await fs.writeFile(
      path.join(keeper, 'wiki', 'shellie-repo-api.md'),
      repo('https://github.com/acme/Api.git'),
    );
    await fs.writeFile(
      path.join(keeper, 'wiki', 'shellie-repo-web.md'),
      repo('git@github.com:acme/web.git'),
    );
    await fs.writeFile(
      path.join(keeper, 'wiki', 'shellie-repo-tool.md'),
      repo('http://example.com/acme/tool.git'),
    );
    await git.run(keeper, ['add', '-A']);
    await git.run(keeper, ['commit', '-q', '-m', 'Brain: project pages']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
  }

  function projectDeps(over: Partial<JoinDeps> = {}): JoinDeps {
    const list = () => conns;
    return deps({
      connections: { list, token: async (id) => `token-${id}` },
      project: {
        waiting,
        connection: {
          connections: { list, token: async (id) => `token-${id}` },
          check: async (input) => {
            checked.push(input);
            if (refuse) throw new Error(refuse);
            return {};
          },
          save: async (input) => {
            if (refuse) throw new Error(refuse);
            savedConnections.push(input);
            const c = conn({
              id: `made-${savedConnections.length}`,
              organizationUrl: input.organizationUrl,
              project: input.project,
            });
            conns.push(c);
            return c;
          },
        },
        forget: async (id) => {
          forgotten.push(id);
          if (inUse) return false;
          conns = conns.filter((c) => c.id !== id);
          return true;
        },
        repos: () => [],
        remoteUrl: async () => null,
        fetch: async (connectionId, items) => {
          fetched.push({ connectionId, items });
        },
        leftOut,
      },
      ...over,
    });
  }

  beforeEach(async () => {
    conns = [];
    checked = [];
    savedConnections = [];
    forgotten = [];
    fetched = [];
    refuse = null;
    inUse = false;
    home = null;
    leftOut = new LeftOutStore(path.join(userData, 'project-left-out.json'));
    waiting = new WaitingClones(path.join(userData, 'brains-joining'));
  });

  /** What the join screen sends back: the preview's clone and what it showed, and the person's choices. */
  const choose = (
    p: JoinPreview,
    over: Partial<JoinProjectChoice> = {},
  ): JoinProjectChoice => ({
    joinKey: p.joinKey,
    seen: p.projectPage?.seen,
    fetch: [],
    leaveOut: [],
    ...over,
  });

  it('joins a version 20 brain with no connection: makes it from the page, fetches the ticked repositories, keeps the left-out', async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(p.connectionId).toBeNull();
    expect(p.joinKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.projectPage?.facts?.name).toBe('Webshop');
    expect(p.projectPage?.problems).toEqual([]);
    expect(p.projectPage?.differs).toBeNull();
    expect(p.projectPage?.bots).toBe(2);
    // The preview checks the token for the page's organization and makes nothing.
    expect(p.projectPage?.connection).toEqual({
      state: 'would-be-made',
      note: null,
    });
    expect(checked.map((c) => c.pat)).toEqual([PAT]);
    expect(savedConnections).toEqual([]);
    expect(conns).toEqual([]);
    const rows = p.projectPage?.repositories ?? [];
    expect(rows.map((r) => [r.identity, r.name, r.here])).toEqual([
      ['github.com/acme/api', 'Api', false],
      ['example.com/acme/tool', 'tool', false],
      ['github.com/acme/web', 'web', false],
    ]);
    expect(rows[1].problems.map((x) => x.message)).toEqual([
      'Shellie fetches a repository only from an https or ssh address.',
    ]);
    expect(await waitingFolders()).toEqual([p.joinKey]);
    expect(brains.list()).toEqual([]);
    // A second preview of this screen uses its clone again.
    expect(
      (await previewJoin(d, customerLink, { pat: PAT, joinKey: p.joinKey }))
        .joinKey,
    ).toBe(p.joinKey);

    const b = await joinBrain(d, customerLink, {
      pat: PAT,
      project: choose(p, {
        // The tool's address is not https or ssh: it is never handed to the queue, ticked or not.
        fetch: ['github.com/acme/api', 'example.com/acme/tool'],
        leaveOut: ['github.com/acme/web', 'github.com/elsewhere/x'],
      }),
    });
    expect(savedConnections).toMatchObject([
      {
        organizationUrl: 'https://dev.azure.com/customer',
        project: 'Webshop',
        pat: PAT,
        provider: 'azure-devops',
      },
    ]);
    expect(b.connectionId).toBe('made-1');
    expect(b.project).toBe('Webshop');
    expect(brains.list().map((x) => x.id)).toEqual([b.id]);
    expect(fetched).toEqual([
      {
        connectionId: 'made-1',
        items: [
          {
            identity: 'github.com/acme/api',
            address: 'https://github.com/acme/Api.git',
            defaultBranch: 'main',
          },
        ],
      },
    ]);
    expect(await leftOut.get(b.id)).toEqual(['github.com/acme/web']);
    // The clone the preview made was moved in, and holds no sign-in in its config.
    expect(await waitingFolders()).toEqual([]);
    expect(await brainFolders()).toEqual([b.id]);
    const config = await fs.readFile(
      path.join(b.path, '.git', 'config'),
      'utf8',
    );
    expect(config).not.toContain(PAT);
    expect(config.toLowerCase()).not.toContain('extraheader');
    expect(forgotten).toEqual([]);
  });

  it('refuses when the project changed since the preview, making nothing', async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    // The keeper points the page at another organization; the join's own clone sees it.
    await keeperDescribes({
      tracker: {
        kind: 'azure-devops',
        organization: 'other',
        project: 'Webshop',
      },
    });
    await expect(
      joinBrain(d, customerLink, {
        pat: PAT,
        project: choose(p, { joinKey: undefined }),
      }),
    ).rejects.toThrow('The project changed since you looked. Look again.');
    // Without what was shown the join does not act either.
    await expect(
      joinBrain(d, customerLink, {
        pat: PAT,
        project: { fetch: [], leaveOut: [] },
      }),
    ).rejects.toThrow('The project changed since you looked. Look again.');
    expect(checked.map((c) => c.organizationUrl)).toEqual([
      'https://dev.azure.com/customer',
    ]);
    expect(savedConnections).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('brings the preview’s clone up to date at Set up: refuses changed pages, joins an unrelated commit', async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    // The keeper points the page at another organization after the preview; the waiting clone is the preview's.
    await keeperDescribes({
      tracker: {
        kind: 'azure-devops',
        organization: 'other',
        project: 'Webshop',
      },
    });
    await expect(
      joinBrain(d, customerLink, { pat: PAT, project: choose(p) }),
    ).rejects.toThrow('The project changed since you looked. Look again.');
    expect(savedConnections).toEqual([]);
    expect(brains.list()).toEqual([]);

    // The keeper puts it back, the screen looks again; then a member's commit that leaves the pages as they were:
    // the join goes on with it.
    await keeperDescribes();
    const again = await previewJoin(d, customerLink, { pat: PAT });
    const keeper = path.join(root, 'keeper');
    await fs.writeFile(path.join(keeper, 'wiki', 'later.md'), '# Later\n');
    await git.run(keeper, ['add', '-A']);
    await git.run(keeper, ['commit', '-q', '-m', 'Brain: a later page']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
    const b = await joinBrain(d, customerLink, {
      pat: PAT,
      project: choose(again),
    });
    await fs.access(path.join(b.path, 'wiki', 'later.md'));
  });

  it('goes on with what was shown when the waiting clone cannot be fetched', async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    // The brain's server cannot be reached at Set up.
    await git.run(path.join(userData, 'brains-joining', p.joinKey!), [
      'remote',
      'set-url',
      'origin',
      path.join(root, 'nowhere.git'),
    ]);
    const b = await joinBrain(d, customerLink, {
      pat: PAT,
      project: choose(p),
    });
    expect(brains.list().map((x) => x.id)).toEqual([b.id]);
  });

  it("says so when the preview's clone is gone mid-read, never reading it as an older brain", async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    // Another screen cannot remove it (its key is this screen's): a folder that went away by other means is an error.
    await waiting.abandon(randomUUID());
    expect(await waitingFolders()).toEqual([p.joinKey]);
    const gone = new WaitingClones(path.join(userData, 'brains-joining'));
    const real = gone.take.bind(gone);
    vi.spyOn(gone, 'take').mockImplementation(async (key, of) => {
      const dir = await real(key, of);
      if (dir) await fs.rm(dir, { recursive: true, force: true });
      return dir;
    });
    await expect(
      joinBrain(
        projectDeps({ project: { ...projectDeps().project!, waiting: gone } }),
        customerLink,
        { pat: PAT, project: choose(p, { joinKey: undefined }) },
      ),
    ).rejects.toThrow("Shellie's copy of the brain for this join is gone");
    expect(savedConnections).toEqual([]);
    expect(brains.list()).toEqual([]);
  });

  it('records the brain on the connection already there, making nothing', async () => {
    await keeperDescribes();
    conns = [conn({ id: 'c1' })];
    const d = projectDeps();
    const p = await previewJoin(d, customerLink);
    expect(p.projectPage?.connection).toEqual({
      state: 'there',
      connectionId: 'c1',
    });
    expect(p.connectionId).toBe('c1');
    const b = await joinBrain(d, customerLink, { project: choose(p) });
    expect(b.connectionId).toBe('c1');
    expect(savedConnections).toEqual([]);
    expect(fetched).toEqual([]);
  });

  it("records a GitHub-tracked brain kept in Azure DevOps under the connection's project, where a task finds it", async () => {
    await keeperDescribes({
      tracker: { kind: 'github', owner: 'acme', board: 3 },
      name: 'Shop',
    });
    conns = [
      conn({
        id: 'g1',
        provider: 'github',
        organizationUrl: 'https://github.com/acme',
        project: 'Shop board',
        github: {
          owner: 'acme',
          ownerKind: 'organization',
          board: { id: 'PVT_1', number: 3, title: 'Shop board' },
        } as Connection['github'],
      }),
    ];
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(p.projectPage?.connection).toEqual({
      state: 'there',
      connectionId: 'g1',
    });
    expect(p.projectPage?.differs).toBe(
      'This brain was made for Webshop. Its project page says Shop.',
    );
    const b = await joinBrain(d, customerLink, {
      pat: PAT,
      project: choose(p),
    });
    expect(b).toMatchObject({ connectionId: 'g1', project: 'Shop board' });
    expect(taskBrainOf(brains, 'g1', null, () => 'Shop board')?.id).toBe(b.id);
    expect((await previewJoin(d, customerLink, { pat: PAT })).alreadyHave).toBe(
      true,
    );
  });

  it('joins a brain with older skills as today, and needs the project added first', async () => {
    await keeperDescribes({ templatesVersion: 19 });
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(p.projectPage).toBeNull();
    await expect(
      joinBrain(d, customerLink, { pat: PAT, project: choose(p) }),
    ).rejects.toThrow('Add the Webshop project in Shellie first');
    expect(checked).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
    expect(await waitingFolders()).toEqual([]);
    conns = [conn({ id: 'c1' })];
    expect((await joinBrain(d, customerLink, { pat: PAT })).connectionId).toBe(
      'c1',
    );
  });

  it('stops on a project page that does not fit its form, making nothing', async () => {
    await keeperDescribes({
      project: '---\ntype: shellieProject\nname: Webshop\n---\n',
    });
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(p.projectPage?.facts).toBeNull();
    expect(p.projectPage?.problems.length).toBeGreaterThan(0);
    expect(p.projectPage?.connection).toBeNull();
    await expect(
      joinBrain(d, customerLink, {
        pat: PAT,
        project: choose(p, { fetch: ['github.com/acme/api'] }),
      }),
    ).rejects.toThrow(/^The project page does not fit its form\./);
    expect(checked).toEqual([]);
    expect(savedConnections).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(fetched).toEqual([]);
    expect(await brainFolders()).toEqual([]);
    expect(await waitingFolders()).toEqual([]);
  });

  it('asks for the tracker sign-in when the link was opened with another organization, then joins with it', async () => {
    await keeperDescribes();
    home = { organizationUrl: COMPANY, project: 'Brains', user: 'Ann' };
    const d = projectDeps();
    const p = await previewJoin(d, companyLink);
    expect(p.projectPage?.connection).toEqual({
      state: 'needs-sign-in',
      for: 'azure-devops',
      where: 'customer on Azure DevOps',
    });
    await expect(
      joinBrain(d, companyLink, { project: choose(p) }),
    ).rejects.toThrow('Sign in for customer on Azure DevOps');
    expect(savedConnections).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
    expect(await waitingFolders()).toEqual([]);
    const again = await previewJoin(d, companyLink, {
      signInForTracker: { pat: PAT },
    });
    expect(again.projectPage?.connection?.state).toBe('would-be-made');
    const b = await joinBrain(d, companyLink, {
      project: choose(again, { signInForTracker: { pat: PAT } }),
    });
    expect(b.connectionId).toBe('made-1');
    // The brain home's token went only to the brain's organization.
    expect(savedConnections.map((c) => c.pat)).toEqual([PAT]);
  });

  it('removes the connection it made when the brain cannot be recorded, and a second join of the link works', async () => {
    await keeperDescribes();
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    const add = vi
      .spyOn(brains, 'add')
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(
      joinBrain(d, customerLink, {
        pat: PAT,
        project: choose(p, { fetch: ['github.com/acme/api'] }),
      }),
    ).rejects.toThrow('disk full');
    expect(forgotten).toEqual(['made-1']);
    expect(conns).toEqual([]);
    expect(fetched).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
    expect(await waitingFolders()).toEqual([]);
    add.mockRestore();
    // The preview's clone went with the failed join: this join clones again, and its commit is the one shown.
    const b = await joinBrain(d, customerLink, {
      pat: PAT,
      project: choose(p, { fetch: ['github.com/acme/api'] }),
    });
    expect(b.connectionId).toBe('made-2');
    expect(fetched.map((f) => f.connectionId)).toEqual(['made-2']);
  });

  it('keeps a connection it made that is in use by now, and says the brain was not joined', async () => {
    await keeperDescribes();
    inUse = true;
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    vi.spyOn(brains, 'add').mockRejectedValueOnce(new Error('disk full'));
    await expect(
      joinBrain(d, customerLink, { pat: PAT, project: choose(p) }),
    ).rejects.toThrow(
      'disk full The project is connected on this computer now; the brain was not joined.',
    );
    expect(forgotten).toEqual(['made-1']);
    expect(conns.map((c) => c.id)).toEqual(['made-1']);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('makes nothing when the sign-in is refused', async () => {
    await keeperDescribes();
    refuse = 'This token cannot open the project.';
    const d = projectDeps();
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(p.projectPage?.connection).toEqual({
      state: 'refused',
      message: 'This token cannot open the project.',
    });
    await expect(
      joinBrain(d, customerLink, { pat: PAT, project: choose(p) }),
    ).rejects.toThrow('This token cannot open the project.');
    expect(conns).toEqual([]);
    expect(brains.list()).toEqual([]);
    expect(await brainFolders()).toEqual([]);
  });

  it('joins on the connection picked when several are the tracker, and refuses another', async () => {
    await keeperDescribes();
    conns = [
      conn({ id: 'c1' }),
      conn({ id: 'c2', organizationUrl: 'https://customer.visualstudio.com' }),
    ];
    const d = projectDeps();
    const p = await previewJoin(d, customerLink);
    expect(p.projectPage?.connection?.state).toBe('several');
    await expect(
      joinBrain(d, customerLink, { project: choose(p) }),
    ).rejects.toThrow(/Choose the one/);
    await expect(
      joinBrain(d, customerLink, {
        project: choose(p, { joinKey: undefined, connectionId: 'c9' }),
      }),
    ).rejects.toThrow("That connection is not the project page's tracker.");
    const b = await joinBrain(d, customerLink, {
      project: choose(p, { joinKey: undefined, connectionId: 'c2' }),
    });
    expect(b.connectionId).toBe('c2');
    expect(savedConnections).toEqual([]);
  });

  it('shows a repository on this computer as here', async () => {
    await keeperDescribes();
    const here = path.join(root, 'api');
    await fs.mkdir(here);
    const d = projectDeps();
    d.project = {
      ...d.project!,
      repos: () => [{ path: here }],
      remoteUrl: async () => 'https://github.com/acme/api',
    };
    const p = await previewJoin(d, customerLink, { pat: PAT });
    expect(
      p.projectPage?.repositories.map((r) => [r.identity, r.here]),
    ).toEqual([
      ['github.com/acme/api', true],
      ['example.com/acme/tool', false],
      ['github.com/acme/web', false],
    ]);
  });

  it('removes the waiting clone when its screen closes', async () => {
    await keeperDescribes();
    const p = await previewJoin(projectDeps(), customerLink, { pat: PAT });
    expect(await waitingFolders()).toEqual([p.joinKey]);
    await waiting.abandon(p.joinKey ?? '');
    expect(await waitingFolders()).toEqual([]);
    expect(brains.list()).toEqual([]);
  });
});
