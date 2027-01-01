import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema, type BrainJob } from '../../../shared/brain';
import { GitClient, GitError } from '../../services/GitClient';
import {
  connectionIdForBrain,
  createGitAuth,
  type GitAuth,
  type GitAuthEnv,
} from '../../services/gitAuth';
import { CannotCreateRepo } from '../../trackers/github/brainRepo';
import {
  BRAIN_HOME_CONNECTION_ID,
  repoJoinLink,
} from '../../../shared/brainShare';
import { BrainStore } from '../BrainStore';
import { commitJobOutput } from '../jobOutput';
import { scaffoldBrain } from '../scaffold';
import { readState, writeState } from '../state';
import { BrainSync, PRE_SHARE_REF, type SyncRunner } from './BrainSync';
import { readMembers, readOrigin, readShared, upsertMember } from './files';
import { writeConfluenceFile } from './confluenceFile';
import { createBrainGitAuth } from './repoSignIn';
import {
  AZURE_MESSAGE,
  LEAVE_MESSAGE,
  OUTSIDE_EDIT_MESSAGE,
} from '../brainCommits';
import {
  leaveBrain,
  pushPercent,
  shareBrain,
  stopSharing,
  type ShareDeps,
} from './share';
import { noTidying } from '../../test-helpers/noTidying';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
const NOW = new Date('2026-11-13T10:00:00.000Z');
const INSTALL = 'install-1';

let root: string;
let server: string;
let dir: string;
let brains: BrainStore;
let enqueued: [string, string, unknown?][];
let made: { org: string; token: string; project: string; name: string }[];
let remoteUrl: string;

const write = async (rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), text);
};
const commit = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
const onServer = (args: string[]) =>
  git.run(root, ['--git-dir', server, ...args]);
const exists = (rel: string) =>
  fs.access(path.join(dir, rel)).then(
    () => true,
    () => false,
  );

function deps(over: Partial<ShareDeps> = {}): ShareDeps {
  const jobs: BrainJob[] = [];
  return {
    brains,
    git,
    home: {
      get: () => ({
        organizationUrl: 'https://dev.azure.com/company',
        project: 'Brains',
        user: 'Dries at home',
      }),
      token: async () => 'home-token',
    },
    connections: {
      get: () => ({
        organizationUrl: 'https://dev.azure.com/customer',
        user: 'Dries',
      }),
      token: async () => 'customer-token',
    },
    runner: {
      enqueue: (id, kind, _source, opts) => {
        enqueued.push(opts ? [id, kind, opts] : [id, kind]);
        const job = { id: 'j1', brainId: id, kind, status: 'queued' };
        jobs.push(job as BrainJob);
        return job as BrainJob;
      },
      jobs: () => jobs,
      running: () => false,
      markByHand: (_id, jobId) => {
        const j = jobs.find((x) => x.id === jobId);
        if (j) j.byHand = true;
        return !!j;
      },
    },
    installId: async () => INSTALL,
    ado: (org, token) => ({
      createRepository: async (project, name) => {
        made.push({ org, token: await token(), project, name });
        return { id: 'repo-1', remoteUrl };
      },
    }),
    now: () => NOW,
    ...over,
  };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-share-'));
  server = path.join(root, 'server.git');
  remoteUrl = server;
  dir = path.join(root, 'brain');
  await git.run(root, ['init', '-q', '--bare', '-b', 'main', server]);
  await noTidying(server);
  await scaffoldBrain(git, dir, 'Acme');
  await write('wiki/x.md', '# X\n\nA page.\n');
  await commit('Brain: capture sources/a.md');
  brains = new BrainStore(path.join(root, 'brains.json'));
  await brains.load();
  await brains.add(
    BrainSchema.parse({
      id: 'a',
      name: 'Acme',
      connectionId: 'c',
      project: 'Webshop',
      path: dir,
      createdAt: '2026-11-01T09:00:00.000Z',
      templatesVersion: 7,
      lastRefreshAt: '2026-11-12T09:00:00.000Z',
      lastDigestAt: '2026-11-10T09:00:00.000Z',
    }),
  );
  enqueued = [];
  made = [];
});

afterEach(async () => {
  await fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
});

