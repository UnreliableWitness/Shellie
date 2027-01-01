import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema } from '../../../shared/brain';
import {
  joinLink,
  repoJoinLink,
  type BrainHome,
  type Origin,
} from '../../../shared/brainShare';
import { AdoError, CODE_READ_DENIED } from '../../services/AdoClient';
import { GitClient, GitError } from '../../services/GitClient';
import { connectionIdForBrain, createGitAuth } from '../../services/gitAuth';
import { TrackerError, TrackerRateLimited } from '../../trackers/TrackerError';
import { createBrainGitAuth } from './repoSignIn';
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
import { isBrainFolder, scaffoldBrain } from '../scaffold';
import { writeConfluenceFile } from './confluenceFile';
import {
  readMembers,
  readOrigin,
  upsertMember,
  writeOrigin,
  writeShared,
} from './files';
import {
  discoverCustomerBrains,
  joinBrain,
  previewJoin,
  type DiscoverCache,
  type JoinDeps,
} from './join';
import { WaitingClones } from './joinWaiting';
import { noTidying } from '../../test-helpers/noTidying';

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
  await noTidying(server);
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

  it('keeps the id the brain was shared with, and joins one from before ids', async () => {
    const old = await joinBrain(deps(), companyLink, {});
    expect(old.projectId).toBeUndefined();
    await brains.remove(old.id);
    const keeper = path.join(root, 'keeper');
    const origin = await readOrigin(keeper);
    if (!origin) throw new Error('no origin');
    await writeOrigin(keeper, { ...origin, projectId: 'p-1' });
    await git.run(keeper, ['commit', '-q', '-am', 'Brain: id']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
    const b = await joinBrain(deps(), companyLink, {});
    expect(b.projectId).toBe('p-1');
  });

  it('takes a Confluence choice from its own file', async () => {
    const space = {
      kind: 'confluence' as const,
      siteUrl: 'https://acme.atlassian.net',
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    };
    const keeper = path.join(root, 'keeper');
    await writeConfluenceFile(keeper, space, NOW);
    await git.run(keeper, ['add', '-A']);
    await git.run(keeper, ['commit', '-q', '-m', 'Brain: shared facts']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
    const b = await joinBrain(deps(), companyLink, {});
    expect(b).toMatchObject({ wiki: null, confluence: space });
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
    expect(
      (await git.run(b.path, ['config', '--get', 'core.symlinks'])).trim(),
    ).toBe('false');
    await expect(joinBrain(own(), server)).rejects.toThrow(
      /already have a brain/,
    );
  });

  it('says so when the repo holds no brain, or git cannot open it', async () => {
    const empty = path.join(root, 'empty.git');
    await git.run(root, ['init', '-q', '--bare', '-b', 'main', empty]);
    await noTidying(empty);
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

  describe('of a GitHub project, in a repo of its owner', () => {
    const ADDRESS = 'https://github.com/acme/webshop-brain.git';

    beforeEach(async () => {
      await writeOrigin(path.join(root, 'keeper'), {
        format: 1,
        organizationUrl: 'https://github.com/acme',
        project: 'Shop',
        name: 'Webshop brain',
        keeper: { installId: 'install-1', name: 'Dries' },
        sharedAt: '2026-11-13T10:00:00.000Z',
        board: 3,
      });
      await keeperDescribes({
        tracker: { kind: 'github', owner: 'acme', board: 3 },
        name: 'Shop',
      });
    });
    /** Git whose GitHub is the local server: it notes whether each call to it carried a token. */
    const localGithub = (signedIn: boolean[]) => {
      const g = new GitClient();
      const run = g.run.bind(g);
      vi.spyOn(g, 'run').mockImplementation(async (cwd, args, opts) => {
        if (args.includes(ADDRESS))
          signedIn.push('GIT_CONFIG_COUNT' in (opts?.env ?? {}));
        return run(
          cwd,
          args.map((a) => (a === ADDRESS ? server : a)),
          opts,
        );
      });
      return g;
    };

    it('lives with the project when its connection is there', async () => {
      conns = [
        conn({
          id: 'g1',
          provider: 'github',
          organizationUrl: 'https://github.com/acme',
          project: 'Shop board',
          github: {
            owner: 'acme',
            ownerKind: 'organization',
            board: { id: 'b3', number: 3, title: 'Shop board' },
          } as Connection['github'],
        }),
      ];
      const signedIn: boolean[] = [];
      const d = projectDeps({ git: localGithub(signedIn) });
      const p = await previewJoin(d, ADDRESS);
      expect(p).toMatchObject({ connectionId: 'g1', alreadyHave: false });
      const b = await joinBrain(d, ADDRESS, { project: choose(p) });
      expect(b).toMatchObject({
        connectionId: 'g1',
        project: 'Shop board',
        sharing: { home: 'customer' },
      });
      expect(new Set(signedIn)).toEqual(new Set([true]));
    });

    it('stays a repo of its own when the join makes the connection', async () => {
      const signedIn: boolean[] = [];
      const d = projectDeps({ git: localGithub(signedIn) });
      // The GitHub the page's connection is checked against: the person's own account with the page's board.
      d.project!.connection.githubFetch = async (url) => {
        const at = String(url);
        const board = {
          number: 3,
          id: 'b3',
          title: 'Shop board',
          closed: false,
          fields: { nodes: [] },
        };
        const answer = at.endsWith('/user')
          ? { login: 'acme' }
          : at.endsWith('/graphql')
            ? {
                data: { repositoryOwner: { projectsV2: { nodes: [board] } } },
              }
            : [];
        return new Response(JSON.stringify(answer));
      };
      const p = await previewJoin(d, ADDRESS);
      const b = await joinBrain(d, ADDRESS, {
        project: choose(p, { signInForTracker: { pat: PAT } }),
      });
      expect(b).toMatchObject({
        connectionId: 'made-1',
        project: 'Shop board',
        sharing: { home: 'repo' },
      });
      // The machine's git opened it, and goes on doing so.
      expect(b.sharing?.signIn).toBeNull();
      expect(new Set(signedIn)).toEqual(new Set([false]));
    });
  });

  describe('of a project of several repositories', () => {
    const ADDRESS = 'https://github.com/acme/shop-brain.git';
    let renamed: [string, string][];
    const own = (repository: string, over: Partial<Connection> = {}) =>
      conn({
        id: repository,
        provider: 'github',
        organizationUrl: 'https://github.com/acme',
        project: repository,
        github: {
          owner: 'acme',
          ownerKind: 'organization',
          board: null,
          repository,
        },
        ...over,
      });
    const github = () => {
      const g = new GitClient();
      const run = g.run.bind(g);
      vi.spyOn(g, 'run').mockImplementation((cwd, args, opts) =>
        run(
          cwd,
          args.map((a) => (a === ADDRESS ? server : a)),
          opts,
        ),
      );
      return g;
    };
    const joinDeps = (over: Partial<JoinDeps> = {}) => {
      const d = projectDeps({ git: github(), ...over });
      d.project!.rename = async (id, project) => {
        renamed.push([id, project]);
        conns = conns.map((c) => (c.id === id ? { ...c, project } : c));
      };
      return d;
    };
    /** A brain of the person's own for `connectionId`, with a file of its own. */
    const ownBrain = async (
      connectionId: string,
      over: Partial<Parameters<typeof BrainSchema.parse>[0] & object> = {},
    ) => {
      const dir = path.join(root, 'own');
      await scaffoldBrain(git, dir, 'Mine');
      await brains.add(
        BrainSchema.parse({
          id: 'mine',
          name: 'Mine',
          path: dir,
          createdAt: '2026-12-31T09:00:00.000Z',
          connectionId,
          project: connectionId,
          ...over,
        }),
      );
      return dir;
    };
    const live = () =>
      brains
        .list()
        .filter((b) => !b.archived)
        .map((b) => b.name);

    beforeEach(async () => {
      renamed = [];
      // It began with api, and works on api and web.
      await writeOrigin(path.join(root, 'keeper'), {
        format: 1,
        organizationUrl: 'https://github.com/acme',
        project: 'Shop',
        name: 'Shop brain',
        keeper: { installId: 'install-1', name: 'Dries' },
        sharedAt: '2026-11-13T10:00:00.000Z',
        repository: 'api',
        projectId: 'p-1',
      });
      await keeperDescribes({
        tracker: {
          kind: 'github',
          owner: 'acme',
          board: null,
          repository: 'api',
        },
        name: 'Shop',
      });
    });

    it('lands on the project that has one of its repositories, which then goes by the team’s name', async () => {
      conns = [own('web')];
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      expect(p).toMatchObject({
        connectionId: 'web',
        alreadyHave: false,
        projectPage: { ownBrain: null, alsoHere: [] },
      });
      const b = await joinBrain(d, ADDRESS, { project: choose(p) });
      expect(b).toMatchObject({
        connectionId: 'web',
        project: 'Shop',
        sharing: { home: 'customer' },
      });
      expect(renamed).toEqual([['web', 'Shop']]);
      expect(savedConnections).toEqual([]);
    });

    it('takes the place of a brain of the person’s own only when they say so, and keeps that one', async () => {
      conns = [own('web')];
      const mine = await ownBrain('web', { projectId: 'p-mine' });
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      expect(p.projectPage?.ownBrain).toEqual({
        id: 'mine',
        name: 'Mine',
        project: 'web',
        shared: false,
      });
      await expect(
        joinBrain(d, ADDRESS, { project: choose(p) }),
      ).rejects.toThrow('You already have a brain for this project');
      expect(live()).toEqual(['Mine']);
      const again = await previewJoin(d, ADDRESS);
      await joinBrain(d, ADDRESS, {
        project: choose(again, { replaces: 'mine' }),
      });
      expect(live()).toEqual(['Shop brain']);
      // Kept under the project's new name, so it can be restored there.
      expect(brains.get('mine')).toMatchObject({
        archived: true,
        project: 'Shop',
      });
      expect(await isBrainFolder(mine)).toBe(true);
      expect((await git.run(mine, ['remote'])).trim()).toBe('');
    });

    it('tells of the person’s own brain also when the two began with the same repository', async () => {
      conns = [own('api')];
      await ownBrain('api');
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      expect(p.projectPage?.ownBrain?.id).toBe('mine');
      const b = await joinBrain(d, ADDRESS, {
        project: choose(p, { replaces: 'mine' }),
      });
      expect(live()).toEqual(['Shop brain']);
      // The brain that is here now is this one: there is nothing to replace.
      const again = await previewJoin(d, ADDRESS);
      expect(again).toMatchObject({ alreadyHave: true });
      expect(again.projectPage).toBeUndefined();
      await expect(
        joinBrain(d, ADDRESS, { project: choose(p, { replaces: b.id }) }),
      ).rejects.toThrow('You already have a brain for this project');
      expect(live()).toEqual(['Shop brain']);
    });

    it('puts everything back when the project cannot be renamed', async () => {
      conns = [own('web')];
      await ownBrain('web');
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      d.project!.rename = async () => {
        throw new Error('disk full');
      };
      await expect(
        joinBrain(d, ADDRESS, { project: choose(p, { replaces: 'mine' }) }),
      ).rejects.toThrow('disk full');
      expect(live()).toEqual(['Mine']);
      expect(brains.get('mine')?.project).toBe('web');
      expect(await brainFolders()).toEqual([]);
    });

    it('never takes the place of one that is shared with others', async () => {
      conns = [own('web')];
      await ownBrain('web', {
        sharing: {
          home: 'customer',
          remoteUrl: 'https://github.com/acme/other-brain.git',
          repositoryId: '',
          homeOrganizationUrl: 'https://github.com/acme',
          homeProject: 'other-brain',
          joinedAt: '2026-11-01T09:00:00.000Z',
          lastPullAt: null,
          lastPushAt: null,
          status: 'ok',
          heldFile: null,
        },
      });
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      expect(p.projectPage?.ownBrain?.shared).toBe(true);
      await expect(
        joinBrain(d, ADDRESS, { project: choose(p, { replaces: 'mine' }) }),
      ).rejects.toThrow(
        'This project already has a brain that is shared with others.',
      );
      expect(live()).toEqual(['Mine']);
      expect(renamed).toEqual([]);
    });

    it.each(['before', 'after'])(
      'leaves the own brain and the name as they were when it fails %s the new one is recorded',
      async (when) => {
        conns = [own('web')];
        await ownBrain('web');
        const d = joinDeps();
        const p = await previewJoin(d, ADDRESS);
        if (when === 'before')
          d.installId = async () => {
            throw new Error('no install id');
          };
        else
          vi.spyOn(brains, 'join').mockRejectedValueOnce(
            new Error('disk full'),
          );
        await expect(
          joinBrain(d, ADDRESS, { project: choose(p, { replaces: 'mine' }) }),
        ).rejects.toThrow(when === 'before' ? 'no install id' : 'disk full');
        expect(live()).toEqual(['Mine']);
        expect(brains.get('mine')?.project).toBe('web');
        expect(conns[0].project).toBe('web');
        expect(await brainFolders()).toEqual([]);
      },
    );

    it('asks which of two own projects to join it on, and leaves the other', async () => {
      conns = [own('web'), own('api')];
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      expect(p.projectPage?.connection).toMatchObject({
        state: 'several',
        connections: [{ id: 'web' }, { id: 'api' }],
      });
      const chosen = await previewJoin(d, ADDRESS, {
        connectionId: 'web',
        joinKey: p.joinKey,
      });
      expect(chosen).toMatchObject({
        connectionId: 'web',
        projectPage: {
          connection: { state: 'there', connectionId: 'web' },
          alsoHere: ['api'],
        },
      });
      await joinBrain(d, ADDRESS, {
        project: choose(chosen, { connectionId: 'web' }),
      });
      expect(conns.map((c) => c.project)).toEqual(['Shop', 'api']);
    });

    it('keeps the project’s own name when another project of that owner has the team’s', async () => {
      conns = [own('web'), own('other', { project: 'shop' })];
      const d = joinDeps();
      const p = await previewJoin(d, ADDRESS);
      const b = await joinBrain(d, ADDRESS, { project: choose(p) });
      expect(b.project).toBe('web');
      expect(renamed).toEqual([]);
    });

    it('names a new project as the page does', async () => {
      const d = joinDeps();
      d.project!.connection.githubFetch = async (url) =>
        new Response(
          JSON.stringify(
            String(url).endsWith('/user')
              ? { login: 'ann' }
              : [{ login: 'acme' }],
          ),
        );
      const p = await previewJoin(d, ADDRESS);
      await joinBrain(d, ADDRESS, {
        project: choose(p, { signInForTracker: { pat: PAT } }),
      });
      expect(savedConnections.map((c) => c.project)).toEqual(['Shop']);
    });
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
      .spyOn(brains, 'join')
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
    vi.spyOn(brains, 'join').mockRejectedValueOnce(new Error('disk full'));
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

describe('a brain of a GitHub project', () => {
  const ADDRESS = 'https://github.com/acme/webshop-brain.git';
  const LINK = repoJoinLink(ADDRESS);
  type GithubConn = ReturnType<JoinDeps['connections']['list']>[number];

  const conn = (over: {
    id?: string;
    owner?: string;
    project?: string;
    board?: number | null;
  }): GithubConn => {
    const { id = 'g1', owner = 'acme', project = 'Roadmap', board = 3 } = over;
    return {
      id,
      organizationUrl: `https://github.com/${owner}`,
      project,
      user: 'ann',
      provider: 'github',
      github: {
        owner,
        ownerKind: 'organization',
        board:
          board === null
            ? null
            : {
                number: board,
                id: `b${board}`,
                title: project,
                statusFieldId: null,
                iterationFieldId: null,
              },
      },
    };
  };
  const originOf = (over: Partial<Origin> = {}): Origin => ({
    format: 1,
    organizationUrl: 'https://github.com/Acme',
    project: 'Roadmap',
    name: 'Webshop brain',
    keeper: { installId: 'install-1', name: 'Dries' },
    sharedAt: '2026-11-13T10:00:00.000Z',
    board: 3,
    ...over,
  });
  /** Puts `origin` in the brain on the server. */
  async function serve(origin: Origin) {
    const keeper = path.join(root, 'keeper');
    await writeOrigin(keeper, origin);
    await git.run(keeper, ['commit', '-qam', 'origin']);
    await git.run(keeper, ['push', '-q', 'origin', 'HEAD:main']);
  }

  /** Every git call to the server: the token it carried ('' for git as it is on the machine) and where it may go. */
  let asked: { command: string; token: string; scope: string }[];
  let commands: string[];
  beforeEach(() => {
    asked = [];
    commands = [];
  });

  /** Git whose GitHub is the local server, open only to `opens` ('' is the machine's own sign-in). */
  function githubGit(...opens: string[]): GitClient {
    const g = new GitClient();
    const run = g.run.bind(g);
    vi.spyOn(g, 'run').mockImplementation(async (cwd, args, opts) => {
      commands.push(args.join(' '));
      if (!args.includes(ADDRESS)) return run(cwd, args, opts);
      const value = (prefix: string) =>
        Object.entries(opts?.env ?? {}).find(([k]) =>
          k.startsWith(prefix),
        )?.[1];
      const header = value('GIT_CONFIG_VALUE_')?.split('Basic ')[1] ?? '';
      const token = Buffer.from(header, 'base64')
        .toString()
        .replace('x-access-token:', '');
      asked.push({
        command: args[0],
        token,
        scope: value('GIT_CONFIG_KEY_') ?? '',
      });
      if (!opens.includes(token))
        throw new GitError(args, 'remote: Repository not found.', 128);
      return run(
        cwd,
        args.map((a) => (a === ADDRESS ? server : a)),
        opts,
      );
    });
    return g;
  }
  const on = (
    connections: GithubConn[],
    g: GitClient,
    over: Partial<JoinDeps> = {},
  ): JoinDeps =>
    deps({
      git: g,
      ado: undefined,
      connections: {
        list: () => connections,
        token: async (id) => `token-${id}`,
      },
      ...over,
    });
  /** The machine's GitHub CLI, signed in as `cli` with `gh-token`. */
  const gh: JoinDeps['signIn'] = {
    gh: { accounts: async () => ['cli'], token: async () => 'gh-token' },
    tokens: {
      get: async () => null,
      set: async () => undefined,
      delete: async () => undefined,
    },
  };
  const localBrain = (over: { connectionId: string; project: string }) =>
    brains.add(
      BrainSchema.parse({
        id: 'mine',
        name: 'Mine',
        path: path.join(root, 'mine'),
        createdAt: '2026-11-01T09:00:00.000Z',
        ...over,
      }),
    );

  describe('found by a teammate', () => {
    /** A GitHub with these repos: `origin` a text for origin.json, null for no such file, an error for no access. */
    const githubProject = (
      repos: {
        name: string;
        topics?: string[];
        origin: string | null | Error;
      }[],
      read: string[] = [],
    ): JoinDeps['githubProject'] => {
      const client = {
        rest: async (_method: string, at: string) => {
          const name = at.split('/')[3];
          read.push(name);
          const origin = repos.find((r) => r.name === name)?.origin;
          if (origin instanceof Error) throw origin;
          if (!origin) throw new TrackerError('not-found', 'Not Found', 404);
          return { content: Buffer.from(origin).toString('base64') };
        },
        restAll: async () =>
          repos.map((r) => ({
            name: r.name,
            clone_url: `https://github.com/acme/${r.name}.git`,
            topics: r.topics ?? ['shellie-brain'],
          })),
      } as unknown as ReturnType<
        NonNullable<JoinDeps['githubProject']>
      >['client'];
      return () => ({
        client,
        scope: { owner: 'acme', ownerKind: 'organization' },
      });
    };
    const find = (
      github: JoinDeps['githubProject'],
      c: GithubConn = conn({}),
    ) =>
      discoverCustomerBrains(on([c], git, { githubProject: github }), c.id, {
        cache: new Map(),
      });
    const text = (over: Partial<Origin> = {}) => JSON.stringify(originOf(over));

    it('gives the name and the join link of its address', async () => {
      expect(
        await find(githubProject([{ name: 'webshop-brain', origin: text() }])),
      ).toEqual([{ repositoryId: '', name: 'Webshop brain', joinLink: LINK }]);
    });

    it('puts the project’s own brain before one that may be, and leaves out another project’s', async () => {
      const found = await find(
        githubProject([
          {
            name: 'maybe',
            origin: text({ name: 'Maybe', project: 'Old', board: undefined }),
          },
          { name: 'other', origin: text({ name: 'Other', board: 4 }) },
          {
            name: 'azure',
            origin: text({ name: 'Azure', organizationUrl: CUSTOMER }),
          },
          { name: 'same', origin: text({ name: 'Same', project: 'Old' }) },
        ]),
      );
      expect(found.map((b) => b.name)).toEqual(['Same', 'Maybe']);
    });

    it('finds one whose board an older Shellie left out of origin.json', async () => {
      const found = await find(
        githubProject([
          { name: 'webshop-brain', origin: text({ board: undefined }) },
        ]),
      );
      expect(found.map((b) => b.name)).toEqual(['Webshop brain']);
    });

    it('opens only repos with the topic, and one in trouble hides no other', async () => {
      const read: string[] = [];
      const found = await find(
        githubProject(
          [
            { name: 'app', topics: ['web'], origin: text({ name: 'App' }) },
            { name: 'shut', origin: new TrackerError('http', 'No', 403) },
            { name: 'broken', origin: '{not json' },
            { name: 'empty', origin: null },
            { name: 'webshop-brain', origin: text() },
          ],
          read,
        ),
      );
      expect(found.map((b) => b.name)).toEqual(['Webshop brain']);
      expect(read.sort()).toEqual(['broken', 'empty', 'shut', 'webshop-brain']);
    });

    it.each([
      [new TrackerRateLimited('The request limit is reached.', 403), 2],
      [new TrackerError('unreachable', 'Could not reach GitHub.'), 2],
      [new TrackerError('http', 'GitHub answered 502.', 502), 2],
      [new TrackerError('http', 'Forbidden', 403), 1],
      [null, 1],
      ['{not json', 1],
    ])(
      'looks again only after a passing failure: %s',
      async (origin, looks) => {
        const read: string[] = [];
        const d = on([conn({})], git, {
          githubProject: githubProject(
            [
              { name: 'shut', origin },
              { name: 'webshop-brain', origin: text() },
            ],
            read,
          ),
        });
        const cache: DiscoverCache = new Map();
        for (let i = 0; i < 2; i++)
          expect(
            (await discoverCustomerBrains(d, 'g1', { cache })).map(
              (b) => b.name,
            ),
          ).toEqual(['Webshop brain']);
        expect(read.filter((n) => n === 'shut')).toHaveLength(looks);
      },
    );

    describe('for a project made from a repository', () => {
      const kwito = {
        ...conn({ project: 'kwito', board: null }),
        github: {
          owner: 'acme',
          ownerKind: 'organization' as const,
          board: null,
          repository: 'kwito',
        },
      };
      /** An older brain, whose folder has these pages. */
      const older = (
        pages: Record<string, string | Error>,
        origin: Partial<Origin> = { board: undefined, project: 'acme' },
      ) => {
        const client = {
          rest: async (_method: string, at: string) => {
            if (at.endsWith('/git/trees/HEAD:wiki'))
              return {
                truncated: false,
                tree: Object.keys(pages).map((p) => ({
                  path: p.replace('wiki/', ''),
                  type: 'blob',
                })),
              };
            const file = decodeURIComponent(at.split('/contents/')[1]);
            const found =
              file === 'brain/origin.json' ? text(origin) : pages[file];
            if (found instanceof Error) throw found;
            if (!found) throw new TrackerError('not-found', 'Not Found', 404);
            return { content: Buffer.from(found).toString('base64') };
          },
          restAll: async () => [
            {
              name: 'b',
              clone_url: 'https://github.com/acme/b.git',
              topics: ['shellie-brain'],
            },
          ],
        } as unknown as ReturnType<
          NonNullable<JoinDeps['githubProject']>
        >['client'];
        return () => ({
          client,
          scope: { owner: 'acme', ownerKind: 'organization' as const },
        });
      };
      const page = (address: string, role = 'work') =>
        `---\ntitle: k\nsummary: s\ntype: shellieRepository\naddress: ${address}\nrole: ${role}\ndefaultBranch: main\nneeds: []\nsources: []\n---\n\nB\n`;
      const PAGE = 'wiki/shellie-repo-acme-kwito.md';

      it('offers an older brain only when it has a page for that repository', async () => {
        expect(
          await find(
            older({ [PAGE]: page('git@github.com:acme/kwito.git') }),
            kwito,
          ),
        ).toHaveLength(1);
        expect(await find(older({}), kwito)).toEqual([]);
        expect(
          await find(
            older({ [PAGE]: page('https://github.com/acme/other') }),
            kwito,
          ),
        ).toEqual([]);
      });

      it('offers the brain of a project that began with another repository and works on this one', async () => {
        const origin = { board: undefined, project: 'Shop', repository: 'api' };
        const api = page('https://github.com/acme/api');
        const with_ = (role: string) => ({
          'wiki/shellie-repo-acme-api.md': api,
          [PAGE]: page('https://github.com/acme/kwito', role),
        });
        expect(await find(older(with_('work'), origin), kwito)).toHaveLength(1);
        // One that only looks it up is another project.
        expect(await find(older(with_('reference'), origin), kwito)).toEqual(
          [],
        );
      });

      it('offers it for any repository the project here works on', async () => {
        const github = older(
          { 'wiki/shellie-repo-acme-api.md': page('github.com:acme/api') },
          { board: undefined, project: 'Shop', repository: 'api' },
        );
        const ask = (repositoriesOf?: JoinDeps['repositoriesOf']) =>
          discoverCustomerBrains(
            on([kwito], git, { githubProject: github, repositoriesOf }),
            kwito.id,
            { cache: new Map() },
          );
        expect(await ask()).toEqual([]);
        expect(
          await ask(async () => [
            'github.com/acme/kwito',
            'github.com/acme/api',
          ]),
        ).toHaveLength(1);
      });

      it('offers none whose page cannot be read', async () => {
        const shut = new TrackerError('http', 'No', 403);
        expect(await find(older({ [PAGE]: shut }), kwito)).toEqual([]);
      });
    });

    describe('with two projects of one owner', () => {
      const p1 = conn({});
      const p2 = conn({ id: 'g2', project: 'Backlog', board: null });
      const names = async (d: JoinDeps, id: string, cache: DiscoverCache) =>
        (await discoverCustomerBrains(d, id, { cache })).map((b) => b.name);
      const shared = (connectionId: string, remoteUrl: string) =>
        brains.add(
          BrainSchema.parse({
            id: 'mine',
            name: 'Mine',
            path: path.join(root, 'mine'),
            createdAt: '2026-11-01T09:00:00.000Z',
            connectionId,
            project: 'Roadmap',
            sharing: {
              home: 'customer',
              remoteUrl,
              repositoryId: '',
              homeOrganizationUrl: 'https://github.com/acme',
              homeProject: 'webshop-brain',
              joinedAt: '2026-11-01T09:00:00.000Z',
              lastPullAt: null,
              lastPushAt: null,
              status: 'ok',
              heldFile: null,
            },
          }),
        );

      it('offers a brain only for the project it is of', async () => {
        const connections = [p2];
        const d = on(connections, git, {
          githubProject: githubProject([
            { name: 'webshop-brain', origin: text() },
          ]),
        });
        const cache: DiscoverCache = new Map();
        expect(await names(d, 'g2', cache)).toEqual(['Webshop brain']);
        // Its own project is connected later: what was found is not offered for the other any more.
        connections.push(p1);
        expect(await names(d, 'g2', cache)).toEqual([]);
        expect(await names(d, 'g1', cache)).toEqual(['Webshop brain']);
      });

      it.each([ADDRESS, 'git@github.com:Acme/Webshop-Brain'])(
        'drops a brain that is here by now, without a new look: %s',
        async (address) => {
          const read: string[] = [];
          const d = on([conn({ project: 'Other', board: null }), p2], git, {
            githubProject: githubProject(
              [
                { name: 'webshop-brain', origin: text() },
                { name: 'second', origin: text({ name: 'Second' }) },
              ],
              read,
            ),
          });
          const cache: DiscoverCache = new Map();
          expect(await names(d, 'g2', cache)).toEqual([
            'Webshop brain',
            'Second',
          ]);
          await shared('g1', address);
          expect(await names(d, 'g2', cache)).toEqual(['Second']);
          expect(read).toHaveLength(2);
          await brains.patch('mine', { archived: true });
          expect(await names(d, 'g2', cache)).toEqual([
            'Webshop brain',
            'Second',
          ]);
        },
      );
    });

    it('looks again when none was found some minutes ago, once for all who ask', async () => {
      const repos: { name: string; origin: string }[] = [];
      let looks = 0;
      const project = githubProject(repos)!;
      let at = Date.parse('2026-11-13T10:00:00.000Z');
      const d = on([conn({})], git, {
        now: () => new Date(at),
        githubProject: (id) => {
          looks++;
          return project(id);
        },
      });
      const cache: DiscoverCache = new Map();
      const ask = () => discoverCustomerBrains(d, 'g1', { cache });
      expect(await ask()).toEqual([]);
      repos.push({ name: 'webshop-brain', origin: text() });
      at += 60_000;
      expect(await ask()).toEqual([]);
      expect(looks).toBe(1);
      at += 5 * 60_000;
      const [a, b] = await Promise.all([ask(), ask()]);
      expect(a.map((x) => x.name)).toEqual(['Webshop brain']);
      expect(b).toEqual(a);
      expect(looks).toBe(2);
      // What was found is kept.
      at += 60 * 60_000;
      await ask();
      expect(looks).toBe(2);
    });

    it('does not look again for a project with a brain, which is offered none', async () => {
      let looks = 0;
      let at = Date.parse('2026-11-13T10:00:00.000Z');
      const project = githubProject([])!;
      const d = on([conn({})], git, {
        now: () => new Date(at),
        githubProject: (id) => {
          looks++;
          return project(id);
        },
      });
      const cache: DiscoverCache = new Map();
      await discoverCustomerBrains(d, 'g1', { cache });
      await localBrain({ connectionId: 'g1', project: 'Roadmap' });
      at += 60 * 60_000;
      await discoverCustomerBrains(d, 'g1', { cache });
      expect(looks).toBe(1);
    });

    it('finds none where GitHub cannot be asked', async () => {
      expect(await find(undefined)).toEqual([]);
    });
  });

  it("is joined with the project's own sign-in, and lives with the project", async () => {
    await serve(originOf());
    const d = on([conn({})], githubGit('token-g1', ''));
    expect(await previewJoin(d, LINK)).toMatchObject({
      name: 'Webshop brain',
      connectionId: 'g1',
      needsToken: false,
      alreadyHave: false,
    });
    const b = await joinBrain(d, LINK);
    expect(b).toMatchObject({
      connectionId: 'g1',
      project: 'Roadmap',
      sharing: {
        home: 'customer',
        remoteUrl: ADDRESS,
        repositoryId: '',
        homeOrganizationUrl: 'https://github.com/acme',
        homeProject: 'webshop-brain',
      },
    });
    expect(b.sharing).not.toHaveProperty('signIn');
    // The token went with every call, for that owner on GitHub alone, and on no command line.
    expect(asked.length).toBeGreaterThan(0);
    for (const a of asked)
      expect(a).toMatchObject({
        token: 'token-g1',
        scope: 'http.https://github.com/acme/.extraHeader',
      });
    expect(commands.join('\n')).not.toContain('token-g1');
  });

  it('is recorded under the name the board has now, and not joined twice', async () => {
    await serve(originOf({ project: 'Old name' }));
    const d = on([conn({ project: 'Roadmap' })], githubGit('token-g1'));
    expect((await joinBrain(d, LINK)).project).toBe('Roadmap');
    expect((await previewJoin(d, LINK)).alreadyHave).toBe(true);
    await expect(joinBrain(d, LINK)).rejects.toThrow(
      'You already have a brain for this project',
    );
    expect(brains.list()).toHaveLength(1);
  });

  it('is refused when the project has a brain from before its board was renamed', async () => {
    await serve(originOf());
    await localBrain({ connectionId: 'g1', project: 'Old name' });
    const d = on([conn({})], githubGit('token-g1'));
    expect((await previewJoin(d, LINK)).alreadyHave).toBe(true);
    await expect(joinBrain(d, LINK)).rejects.toThrow(
      'You already have a brain for this project',
    );
  });

  it('is joined on the only project that may be it, and on none of several', async () => {
    await serve(originOf({ project: 'Old name', board: undefined }));
    const g = githubGit('token-g1', 'token-g2');
    expect((await previewJoin(on([conn({})], g), LINK)).connectionId).toBe(
      'g1',
    );
    const two = on([conn({}), conn({ id: 'g2', board: 5 })], g);
    expect((await previewJoin(two, LINK)).connectionId).toBeNull();
    await expect(joinBrain(two, LINK)).rejects.toThrow(
      'Add the Old name project in Shellie first',
    );
  });

  it("is opened as before when the project's sign-in cannot", async () => {
    await serve(originOf());
    const d = on([conn({})], githubGit('gh-token'), { signIn: gh });
    const b = await joinBrain(d, LINK);
    expect(asked.slice(0, 3).map((a) => a.token)).toEqual([
      'token-g1',
      '',
      'gh-token',
    ]);
    expect(b).toMatchObject({
      connectionId: 'g1',
      sharing: { home: 'repo', signIn: { kind: 'gh', user: 'cli' } },
    });
  });

  it("is opened as before when the project's token cannot be read", async () => {
    await serve(originOf());
    const d = on([conn({})], githubGit(''));
    d.connections.token = async () => {
      throw new Error('cannot decrypt');
    };
    expect((await joinBrain(d, LINK)).sharing?.home).toBe('repo');
  });

  it('never gives the token of another owner’s project', async () => {
    await serve(originOf());
    const d = on([conn({ id: 'x1', owner: 'other' })], githubGit(''));
    await previewJoin(d, LINK);
    expect(new Set(asked.map((a) => a.token))).toEqual(new Set(['']));
  });

  it('takes a typed token alone', async () => {
    await serve(originOf());
    const d = on([conn({})], githubGit('token-g1', 'typed'), { signIn: gh });
    const b = await joinBrain(d, LINK, { pat: 'typed' });
    expect(new Set(asked.map((a) => a.token))).toEqual(new Set(['typed']));
    expect(b.sharing).toMatchObject({
      home: 'repo',
      signIn: { kind: 'token' },
    });
  });

  it("keeps a repo home for an Azure DevOps project's brain, signed in as before", async () => {
    // origin.json as the keeper of the Azure DevOps project wrote it.
    const azure: GithubConn = {
      id: 'c1',
      organizationUrl: CUSTOMER,
      project: 'Webshop',
      user: 'Ann',
    };
    const d = on([conn({}), azure], githubGit('token-g1', 'gh-token'), {
      signIn: gh,
    });
    expect(await joinBrain(d, LINK)).toMatchObject({
      connectionId: 'c1',
      project: 'Webshop',
      sharing: { home: 'repo', signIn: { kind: 'gh', user: 'cli' } },
    });
  });

  it('with two projects of the owner, lives with its project only when that one’s sign-in opens it', async () => {
    await serve(originOf());
    const both = [conn({ id: 'g5', board: 5 }), conn({})];
    const theirs = on(both, githubGit('token-g5', 'gh-token'), { signIn: gh });
    const b = await joinBrain(theirs, LINK);
    expect(b).toMatchObject({
      connectionId: 'g1',
      sharing: { home: 'repo', signIn: { kind: 'gh', user: 'cli' } },
    });
    await brains.remove(b.id);
    const each = on(both, githubGit('token-g5', 'token-g1'));
    expect(await joinBrain(each, LINK)).toMatchObject({
      connectionId: 'g1',
      sharing: { home: 'customer' },
    });
    await brains.remove(brains.list()[0].id);
    // Nothing that would keep it in sync opens it: the preview asks for a token already.
    const none = on(both, githubGit('token-g5'), { signIn: gh });
    expect((await previewJoin(none, LINK)).needsToken).toBe(true);
    await expect(joinBrain(none, LINK)).rejects.toThrow(
      'Enter a personal access token',
    );
    expect(brains.list()).toEqual([]);
  });

  describe("when the project's account may only read the repo", () => {
    /** Git open to all of these, that lets only `writers` push; GitHub says so of the project's account. */
    const readers = (writers: string[], push: () => unknown = () => false) => {
      const g = githubGit('token-g1', '', 'gh-token');
      const run = g.run.bind(g);
      g.run = async (cwd, args, opts) => {
        const out = await run(cwd, args, opts);
        if (args[0] === 'push' && args.includes(ADDRESS)) {
          if (!writers.includes(asked.at(-1)!.token))
            throw new GitError(
              args,
              'The requested URL returned error: 403',
              128,
            );
        }
        return out;
      };
      return on([conn({})], g, {
        signIn: gh,
        githubProject: () => ({
          client: {
            rest: async () => ({ permissions: { push: push() } }),
          } as unknown as ReturnType<
            NonNullable<JoinDeps['githubProject']>
          >['client'],
          scope: { owner: 'acme', ownerKind: 'organization' },
        }),
      });
    };
    beforeEach(() => serve(originOf()));

    it('joins with an account of the machine that may write', async () => {
      const d = readers(['gh-token']);
      expect((await previewJoin(d, LINK)).needsToken).toBe(false);
      expect((await joinBrain(d, LINK)).sharing).toMatchObject({
        home: 'repo',
        signIn: { kind: 'gh', user: 'cli' },
      });
    });

    it('says so when none may write, and joins nothing', async () => {
      const d = readers([]);
      expect(await previewJoin(d, LINK)).toMatchObject({
        needsToken: true,
        github: {
          repo: 'acme/webshop-brain',
          user: 'ann',
          problem: { kind: 'readOnly' },
        },
      });
      await expect(joinBrain(d, LINK)).rejects.toThrow(
        'Your GitHub account can read acme/webshop-brain but not add to it.',
      );
      expect(brains.list()).toEqual([]);
      expect(await brainFolders()).toEqual([]);
    });

    it.each([
      ['nobody is signed in through Shellie', null, true],
      ['someone is, whom GitHub refuses', 'bert', undefined],
    ])("offers Shellie's own sign-in when %s", async (_, user, canSignIn) => {
      const github = {
        store: {
          user: () => user,
          token: async () => (user ? 'shellie-token' : null),
          clear: async () => undefined,
        },
        api: { diagnose: async () => ({ kind: 'noAccess' }) },
      } as unknown as NonNullable<JoinDeps['github']>;
      const p = await previewJoin({ ...readers([]), github }, LINK);
      expect(p.github).toEqual({
        repo: 'acme/webshop-brain',
        user: 'ann',
        problem: { kind: 'readOnly' },
        ...(canSignIn && { canSignIn }),
      });
    });

    it('lives with the project when it may write, or GitHub could not say', async () => {
      const writes = readers([], () => true);
      expect((await joinBrain(writes, LINK)).sharing?.home).toBe('customer');
      await brains.remove(brains.list()[0].id);
      const unsaid = readers([], () => {
        throw new TrackerError('unreachable', 'Could not reach GitHub.');
      });
      expect((await joinBrain(unsaid, LINK)).sharing?.home).toBe('customer');
    });
  });

  it("syncs as the machine's git when that opened it, never with the project's refused token", async () => {
    await serve(originOf());
    const connections = [conn({})];
    const d = on(connections, githubGit(''), { signIn: gh });
    const b = await joinBrain(d, LINK);
    expect(b.sharing).toMatchObject({ home: 'repo', signIn: null });
    // As main.ts signs git in: the brain's own way first, else a connection's token.
    const connectionAuth = createGitAuth({
      connections: () => connections,
      token: d.connections.token,
      connectionIdFor: (cwd) => connectionIdForBrain(brains.list(), cwd),
    });
    const brainAuth = createBrainGitAuth(
      gh,
      () => brains.list(),
      connectionAuth,
    );
    const auth = (cwd: string) =>
      brainAuth({ cwd, remote: 'origin', url: ADDRESS });
    expect(await auth(b.path)).toEqual({ env: {}, connectionId: null });
    // A record from before says nothing of how it was opened: it signs in as it always did.
    const { signIn: _, ...before } = b.sharing!;
    await brains.patch(b.id, { sharing: before });
    expect((await auth(b.path)).connectionId).toBe('g1');
  });

  it('says there is a brain already before it looks for a sign-in for this one', async () => {
    await serve(originOf());
    await localBrain({ connectionId: 'g1', project: 'Roadmap' });
    const both = [conn({ id: 'g5', board: 5 }), conn({})];
    const d = on(both, githubGit('token-g5', 'token-g1'));
    await expect(joinBrain(d, LINK)).rejects.toThrow(
      'You already have a brain for this project',
    );
    expect(asked.filter((a) => a.token !== 'token-g5')).toEqual([]);
  });
});