describe('shareBrain', () => {
  it('pushes one fresh commit of the tree and the share files, without a source removed earlier', async () => {
    await write('sources/old.md', 'an old source, removed later\n');
    await commit('Brain: add source old.md');
    const oldBlob = (
      await git.run(dir, ['hash-object', 'sources/old.md'])
    ).trim();
    await git.run(dir, ['rm', '-q', 'sources/old.md']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: remove source old.md']);
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    const before = await head();

    const steps: string[] = [];
    const percents: number[] = [];
    const r = await shareBrain(
      deps({
        progress: (id, step, percent) => {
          steps.push(`${id} ${step}`);
          if (percent !== undefined) percents.push(percent);
        },
      }),
      { brainId: 'a', home: 'company', repoName: 'Acme brain' },
    );

    // Each step is named once, in order (an upload's percentages repeat the last).
    expect([...new Set(steps)]).toEqual([
      'a checking',
      'a creating',
      'a uploading',
    ]);
    // Git's own progress, read while the push runs: it only ever goes up, and ends at 100.
    expect(percents.at(-1)).toBe(100);
    expect(percents).toEqual([...percents].sort((x, y) => x - y));
    expect(r).toEqual({
      status: 'shared',
      joinLink:
        'shellie://join?org=https%3A%2F%2Fdev.azure.com%2Fcompany&project=Brains&repo=repo-1',
    });
    expect((await onServer(['rev-list', '--count', 'main'])).trim()).toBe('1');
    expect((await onServer(['log', '-1', '--format=%s', 'main'])).trim()).toBe(
      'Brain: shared',
    );
    const files = (
      await onServer(['ls-tree', '-r', '--name-only', 'main'])
    ).split('\n');
    expect(files).toEqual(
      expect.arrayContaining([
        'wiki/x.md',
        'SCHEMA.md',
        'brain/origin.json',
        'brain/members.json',
        'brain/shared.json',
        'brain/state.json',
      ]),
    );
    expect(files).not.toContain('sources/old.md');
    await expect(onServer(['cat-file', '-e', oldBlob])).rejects.toThrow();
    // The local brain is on that commit; its old history stays in a local ref.
    expect(await head()).toBe((await onServer(['rev-parse', 'main'])).trim());
    expect((await git.run(dir, ['rev-parse', PRE_SHARE_REF])).trim()).toBe(
      before,
    );
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    // The commit carries this machine's identity.
    expect((await git.run(dir, ['log', '-1', '--format=%ae|%an'])).trim()).toBe(
      `${INSTALL}@install.shellie|Dries`,
    );
    expect((await readState(dir)).state?.lastSyncCommit).toBeNull();
    expect(await readOrigin(dir)).toEqual({
      format: 1,
      organizationUrl: 'https://dev.azure.com/customer',
      project: 'Webshop',
      name: 'Acme',
      keeper: { installId: INSTALL, name: 'Dries' },
      sharedAt: NOW.toISOString(),
      // A brain from before ids gets one when it is shared, and keeps it.
      projectId: expect.any(String),
    });
    expect((await readOrigin(dir))?.projectId).toBe(brains.get('a')?.projectId);
    expect((await readMembers(dir))?.members).toEqual([
      { installId: INSTALL, name: 'Dries', joinedAt: NOW.toISOString() },
    ]);
    expect(await readShared(dir)).toMatchObject({
      wiki: null,
      lastRefreshAt: '2026-11-12T09:00:00.000Z',
      lastDigestAt: '2026-11-10T09:00:00.000Z',
      templatesVersion: 7,
    });
    expect(brains.get('a')?.sharing).toEqual({
      home: 'company',
      remoteUrl: server,
      repositoryId: 'repo-1',
      homeOrganizationUrl: 'https://dev.azure.com/company',
      homeProject: 'Brains',
      joinedAt: NOW.toISOString(),
      lastPullAt: null,
      lastPushAt: NOW.toISOString(),
      status: 'ok',
      heldFile: null,
    });
    await expect(
      shareBrain(deps(), { brainId: 'a', home: 'company', repoName: 'x' }),
    ).rejects.toThrow('Already shared');
  });

  it('sends a Confluence choice in its own file, over one left from an earlier share', async () => {
    const space = {
      kind: 'confluence' as const,
      siteUrl: 'https://acme.atlassian.net',
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    };
    await writeConfluenceFile(
      dir,
      { ...space, spaceName: 'Old' },
      new Date('2026-11-01T10:00:00.000Z'),
    );
    await commit('Brain: shared facts');
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    await brains.patch('a', { confluence: space, wiki: null });
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(
      JSON.parse(await onServer(['show', 'main:brain/confluence.json'])),
    ).toEqual({ format: 1, confluence: space, at: NOW.toISOString() });
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it("moves long reads' commits off the old history, so /write update never names an unknown commit", async () => {
    const old = await head();
    await write(
      'brain/reads.json',
      JSON.stringify({
        reads: { 'reads/r.md': { at: 'x', commit: old, pages: {} } },
        extra: 'kept',
      }),
    );
    await write('reads/r.md', 'A read\n');
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: old }));
    await commit('Brain: sync');
    const r = await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(r.status).toBe('shared');
    const onMain = JSON.parse(
      await onServer(['show', 'main:brain/reads.json']),
    ) as { reads: Record<string, { commit: string | null }>; extra: string };
    expect(onMain.reads['reads/r.md'].commit).toBeNull();
    expect(onMain.extra).toBe('kept');
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('creates the repo through the home for the company home and through the connection for the customer', async () => {
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(made).toEqual([
      {
        org: 'https://dev.azure.com/company',
        token: 'home-token',
        project: 'Brains',
        name: 'Acme brain',
      },
    ]);
    await stopSharing(deps(), 'a');
    // A second share goes to a new, empty repo.
    remoteUrl = path.join(root, 'server2.git');
    await git.run(root, ['init', '-q', '--bare', '-b', 'main', remoteUrl]);
    await noTidying(remoteUrl);
    made = [];
    const r = await shareBrain(deps(), {
      brainId: 'a',
      home: 'customer',
      repoName: 'Acme brain',
    });
    expect(made).toEqual([
      {
        org: 'https://dev.azure.com/customer',
        token: 'customer-token',
        project: 'Webshop',
        name: 'Acme brain',
      },
    ]);
    expect(r).toMatchObject({
      joinLink:
        'shellie://join?org=https%3A%2F%2Fdev.azure.com%2Fcustomer&project=Webshop&repo=repo-1',
    });
    expect(brains.get('a')?.sharing).toMatchObject({
      home: 'customer',
      homeOrganizationUrl: 'https://dev.azure.com/customer',
      homeProject: 'Webshop',
    });
  });

  it('refuses to share through a GitHub project when nothing can make its repo, with none made', async () => {
    const github = deps({
      connections: {
        get: () => ({
          organizationUrl: 'https://github.com/acme',
          user: 'Dries',
          provider: 'github',
        }),
        token: async () => 'gh-token',
      },
    });
    await expect(
      shareBrain(github, { brainId: 'a', home: 'customer', repoName: 'x' }),
    ).rejects.toThrow(
      'A GitHub project cannot hold a shared brain. Share it through a repo you made instead.',
    );
    expect(made).toEqual([]);
    expect(enqueued).toEqual([]);
  });

  it('pushes with the sign-in of the home the repo was made in', async () => {
    const seen: (string | null)[] = [];
    const signedIn = new GitClient(undefined, {
      auth: async ({ cwd }) => {
        seen.push(connectionIdForBrain(brains.list(), cwd));
        return { env: {}, connectionId: null };
      },
    });
    await shareBrain(deps({ git: signedIn }), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(seen).toEqual([BRAIN_HOME_CONNECTION_ID]);
    await stopSharing(deps(), 'a');
    remoteUrl = path.join(root, 'server2.git');
    await git.run(root, ['init', '-q', '--bare', '-b', 'main', remoteUrl]);
    await noTidying(remoteUrl);
    seen.length = 0;
    await shareBrain(deps({ git: signedIn }), {
      brainId: 'a',
      home: 'customer',
      repoName: 'Acme brain',
    });
    expect(seen).toEqual(['c']);
  });

  it('runs a sync first when a capture came after the last sync', async () => {
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    const d = deps();
    // Only the sync's own commit since: nothing to sync.
    remoteUrl = path.join(root, 'nowhere.git');
    await expect(
      shareBrain(d, { brainId: 'a', home: 'company', repoName: 'x' }),
    ).rejects.toThrow(/can be deleted/);
    expect(enqueued).toEqual([]);
    await write('wiki/y.md', '# Y\n\nCaptured.\n');
    await commit('Brain: capture sources/b.md');
    expect(
      await shareBrain(d, { brainId: 'a', home: 'company', repoName: 'x' }),
    ).toEqual({ status: 'syncing' });
    expect(enqueued).toEqual([['a', 'sync', { byHand: true }]]);
  });

  it('asked after the sync, a brain that needs another is changed, and nothing is queued', async () => {
    await write('wiki/y.md', '# Y\n\nEdited.\n');
    expect(
      await shareBrain(deps(), {
        brainId: 'a',
        home: 'company',
        repoName: 'x',
        afterSync: true,
      }),
    ).toEqual({ status: 'changed' });
    expect(enqueued).toEqual([]);
    expect(made).toEqual([]);
  });

  it('needs no sync for a scrub after the last sync', async () => {
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    await write('wiki/y.md', '# Y\n\nThe code is REDACTED.\n');
    await commit('Brain: scrub');
    remoteUrl = path.join(root, 'nowhere.git');
    await expect(
      shareBrain(deps(), { brainId: 'a', home: 'company', repoName: 'x' }),
    ).rejects.toThrow(/can be deleted/);
    expect(enqueued).toEqual([]);
  });

  it('needs no sync for an Azure read after the last sync', async () => {
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    await write('sources/azure/prod/overview.md', '# Azure: prod\n');
    await commit(AZURE_MESSAGE);
    remoteUrl = path.join(root, 'nowhere.git');
    await expect(
      shareBrain(deps(), { brainId: 'a', home: 'company', repoName: 'x' }),
    ).rejects.toThrow(/can be deleted/);
    expect(enqueued).toEqual([]);
  });

  it('needs no sync for a record of where a way was seen or used after the last sync', async () => {
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    await write('sources/ways/item-1-aaaaaaaa.json', '{}\n');
    await commit('Brain: ways learned');
    await write('sources/way-uses/item-1-aaaaaaaa.json', '{}\n');
    await commit('Brain: ways used');
    await write('wiki/shellie-service-shop.md', '# shop\n');
    await write('wiki/shellie-system-orders.md', '# orders\n');
    await commit('Brain: Azure read');
    remoteUrl = path.join(root, 'nowhere.git');
    await expect(
      shareBrain(deps(), { brainId: 'a', home: 'company', repoName: 'x' }),
    ).rejects.toThrow(/can be deleted/);
    expect(enqueued).toEqual([]);
  });

  it('runs a sync first when there are captures and never a sync', async () => {
    await writeState(dir, (s) => ({
      ...s,
      captured: {
        'sources/a.md': { at: '2026-11-12T09:00:00.000Z', sessionId: null },
      },
    }));
    await commit('Brain: capture sources/a.md');
    expect(
      await shareBrain(deps(), {
        brainId: 'a',
        home: 'company',
        repoName: 'x',
      }),
    ).toEqual({ status: 'syncing' });
    expect(made).toEqual([]);
  });

  it('scans a file as committed, not as it is on disk', async () => {
    await write('sources/big.md', `${'filler line\n'.repeat(200)}${TOKEN}\n`);
    await commit('Brain: add source big.md');
    await write('sources/big.md', 'cleaned on disk only\n');
    expect(
      await shareBrain(deps(), {
        brainId: 'a',
        home: 'company',
        repoName: 'x',
      }),
    ).toEqual({ status: 'secrets', files: ['sources/big.md'] });
    expect(made).toEqual([]);
  });

  it('checks a commit made while the repo was being created', async () => {
    let added = '';
    const d = deps({
      ado: () => ({
        createRepository: async () => {
          // A source added meanwhile (addSource takes no brain lock).
          await write('sources/late.md', `key ${TOKEN}\n`);
          await commit('Brain: add source late.md');
          added = await head();
          return { id: 'repo-1', remoteUrl };
        },
      }),
    });
    await expect(
      shareBrain(d, { brainId: 'a', home: 'company', repoName: 'Acme brain' }),
    ).rejects.toThrow(/changed while it was being shared.*can be deleted/);
    expect(await head()).toBe(added);
    expect(brains.get('a')?.sharing).toBeNull();
    expect(
      await onServer(['rev-parse', '--verify', '-q', 'main']).catch(
        () => 'none',
      ),
    ).toBe('none');
  });

  it('stops at a possible secret in a wiki page, with no repo made', async () => {
    await write('wiki/key.md', `# Key\n\nThe token is ${TOKEN}\n`);
    await commit('Brain: capture sources/b.md');
    const before = await head();
    const r = await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(r).toEqual({ status: 'secrets', files: ['wiki/key.md'] });
    expect(made).toEqual([]);
    expect(await head()).toBe(before);
    expect(brains.get('a')?.sharing).toBeNull();
  });

  it('runs a sync first when there are outside edits', async () => {
    await write('wiki/x.md', '# X\n\nEdited by hand.\n');
    await commit(OUTSIDE_EDIT_MESSAGE);
    const d = deps();
    const r = await shareBrain(d, {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(r).toEqual({ status: 'syncing' });
    // The person's Share queued it: by hand.
    expect(enqueued).toEqual([['a', 'sync', { byHand: true }]]);
    expect(made).toEqual([]);
    // Asked again while that sync waits: no second one.
    await shareBrain(d, { brainId: 'a', home: 'company', repoName: 'x' });
    expect(enqueued).toHaveLength(1);
  });

  it('leaves the brain local and unchanged when the push fails', async () => {
    remoteUrl = path.join(root, 'nowhere.git');
    const before = await head();
    await expect(
      shareBrain(deps(), {
        brainId: 'a',
        home: 'company',
        repoName: 'Acme brain',
      }),
    ).rejects.toThrow(/can be deleted in Azure DevOps/);
    expect(await head()).toBe(before);
    expect(brains.get('a')?.sharing).toBeNull();
    expect(await git.remotes(dir)).toEqual([]);
    expect(await exists('brain/origin.json')).toBe(false);
    expect(await exists('brain/members.json')).toBe(false);
    expect(await exists('brain/shared.json')).toBe(false);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    await expect(
      git.run(dir, ['rev-parse', '--verify', '-q', PRE_SHARE_REF]),
    ).rejects.toThrow();
    expect((await git.run(dir, ['config', 'user.email'])).trim()).toBe(
      'shellie@localhost',
    );
  });
});

describe('shareBrain to a GitHub project', () => {
  let asked: string[];
  const onGithub = (
    over: Partial<ShareDeps> = {},
    board: number | null = 3,
    create: (name: string) => Promise<{ name: string; remoteUrl: string }> = (
      name,
    ) => Promise.resolve({ name, remoteUrl }),
  ) =>
    deps({
      connections: {
        get: () => ({
          organizationUrl: 'https://github.com/acme',
          user: 'Dries',
          provider: 'github',
        }),
        token: async () => 'gh-token',
      },
      github: (connectionId) => ({
        board,
        create: (name) => {
          asked.push(`${connectionId} ${name}`);
          return create(name);
        },
      }),
      ...over,
    });
  const share = (d: ShareDeps, repoName = 'Acme brain') =>
    shareBrain(d, { brainId: 'a', home: 'customer', repoName });
  /** Everything a share that did not happen must leave as it was. */
  const untouched = async (before: string) => {
    expect(await head()).toBe(before);
    expect(brains.get('a')?.sharing).toBeNull();
    expect(await git.remotes(dir)).toEqual([]);
    expect(await exists('brain/origin.json')).toBe(false);
    expect(await exists('brain/members.json')).toBe(false);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
  };

  beforeEach(() => {
    asked = [];
  });
  /** Takes the local server as a repo of the person's own. */
  const localRepo = (url: string) => ({
    remoteUrl: url,
    host: 'github.com',
    owner: 'acme',
    name: 'brain',
  });

  it('makes the repo, records the project as its home, and gives a link with the address', async () => {
    const r = await share(onGithub());

    expect(asked).toEqual(['c Acme-brain']);
    expect(made).toEqual([]);
    expect(r).toEqual({
      status: 'shared',
      joinLink: repoJoinLink(remoteUrl),
    });
    expect(brains.get('a')?.sharing).toEqual({
      home: 'customer',
      remoteUrl,
      repositoryId: '',
      homeOrganizationUrl: 'https://github.com/acme',
      homeProject: 'Acme-brain',
      joinedAt: NOW.toISOString(),
      lastPullAt: null,
      lastPushAt: NOW.toISOString(),
      status: 'ok',
      heldFile: null,
    });
    expect((await onServer(['rev-list', '--count', 'main'])).trim()).toBe('1');
    expect(
      JSON.parse(await onServer(['show', 'main:brain/origin.json'])),
    ).toMatchObject({
      organizationUrl: 'https://github.com/acme',
      project: 'Webshop',
      board: 3,
    });
  });

  const boardOnServer = async () =>
    JSON.parse(await onServer(['show', 'main:brain/origin.json'])).board;

  it("writes the project's board for the company home too", async () => {
    await shareBrain(onGithub(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect(asked).toEqual([]);
    expect(await boardOnServer()).toBe(3);
  });

  it('writes the repository the project was made from', async () => {
    await share(
      onGithub({
        connections: {
          get: () => ({
            organizationUrl: 'https://github.com/acme',
            user: 'Dries',
            provider: 'github',
            github: {
              owner: 'acme',
              ownerKind: 'organization',
              board: null,
              repository: 'kwito',
            },
          }),
          token: async () => 'gh-token',
        },
      }),
    );
    expect(
      JSON.parse(await onServer(['show', 'main:brain/origin.json'])),
    ).toMatchObject({ repository: 'kwito' });
  });

  it("writes the project's board for a repo the person made too", async () => {
    await shareBrain(onGithub({ parseRepo: localRepo }), {
      brainId: 'a',
      home: 'repo',
      repoName: '',
      repoUrl: remoteUrl,
    });
    expect(asked).toEqual([]);
    expect(await boardOnServer()).toBe(3);
  });

  it('shares to another home without a board when the project cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = onGithub({
      github: () => {
        throw new Error('Webshop of acme needs to be connected again.');
      },
    });
    await expect(
      shareBrain(broken, {
        brainId: 'a',
        home: 'company',
        repoName: 'Acme brain',
      }),
    ).resolves.toMatchObject({ status: 'shared' });
    expect(await boardOnServer()).toBeUndefined();
    const logged = warn.mock.calls.flat().join(' ');
    warn.mockRestore();
    expect(logged).toContain("the project's board could not be read");
    expect(logged).not.toMatch(/acme|webshop/i);
  });

  it('writes no board for a project without one', async () => {
    await share(onGithub({}, null));
    expect(
      JSON.parse(await onServer(['show', 'main:brain/origin.json'])),
    ).not.toHaveProperty('board');
  });

  it('makes no repo while a sync is needed or a possible secret is in the brain', async () => {
    await write('wiki/mine.md', '# Mine\n');
    await expect(share(onGithub())).resolves.toEqual({ status: 'syncing' });
    await fs.rm(path.join(dir, 'wiki/mine.md'));
    await write('wiki/key.md', `# Key\n\ntoken: ${TOKEN}\n`);
    await commit('Brain: sync');
    const synced = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: synced }));
    await commit('Brain: sync');
    await expect(share(onGithub())).resolves.toEqual({
      status: 'secrets',
      files: ['wiki/key.md'],
    });
    expect(asked).toEqual([]);
  });

  it('answers why the repo cannot be made here, and leaves the brain as it was', async () => {
    const before = await head();
    const refused = onGithub({}, 3, async () => {
      throw new CannotCreateRepo(
        'notAllowed',
        "Your account can't create repos in acme.",
      );
    });
    await expect(share(refused)).resolves.toEqual({
      status: 'cannotCreate',
      message: "Your account can't create repos in acme.",
    });
    await untouched(before);
  });

  it('passes on any other failure to make the repo, in its own words alone', async () => {
    const before = await head();
    const message =
      'A repo named Acme-brain already exists in acme. Choose another name.';
    const taken = onGithub({}, 3, async () => {
      throw new Error(message);
    });
    await expect(share(taken)).rejects.toThrow(new Error(message));
    await untouched(before);
  });

  it('says the empty repo can be deleted on GitHub when the push fails', async () => {
    remoteUrl = path.join(root, 'nowhere.git');
    const before = await head();
    await expect(share(onGithub())).rejects.toThrow(
      /Nothing was shared; the empty repo Acme-brain can be deleted on GitHub\.$/,
    );
    await untouched(before);
  });

  it('refuses a name with nothing GitHub can take, and makes no repo', async () => {
    await expect(share(onGithub(), '🙂 !')).rejects.toThrow(
      'Enter a repo name',
    );
    expect(asked).toEqual([]);
  });
});

describe("the brain's id", () => {
  it('goes along as it is when the brain has one', async () => {
    await brains.patch('a', { projectId: 'p-1' });
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    expect((await readOrigin(dir))?.projectId).toBe('p-1');
    expect(brains.get('a')?.projectId).toBe('p-1');
  });
});

describe('stopSharing', () => {
  it('removes the remote and the sharing, and keeps origin.json', async () => {
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    await stopSharing(deps(), 'a');
    expect(brains.get('a')?.sharing).toBeNull();
    expect(await git.remotes(dir)).toEqual([]);
    expect(await exists('brain/origin.json')).toBe(true);
  });
});

describe('leaveBrain', () => {
  const syncFor = () =>
    new BrainSync({
      brains,
      git,
      runner: () => ({
        enqueue: vi.fn(),
        jobs: () => [],
        running: () => false,
        fail: () => false,
        release: () => undefined,
      }),
      changed: () => undefined,
      commitOutsideEdits: (id) =>
        commitJobOutput(git, brains.get(id)?.path ?? '', OUTSIDE_EDIT_MESSAGE),
    });
  const shareWithMember = async () => {
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    await upsertMember(dir, {
      installId: 'member-2',
      name: 'Anna',
      joinedAt: NOW.toISOString(),
    });
    await commit('Brain: joined');
    await git.push(dir, 'origin', 'HEAD:main');
  };
  const serverMembers = async () =>
    (
      JSON.parse(await onServer(['show', 'main:brain/members.json'])) as {
        members: { installId: string }[];
      }
    ).members.map((m) => m.installId);

  it("takes the member's line out on the server, then makes the brain local", async () => {
    await shareWithMember();
    expect(await serverMembers()).toEqual([INSTALL, 'member-2']);
    await leaveBrain(
      { brains, git, sync: syncFor(), installId: async () => 'member-2' },
      'a',
    );
    expect(await serverMembers()).toEqual([INSTALL]);
    expect((await onServer(['log', '-1', '--format=%s', 'main'])).trim()).toBe(
      LEAVE_MESSAGE,
    );
    expect(brains.get('a')?.sharing).toBeNull();
    expect(await git.remotes(dir)).toEqual([]);
  });

  it('still leaves when the server is out of reach', async () => {
    await shareWithMember();
    await git.run(dir, [
      'remote',
      'set-url',
      'origin',
      path.join(root, 'gone.git'),
    ]);
    await leaveBrain(
      { brains, git, sync: syncFor(), installId: async () => 'member-2' },
      'a',
    );
    expect(brains.get('a')?.sharing).toBeNull();
  });

  it('refuses the keeper: they hand over or stop sharing', async () => {
    await shareWithMember();
    await expect(
      leaveBrain(
        { brains, git, sync: syncFor(), installId: async () => INSTALL },
        'a',
      ),
    ).rejects.toThrow('You keep this brain: hand over first, or stop sharing');
    expect(brains.get('a')?.sharing).not.toBeNull();
  });
});

describe('the old history', () => {
  it('is dropped after the first successful pull', async () => {
    await shareBrain(deps(), {
      brainId: 'a',
      home: 'company',
      repoName: 'Acme brain',
    });
    const runner: SyncRunner = {
      enqueue: vi.fn(),
      jobs: () => [],
      running: () => false,
      fail: () => false,
      release: () => undefined,
    };
    const sync = new BrainSync({
      brains,
      git,
      runner: () => runner,
      changed: () => undefined,
      commitOutsideEdits: (id) =>
        commitJobOutput(git, brains.get(id)?.path ?? '', OUTSIDE_EDIT_MESSAGE),
    });
    await sync.pull('a');
    await expect(
      git.run(dir, ['rev-parse', '--verify', '-q', PRE_SHARE_REF]),
    ).rejects.toThrow();
    expect(brains.get('a')?.sharing?.lastPullAt).not.toBeNull();
  });
});

describe("shareBrain to a repo of the person's own", () => {
  const local = (url: string) =>
    url.startsWith('nope')
      ? null
      : { remoteUrl: url, host: 'github.com', owner: 'acme', name: 'brain' };
  const synced = async () => {
    const at = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: at }));
    await commit('Brain: sync');
  };

  it('pushes the brain to the empty repo, makes no Azure DevOps repo, and gives a link with the address', async () => {
    await synced();
    const r = await shareBrain(deps({ parseRepo: local }), {
      brainId: 'a',
      home: 'repo',
      repoName: '',
      repoUrl: server,
    });
    expect(r).toEqual({
      status: 'shared',
      joinLink: `shellie://join?url=${encodeURIComponent(server)}`,
    });
    expect(made).toEqual([]);
    expect((await onServer(['log', '-1', '--format=%s', 'main'])).trim()).toBe(
      'Brain: shared',
    );
    expect(brains.get('a')?.sharing).toMatchObject({
      home: 'repo',
      remoteUrl: server,
      repositoryId: '',
      homeOrganizationUrl: 'https://github.com/acme',
      homeProject: 'brain',
      status: 'ok',
    });
    // Git signs in by itself there: the brain's own connection is named, never the brain home.
    expect(connectionIdForBrain(brains.list(), dir)).toBe('c');
  });

  it('refuses a repo that already has commits, and leaves the brain local', async () => {
    await synced();
    const other = path.join(root, 'other');
    await git.run(root, ['clone', '-q', server, other]);
    await fs.writeFile(path.join(other, 'README.md'), '# hi\n');
    await git.run(other, ['add', '-A']);
    await git.run(other, [
      '-c',
      'user.name=x',
      '-c',
      'user.email=x@x',
      'commit',
      '-q',
      '-m',
      'readme',
    ]);
    await git.run(other, ['push', '-q', 'origin', 'HEAD:main']);
    const before = await head();
    await expect(
      shareBrain(deps({ parseRepo: local }), {
        brainId: 'a',
        home: 'repo',
        repoName: '',
        repoUrl: server,
      }),
    ).rejects.toThrow(/already has commits/);
    expect(await head()).toBe(before);
    expect(brains.get('a')?.sharing).toBeNull();
    expect(await git.remotes(dir)).toEqual([]);
  });

  it('refuses an address that is not a repo, an Azure DevOps one, and a repo git cannot reach', async () => {
    await synced();
    const share = (repoUrl: string, d = deps({ parseRepo: local })) =>
      shareBrain(d, { brainId: 'a', home: 'repo', repoName: '', repoUrl });
    await expect(share('nope')).rejects.toThrow(/Enter the repo's address/);
    await expect(
      share('https://dev.azure.com/customer/Webshop/_git/brain', deps()),
    ).rejects.toThrow(
      /choose "With the project" or "Company brain home" instead/,
    );
    await expect(share(path.join(root, 'nowhere.git'))).rejects.toThrow(
      /can't open acme\/brain on github.com/,
    );
    expect(brains.get('a')?.sharing).toBeNull();
  });
});

describe('the sign-in of a repo home', () => {
  const https = 'https://github.com/acme/brain';
  /** The address is GitHub's; git is sent to the local server, which opens only with the right token. */
  function gated(
    token: string | null,
    o: { real?: GitClient; mayWrite?: string } = {},
  ) {
    const real = o.real ?? new GitClient();
    const g = Object.create(real) as GitClient;
    const tokenOf = (env: Record<string, string> = {}) => {
      const h = Object.values(env).find((v) => v.startsWith('Authorization: '));
      return h
        ? Buffer.from(h.split(' ').pop() ?? '', 'base64')
            .toString()
            .replace('x-access-token:', '')
        : null;
    };
    g.run = (cwd, args, opts = {}) => {
      if (args[0] === 'push' && args.includes('--dry-run') && o.mayWrite)
        if (tokenOf(opts.env) !== o.mayWrite)
          return Promise.reject(
            new GitError(args, 'remote: Permission denied. error: 403', 128),
          );
      if (
        args[0] === 'ls-remote' &&
        tokenOf(opts.env) !== token &&
        tokenOf(opts.env) !== o.mayWrite
      )
        return Promise.reject(
          new GitError(args, 'remote: Repository not found.', 128),
        );
      return real.run(
        cwd,
        args.map((a) => (a === https ? server : a)),
        opts,
      );
    };
    return g;
  }
  const signIn = (accounts: string[]) => {
    const kept = new Map<string, string>();
    return {
      kept,
      deps: {
        gh: {
          accounts: async () => accounts,
          token: async (_h: string, user: string) => `token-of-${user}`,
        },
        tokens: {
          get: async (id: string) => kept.get(id) ?? null,
          set: async (id: string, t: string) => void kept.set(id, t),
          delete: async (id: string) => void kept.delete(id),
        },
      },
    };
  };
  const input = {
    brainId: 'a',
    home: 'repo',
    repoName: '',
    repoUrl: https,
  } as const;
  const synced = async () => {
    const at = await head();
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: at }));
    await commit('Brain: sync');
  };

  it('shares as the GitHub CLI account that can open the repo, and records it', async () => {
    await synced();
    const s = signIn(['personal', 'work']);
    const r = await shareBrain(
      deps({ git: gated('token-of-work'), signIn: s.deps }),
      input,
    );
    expect(r.status).toBe('shared');
    expect(brains.get('a')?.sharing).toMatchObject({
      home: 'repo',
      signIn: { kind: 'gh', user: 'work' },
    });
    expect(s.kept.size).toBe(0);
  });

  it("shares and syncs as the machine's git when that opened the repo, never with the project's token", async () => {
    await synced();
    const s = signIn([]);
    const signedIn: GitAuthEnv[] = [];
    // The project of the same owner, whose token GitHub would refuse for this repo.
    const connectionAuth = createGitAuth({
      connections: () => [
        {
          id: 'c',
          organizationUrl: 'https://github.com/acme',
          project: 'Webshop',
          provider: 'github',
          github: { owner: 'acme', ownerKind: 'organization', board: null },
        },
      ],
      token: async () => 'refused',
      connectionIdFor: (cwd) => connectionIdForBrain(brains.list(), cwd),
    });
    const brainAuth = createBrainGitAuth(
      s.deps,
      () => brains.list(),
      connectionAuth,
    );
    const auth: GitAuth = async (o) => {
      const r = await brainAuth({ ...o, url: https });
      signedIn.push(r);
      return r;
    };
    const real = new GitClient(undefined, { auth });
    const r = await shareBrain(
      deps({ git: gated(null, { real }), signIn: s.deps }),
      input,
    );
    expect(r.status).toBe('shared');
    expect(brains.get('a')?.sharing).toMatchObject({
      home: 'repo',
      signIn: null,
      status: 'ok',
    });
    await real.fetch(dir, 'origin/main');
    expect(signedIn.length).toBeGreaterThan(1);
    for (const a of signedIn)
      expect(a).toEqual({ env: {}, connectionId: null });
  });

  it("passes over the machine's git when that may only read the repo", async () => {
    await synced();
    const s = signIn(['work']);
    const g = gated(null, { mayWrite: 'token-of-work' });
    const r = await shareBrain(deps({ git: g, signIn: s.deps }), input);
    expect(r.status).toBe('shared');
    expect(brains.get('a')?.sharing?.signIn).toEqual({
      kind: 'gh',
      user: 'work',
    });
  });

  it('asks for a token before any sync when nothing opens the repo, then keeps the typed one for the brain', async () => {
    // A sync is due, yet none is queued: the repo comes first.
    const s = signIn([]);
    const d = deps({ git: gated('typed'), signIn: s.deps });
    expect(await shareBrain(d, input)).toEqual({
      status: 'needsToken',
      host: 'github.com',
      tried: [
        'git as it is signed in on this machine',
        'the GitHub CLI (no account for github.com found)',
      ],
    });
    expect(enqueued).toEqual([]);
    await expect(
      shareBrain(d, { ...input, repoToken: 'wrong' }),
    ).rejects.toThrow(/That token can't open/);
    await synced();
    const r = await shareBrain(d, { ...input, repoToken: ' typed ' });
    expect(r.status).toBe('shared');
    expect(brains.get('a')?.sharing?.signIn).toEqual({ kind: 'token' });
    expect(s.kept.get('a')).toBe('typed');
    await stopSharing({ brains, git, signIn: s.deps }, 'a');
    expect(s.kept.size).toBe(0);
  });
});

describe('the sync before a share', () => {
  it('is not asked for again after a /sync that ended well, even when it recorded nothing', async () => {
    // Captures and no lastSyncCommit: a sync is due.
    await writeState(dir, (s) => ({
      ...s,
      captured: {
        'sources/a.md': { at: '2026-11-12T09:00:00.000Z', sessionId: null },
      },
    }));
    await commit('Brain: capture sources/a.md');
    const d = deps();
    const input = { brainId: 'a', home: 'company', repoName: 'x' } as const;
    expect(await shareBrain(d, input)).toEqual({ status: 'syncing' });
    // The /sync ran and ended well, but wrote no lastSyncCommit and made no commit.
    const job = d.runner.jobs('a')[0];
    job.status = 'done';
    job.endedAt = new Date(Date.now() + 1000).toISOString();
    expect((await shareBrain(d, input)).status).toBe('shared');
    expect(enqueued).toEqual([['a', 'sync', { byHand: true }]]);
  });

  it('is not asked for again for an Azure read after that /sync', async () => {
    const d = deps();
    d.runner.enqueue('a', 'sync');
    enqueued = [];
    const job = d.runner.jobs('a')[0];
    job.status = 'done';
    job.endedAt = new Date(Date.now() + 1000).toISOString();
    // Captures and no lastSyncCommit: only the finished /sync says nothing is due.
    await writeState(dir, (s) => ({
      ...s,
      captured: {
        'sources/a.md': { at: '2026-11-12T09:00:00.000Z', sessionId: null },
      },
    }));
    await write('sources/azure/prod/overview.md', '# Azure: prod\n');
    // Committed after the /sync ended.
    const later = new Date(Date.now() + 120_000).toISOString();
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', AZURE_MESSAGE], {
      env: { GIT_COMMITTER_DATE: later },
    });
    expect(
      (await shareBrain(d, { brainId: 'a', home: 'company', repoName: 'x' }))
        .status,
    ).toBe('shared');
    expect(enqueued).toEqual([]);
  });

  it('is asked for again when the wiki changed after that /sync', async () => {
    const d = deps();
    d.runner.enqueue('a', 'sync');
    enqueued = [];
    const job = d.runner.jobs('a')[0];
    job.status = 'done';
    job.endedAt = new Date(Date.now() - 60_000).toISOString();
    await write('wiki/x.md', '# X\n\nEdited by hand, not committed.\n');
    expect(
      await shareBrain(d, { brainId: 'a', home: 'company', repoName: 'x' }),
    ).toEqual({ status: 'syncing' });
  });
});

describe('pushPercent', () => {
  it("reads the upload's last percentage from git's progress text", () => {
    expect(
      pushPercent(
        'Compressing objects: 100% (8/8), done.\rWriting objects:   7% (1/14)\rWriting objects:  42% (6/14)\r',
      ),
    ).toBe(42);
    expect(pushPercent('Counting objects: 100% (14/14), done.')).toBeNull();
    expect(pushPercent('remote: Resolving deltas: 50% (1/2)')).toBeNull();
  });
});
