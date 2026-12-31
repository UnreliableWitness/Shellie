import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { GitClient } from './GitClient';
import { RepoRegistry } from './RepoRegistry';
import { TaskStore } from './TaskStore';

/** Scratch folders this test creates itself (state dirs, non-git dirs), removed in afterAll. */
const scratch: string[] = [];
function tempDir(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
  cleanupTempRepos();
});

async function registry() {
  const store = new TaskStore(path.join(tempDir('shellie-reg-'), 'state.json'));
  await store.load();
  return new RepoRegistry(store, new GitClient());
}

describe('RepoRegistry', () => {
  it('registers a discovered repo with a connection, returns an existing one as is, and clears the mark', async () => {
    const reg = await registry();
    const repo = makeRepo('found');
    const added = await reg.addDiscovered(repo, 'c1');
    expect(added).toMatchObject({
      name: 'found',
      path: repo,
      connectionId: 'c1',
      discovered: true,
      overrides: {},
    });
    expect(await reg.addDiscovered(path.join(repo), null)).toEqual(added);
    expect(reg.list()).toHaveLength(1);
    const cleared = await reg.setDiscovered(added.id, false);
    expect(cleared.discovered).toBe(false);
    expect(reg.get(added.id).discovered).toBe(false);
  });

  it('returns the registered repo when addDiscovered meets one added by hand', async () => {
    const reg = await registry();
    const repo = makeRepo('mine');
    const added = await reg.add(repo);
    expect(await reg.addDiscovered(repo, 'c1')).toEqual(added);
  });

  it('adds a repo with its name, default base and .shellie.yml flag', async () => {
    const reg = await registry();
    const repo = makeRepo('webshop');
    const added = await reg.add(repo);
    expect(added).toMatchObject({
      name: 'webshop',
      path: repo,
      baseBranch: 'main',
      connectionId: null,
      configFound: false,
      discovered: false,
      overrides: {},
    });
    expect(added.workItemOnStart).toBeUndefined();
    expect(reg.list()).toHaveLength(1);
    expect(reg.get(added.id)).toEqual(added);
  });

  it('loads a repo without workItemOnStart', async () => {
    const dir = tempDir('shellie-reg-old-');
    const file = path.join(dir, 'state.json');
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        repos: [
          {
            id: 'r1',
            name: 'old',
            path: '/src/old',
            baseBranch: 'main',
            connectionId: null,
            configFound: false,
            discovered: false,
            overrides: {},
          },
        ],
        tasks: [],
      }),
    );
    const store = new TaskStore(file);
    await store.load();
    const reg = new RepoRegistry(store, new GitClient());
    expect(reg.get('r1').workItemOnStart).toBeUndefined();
    expect(reg.get('r1').agentCommands).toBeUndefined();
    expect(reg.get('r1').managed).toBe(false);
  });

  it('setAgentCommands stores trimmed commands, drops empty ones and keeps them on refresh', async () => {
    const dir = tempDir('shellie-reg-cmd-');
    const file = path.join(dir, 'state.json');
    const store = new TaskStore(file);
    await store.load();
    const reg = new RepoRegistry(store, new GitClient());
    const added = await reg.add(makeRepo('commands'));
    expect(added.agentCommands).toBeUndefined();
    const updated = await reg.setAgentCommands(added.id, {
      claude: '  claude --permission-mode acceptEdits ',
      opencode: '   ',
    });
    expect(updated.agentCommands).toEqual({
      claude: 'claude --permission-mode acceptEdits',
    });
    const store2 = new TaskStore(file);
    await store2.load();
    const reg2 = new RepoRegistry(store2, new GitClient());
    expect((await reg2.refresh(added.id)).agentCommands).toEqual({
      claude: 'claude --permission-mode acceptEdits',
    });
    expect(
      (await reg2.setAgentCommands(added.id, { claude: '' })).agentCommands,
    ).toEqual({});
  });

  it('setWorkItemOnStart persists', async () => {
    const dir = tempDir('shellie-reg-set-');
    const file = path.join(dir, 'state.json');
    const store = new TaskStore(file);
    await store.load();
    const reg = new RepoRegistry(store, new GitClient());
    const added = await reg.add(makeRepo('settings'));
    const settings = {
      moveToInProgress: false,
      assignToMe: true,
      stateOverrides: { Task: 'Doing' },
    };
    const updated = await reg.setWorkItemOnStart(added.id, settings);
    expect(updated.workItemOnStart).toEqual(settings);
    const store2 = new TaskStore(file);
    await store2.load();
    const reg2 = new RepoRegistry(store2, new GitClient());
    expect(reg2.get(added.id).workItemOnStart).toEqual(settings);
    const refreshed = await reg2.refresh(added.id);
    expect(refreshed.workItemOnStart).toEqual(settings);
  });

  it('takes the base branch from .shellie.yml', async () => {
    const reg = await registry();
    const repo = makeRepo('api');
    writeFileSync(path.join(repo, '.shellie.yml'), 'base: develop\n');
    expect(await reg.add(repo)).toMatchObject({
      baseBranch: 'develop',
      configFound: true,
      discovered: false,
      overrides: {},
    });
  });

  it('normalises a subfolder and a symlink to the toplevel and rejects duplicates', async () => {
    const reg = await registry();
    const repo = makeRepo('webshop');
    mkdirSync(path.join(repo, 'src'));
    const link = path.join(path.dirname(repo), 'link');
    // A junction needs no privilege on Windows; the type argument is ignored elsewhere.
    symlinkSync(repo, link, 'junction');
    const first = await reg.add(path.join(repo, 'src'));
    expect(first.path).toBe(repo);
    await expect(reg.add(repo)).rejects.toThrow(/already/);
    await expect(reg.add(link)).rejects.toThrow(/already/);
    expect(reg.list()).toHaveLength(1);
  });

  it('rejects a folder that is not a git repository', async () => {
    const reg = await registry();
    await expect(reg.add(tempDir('shellie-notgit-'))).rejects.toThrow(
      /not a git repository/,
    );
  });

  it('rejects a folder that does not exist', async () => {
    const reg = await registry();
    await expect(
      reg.add(path.join(tempDir('shellie-missing-'), 'nope')),
    ).rejects.toThrow(/does not exist/);
  });

  it('rejects a concurrent duplicate add', async () => {
    const reg = await registry();
    const repo = makeRepo('webshop');
    const results = await Promise.allSettled([reg.add(repo), reg.add(repo)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toEqual(
      expect.objectContaining({ message: expect.stringMatching(/already/) }),
    );
    expect(reg.list()).toHaveLength(1);
  });

  it('removes a repo and refuses when it still has open tasks', async () => {
    const reg = await registry();
    const repo = await reg.add(makeRepo('webshop'));
    await reg.remove(repo.id);
    expect(reg.list()).toHaveLength(0);
    const again = await reg.add(makeRepo('webshop'));
    await (reg as unknown as { store: TaskStore }).store.update((s) => {
      s.tasks.push({
        id: 't1',
        repoId: again.id,
        name: 'x',
        workItem: null,
        slug: 'x',
        branch: 'b',
        worktreePath: '/w',
        baseRef: 'main',
        baseSha: null,
        taskFolder: null,
        repoCommits: {},
        openPeriods: [],
        time: null,
        status: 'ready',
        setup: {
          copy: false,
          commands: [],
          startClaude: false,
          openShell: false,
          openCopilot: false,
          summary: null,
        },
        terminals: [],
        createdAt: 'now',
        finishedAt: null,
        usageSyncedAt: null,
        usageSyncError: null,
        usageCommentId: null,
        summary: null,
        pullRequest: null,
        closedTerminals: [],
        reopen: null,
        extraWorkspaces: [],
        detachedPaths: [],
        homeDropped: false,
        connectionId: null,
        mainCheckoutEdits: [],
        environment: 'development',
        environmentUntil: null,
        pendingCleanup: [],
      });
    });
    await expect(reg.remove(again.id)).rejects.toThrow(/open task/);
  });

  it('links and unlinks a connection', async () => {
    const reg = await registry();
    const repo = await reg.add(makeRepo('webshop'));
    expect((await reg.setConnection(repo.id, 'c1')).connectionId).toBe('c1');
    expect(reg.get(repo.id).connectionId).toBe('c1');
    expect((await reg.setConnection(repo.id, null)).connectionId).toBeNull();
    await expect(reg.setConnection('nope', 'c1')).rejects.toThrow(
      /Unknown repo/,
    );
  });

  it('remembers a confirmed remote across a refresh and a reload, and takes it back', async () => {
    const file = path.join(tempDir('shellie-reg-'), 'state.json');
    const store = new TaskStore(file);
    await store.load();
    const reg = new RepoRegistry(store, new GitClient());
    const repo = await reg.add(makeRepo('forked'));
    expect(repo.acceptedRemote).toBeUndefined();
    const set = await reg.setAcceptedRemote(repo.id, 'github.com/me/forked');
    expect(set.acceptedRemote).toBe('github.com/me/forked');
    expect((await reg.refresh(repo.id)).acceptedRemote).toBe(
      'github.com/me/forked',
    );
    const again = new TaskStore(file);
    await again.load();
    expect(
      new RepoRegistry(again, new GitClient()).get(repo.id).acceptedRemote,
    ).toBe('github.com/me/forked');
    expect(
      (await reg.setAcceptedRemote(repo.id, null)).acceptedRemote,
    ).toBeUndefined();
  });

  it('remembers the accepted commands with when, across a refresh and a reload', async () => {
    const file = path.join(tempDir('shellie-reg-'), 'state.json');
    const store = new TaskStore(file);
    await store.load();
    const reg = new RepoRegistry(store, new GitClient());
    const repo = await reg.add(makeRepo('accepts'));
    expect(repo.acceptedCommands).toBeUndefined();
    const commands = {
      setup: ['npm ci', 'make'],
      run: { dev: 'npm run dev' },
      apm: false as const,
    };
    const set = await reg.acceptCommands(
      repo.id,
      commands,
      new Date('2026-12-21T10:00:00Z'),
    );
    expect(set.acceptedCommands).toEqual({
      ...commands,
      at: '2026-12-21T10:00:00.000Z',
    });
    expect((await reg.refresh(repo.id)).acceptedCommands).toEqual(
      set.acceptedCommands,
    );
    const again = new TaskStore(file);
    await again.load();
    expect(
      new RepoRegistry(again, new GitClient()).get(repo.id).acceptedCommands,
    ).toEqual(set.acceptedCommands);
    // A yes to its agent packages stands when only commands are accepted after it.
    await reg.acceptCommands(repo.id, { ...commands, packages: true });
    expect(
      (await reg.acceptCommands(repo.id, commands)).acceptedCommands?.packages,
    ).toBe(true);
    const none = await reg.acceptCommands(repo.id, {
      setup: null,
      run: null,
      apm: null,
    });
    expect(none.acceptedCommands).toMatchObject({
      setup: null,
      run: null,
      apm: null,
    });
  });
});

describe('RepoRegistry.add options', () => {
  it('writes the given .shellie.yml first and registers with configFound', async () => {
    const reg = await registry();
    const repo = makeRepo('cfg');
    const text = 'base: develop\nbranch: "{type}/{id}-{slug}"\n';
    const added = await reg.add(repo, {
      writeConfig: text,
      connectionId: 'c1',
    });
    expect(readFileSync(path.join(repo, '.shellie.yml'), 'utf8')).toBe(text);
    expect(added).toMatchObject({
      configFound: true,
      baseBranch: 'develop',
      connectionId: 'c1',
    });
  });

  it('fails without registering when .shellie.yml already exists', async () => {
    const reg = await registry();
    const repo = makeRepo('has');
    writeFileSync(path.join(repo, '.shellie.yml'), 'base: x\n');
    await expect(reg.add(repo, { writeConfig: 'base: y\n' })).rejects.toThrow(
      '.shellie.yml already exists',
    );
    expect(readFileSync(path.join(repo, '.shellie.yml'), 'utf8')).toBe(
      'base: x\n',
    );
    expect(reg.list()).toHaveLength(0);
  });

  it('starts with the on-start options it is given', async () => {
    const reg = await registry();
    const options = {
      moveToInProgress: false,
      assignToMe: false,
      stateOverrides: {},
    };
    const added = await reg.add(makeRepo('onstart'), {
      connectionId: 'c1',
      workItemOnStart: options,
    });
    expect(added.workItemOnStart).toEqual(options);
    expect(reg.list()[0].workItemOnStart).toEqual(options);
  });

  it('keeps a given base branch across refresh when there is no file', async () => {
    const reg = await registry();
    const repo = makeRepo('nofile');
    git(repo, 'branch', 'develop');
    const added = await reg.add(repo, { baseBranch: 'develop' });
    expect(added).toMatchObject({ baseBranch: 'develop', configFound: false });
    expect((await reg.refresh(added.id)).baseBranch).toBe('develop');
    writeFileSync(path.join(repo, '.shellie.yml'), 'base: release\n');
    expect((await reg.refresh(added.id)).baseBranch).toBe('release');
  });

  it("a .shellie.yml's base wins over the inspected base branch", async () => {
    const reg = await registry();
    const repo = makeRepo('withfile');
    writeFileSync(path.join(repo, '.shellie.yml'), 'base: release\n');
    const added = await reg.add(repo, { baseBranch: 'develop' });
    expect(added).toMatchObject({ baseBranch: 'release', configFound: true });
  });

  it('corrects a stored base that no longer exists, and keeps one that does (#120)', async () => {
    const reg = await registry();
    const repo = makeRepo('old');
    git(repo, 'branch', '-m', 'master');
    const root = path.dirname(repo);
    git(root, 'init', '-q', '--bare', '-b', 'master', 'origin.git');
    git(repo, 'remote', 'add', 'origin', path.join(root, 'origin.git'));
    git(repo, 'push', '-q', '-u', 'origin', 'master');
    git(repo, 'remote', 'set-head', 'origin', 'master');
    git(repo, 'push', '-q', 'origin', 'master:develop');
    git(repo, 'fetch', '-q', 'origin');
    // Registered before the fix: stored as main, which this repo does not have.
    const added = await reg.add(repo, { baseBranch: 'main' });
    expect(added.baseBranch).toBe('master');
    const stale = { ...added, baseBranch: 'main' };
    reg.list()[0] = stale;
    expect((await reg.refresh(added.id)).baseBranch).toBe('master');
    expect(reg.get(added.id).baseBranch).toBe('master');
    reg.list()[0] = { ...added, baseBranch: 'develop' };
    expect((await reg.refresh(added.id)).baseBranch).toBe('develop');
  });
  it('setOverride stores and null removes', async () => {
    const reg = await registry();
    const added = await reg.add(makeRepo('over'));
    const set = await reg.setOverride(added.id, 'setup', ['pnpm i']);
    expect(set.overrides).toEqual({ setup: ['pnpm i'] });
    await reg.setOverride(added.id, 'apm', false);
    expect(reg.get(added.id).overrides).toEqual({
      setup: ['pnpm i'],
      apm: false,
    });
    const removed = await reg.setOverride(added.id, 'setup', null);
    expect(removed.overrides).toEqual({ apm: false });
    expect((await reg.clearOverrides(added.id)).overrides).toEqual({});
  });

  it('refresh keeps overrides', async () => {
    const reg = await registry();
    const added = await reg.add(makeRepo('keep'));
    await reg.setOverride(added.id, 'branch', 'fix/{id}');
    expect((await reg.refresh(added.id)).overrides).toEqual({
      branch: 'fix/{id}',
    });
  });

  it('setOverride rejects a wrong type', async () => {
    const reg = await registry();
    const added = await reg.add(makeRepo('wrong'));
    await expect(
      reg.setOverride(added.id, 'setup', 'x' as unknown as string[]),
    ).rejects.toThrow();
    expect(reg.get(added.id).overrides).toEqual({});
  });
});

/** An open task, for refusals. */
const openTask = {
  id: 't1',
  repoId: 'set-by-test',
  name: 'x',
  workItem: null,
  slug: 'x',
  branch: 'b',
  worktreePath: '/w',
  baseRef: 'main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'ready',
  setup: {
    copy: false,
    commands: [],
    startClaude: false,
    openShell: false,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: 'now',
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: null,
  mainCheckoutEdits: [],
  environment: 'development',
  environmentUntil: null,
  pendingCleanup: [],
};

describe('RepoRegistry managed repositories', () => {
  /** A data folder with a repository fetched into its workspaces folder. */
  function fetched(): { root: string; folder: string } {
    const root = tempDir('shellie-reg-data-');
    const repos = path.join(root, 'workspaces', 'webshop', 'repos');
    mkdirSync(repos, { recursive: true });
    git(repos, 'init', '-q', '-b', 'main', 'api');
    return { root, folder: path.join(repos, 'api') };
  }

  it('keeps that a repository asks first, also when it is read again', async () => {
    const reg = await registry();
    const { folder } = fetched();
    const repo = await reg.addManaged(folder, 'c1', { asksFirst: true });
    expect(repo.asksFirst).toBe(true);
    expect((await reg.refresh(repo.id)).asksFirst).toBe(true);
  });

  it('addManaged registers a fetched folder as managed and writes nothing into it', async () => {
    const reg = await registry();
    const { folder } = fetched();
    const repo = await reg.addManaged(folder, 'c1');
    expect(repo).toMatchObject({
      managed: true,
      discovered: false,
      connectionId: 'c1',
      name: 'api',
      configFound: false,
    });
    expect(git(folder, 'status', '--porcelain').trim()).toBe('');
    await expect(reg.addManaged(folder, 'c1')).rejects.toThrow(
      /already registered/,
    );
    // Refresh keeps the mark.
    expect((await reg.refresh(repo.id)).managed).toBe(true);
  });

  it('remove with deleteFolder deletes a managed folder inside the workspaces folder', async () => {
    const reg = await registry();
    const { root, folder } = fetched();
    const repo = await reg.addManaged(folder, null);
    await reg.remove(repo.id, { deleteFolder: true, root });
    expect(reg.find(repo.id)).toBeUndefined();
    expect(existsSync(folder)).toBe(false);
  });

  it('remove refuses to delete an own folder, and keeps both the record and the folder', async () => {
    const reg = await registry();
    const { root } = fetched();
    const own = makeRepo('mine');
    const repo = await reg.add(own);
    await expect(
      reg.remove(repo.id, { deleteFolder: true, root }),
    ).rejects.toThrow(/not fetched by Shellie/);
    expect(reg.find(repo.id)).toBeDefined();
    expect(existsSync(own)).toBe(true);
    // Without deleteFolder it is only forgotten, as before.
    await reg.remove(repo.id);
    expect(reg.find(repo.id)).toBeUndefined();
    expect(existsSync(own)).toBe(true);
  });

  it('remove refuses to delete a managed folder outside the workspaces folder', async () => {
    const reg = await registry();
    const outside = makeRepo('outside');
    const repo = await reg.addManaged(outside, null);
    await expect(
      reg.remove(repo.id, {
        deleteFolder: true,
        root: tempDir('shellie-reg-data-'),
      }),
    ).rejects.toThrow(/outside/);
    expect(reg.find(repo.id)).toBeDefined();
    expect(existsSync(outside)).toBe(true);
  });

  it('addManaged refuses a folder that is not itself a repository (the checkout around it)', async () => {
    const reg = await registry();
    const { folder } = fetched();
    const inner = path.join(folder, 'sub');
    mkdirSync(inner);
    await expect(reg.addManaged(inner, null)).rejects.toThrow(
      /not a git repository/,
    );
    expect(reg.list()).toEqual([]);
  });

  it('deletes through a data folder reached by a link, refuses a parent swapped for a link, and forgets a folder already gone', async () => {
    const reg = await registry();
    const { root, folder } = fetched();
    const link = path.join(tempDir('shellie-reg-link-'), 'data');
    symlinkSync(root, link, 'junction');
    const linked = await reg.addManaged(folder, null);
    await reg.remove(linked.id, { deleteFolder: true, root: link });
    expect(existsSync(folder)).toBe(false);

    // workspaces/p swapped for a link to a folder elsewhere: the stored path still reads as inside.
    const elsewhere = makeRepo('precious');
    const swapped = path.join(root, 'workspaces', 'other');
    mkdirSync(path.join(swapped, 'repos'), { recursive: true });
    git(path.join(swapped, 'repos'), 'init', '-q', '-b', 'main', 'api');
    const moved = await reg.addManaged(
      path.join(swapped, 'repos', 'api'),
      null,
    );
    rmSync(swapped, { recursive: true, force: true });
    mkdirSync(path.join(path.dirname(elsewhere), 'repos'));
    symlinkSync(
      elsewhere,
      path.join(path.dirname(elsewhere), 'repos', 'api'),
      'junction',
    );
    symlinkSync(path.dirname(elsewhere), swapped, 'junction');
    await expect(
      reg.remove(moved.id, { deleteFolder: true, root }),
    ).rejects.toThrow(/outside/);
    expect(existsSync(path.join(elsewhere, 'README.md'))).toBe(true);

    const gone = fetched();
    const record = await reg.addManaged(gone.folder, null);
    rmSync(gone.folder, { recursive: true, force: true });
    await reg.remove(record.id, { deleteFolder: true, root: gone.root });
    expect(reg.find(record.id)).toBeUndefined();
  });

  it('keep: points the old record at Shellie’s copy with its settings, in one step, and leaves the old folder alone', async () => {
    const reg = await registry();
    const own = makeRepo('mine');
    const old = await reg.add(own, { connectionId: 'c1' });
    await reg.setOverride(old.id, 'base', 'develop');
    await reg.setAgentCommands(old.id, { claude: 'claude --x' });
    await reg.setWorkItemOnStart(old.id, {
      moveToInProgress: false,
      assignToMe: false,
      stateOverrides: {},
    });
    const { folder } = fetched();
    const out = await reg.switchToManaged(old.id, folder);
    expect(out.oldPath).toBe(own);
    const now = reg.get(old.id);
    expect(now).toMatchObject({
      id: old.id,
      path: realpathSync.native(folder),
      // The repository keeps the name the person knew, not the copy's folder name.
      name: 'mine',
      managed: true,
      connectionId: 'c1',
      overrides: { base: 'develop' },
      agentCommands: { claude: 'claude --x' },
      workItemOnStart: {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    expect(reg.list()).toHaveLength(1);
    expect(existsSync(path.join(own, 'README.md'))).toBe(true);
    // The old folder is named until the person dismisses it; asked again, the switch answers the same.
    expect(now.keptFrom).toBe(own);
    expect(await reg.switchToManaged(old.id, folder)).toMatchObject({
      oldPath: own,
    });
    expect(await reg.refresh(old.id)).toMatchObject({
      keptFrom: own,
      name: 'mine',
    });
    expect((await reg.dismissKept(old.id)).keptFrom).toBeUndefined();
  });

  it('repoint: the record keeps its id and settings, gets the folder, is no longer managed; a folder another record has is refused', async () => {
    const reg = await registry();
    const { folder } = fetched();
    const managed = await reg.addManaged(folder, 'c1');
    await reg.setOverride(managed.id, 'base', 'develop');
    const own = makeRepo('moved');
    const out = await reg.repoint(managed.id, own);
    expect(out).toMatchObject({
      id: managed.id,
      path: realpathSync.native(own),
      managed: false,
      connectionId: 'c1',
      overrides: { base: 'develop' },
    });
    expect(reg.list()).toHaveLength(1);
    expect(existsSync(folder)).toBe(true);
    const other = await reg.add(makeRepo('other'));
    await expect(reg.repoint(managed.id, other.path)).rejects.toThrow(
      /already registered/,
    );
  });

  it('a delete that stops half way leaves the record marked, and a second remove finishes it', async () => {
    const reg = await registry();
    const { root, folder } = fetched();
    const repo = await reg.addManaged(folder, null);
    await expect(
      reg.remove(repo.id, {
        deleteFolder: true,
        root,
        alsoDelete: async () => {
          throw new Error('EBUSY: a file is in use');
        },
        now: () => new Date('2026-12-21T10:00:00Z'),
      }),
    ).rejects.toThrow(/EBUSY/);
    expect(reg.get(repo.id).removing).toEqual({
      since: '2026-12-21T10:00:00.000Z',
      error: 'EBUSY: a file is in use',
    });
    expect(reg.unfinishedRemovals().map((r) => r.id)).toEqual([repo.id]);
    await reg.remove(repo.id, { deleteFolder: true, root });
    expect(reg.find(repo.id)).toBeUndefined();
    expect(existsSync(folder)).toBe(false);
  });

  it('keep: refuses a managed record, an open task, and a folder already registered, changing nothing', async () => {
    const reg = await registry();
    const { folder } = fetched();
    const managed = await reg.addManaged(folder, null);
    const second = fetched();
    await expect(
      reg.switchToManaged(managed.id, second.folder),
    ).rejects.toThrow(/already Shellie/);

    const own = makeRepo('mine');
    const old = await reg.add(own);
    await expect(reg.switchToManaged(old.id, folder)).rejects.toThrow(
      /already registered/,
    );
    await (reg as unknown as { store: TaskStore }).store.update((s) => {
      s.tasks.push({
        ...openTask,
        repoId: old.id,
      } as (typeof s.tasks)[number]);
    });
    await expect(reg.switchToManaged(old.id, second.folder)).rejects.toThrow(
      /open task/,
    );
    expect(reg.get(old.id)).toMatchObject({ path: own, managed: false });
  });

  it('keep and remove refuse while an open task has the repository as a second workspace', async () => {
    const reg = await registry();
    const { root, folder } = fetched();
    const own = makeRepo('mine');
    const old = await reg.add(own);
    const managed = await reg.addManaged(folder, null);
    await (reg as unknown as { store: TaskStore }).store.update((s) => {
      s.tasks.push({
        ...openTask,
        repoId: 'another',
        extraWorkspaces: [
          {
            id: 'w2',
            repoId: old.id,
            branch: 'task/x',
            worktreePath: '/w2',
            baseRef: 'main',
            baseSha: null,
            source: 'manual',
            summary: null,
            pullRequest: null,
            reopen: null,
            dropped: false,
          },
          {
            id: 'w3',
            repoId: managed.id,
            branch: 'task/x',
            worktreePath: '/w3',
            baseRef: 'main',
            baseSha: null,
            source: 'manual',
            summary: null,
            pullRequest: null,
            reopen: null,
            dropped: false,
          },
        ],
      } as unknown as (typeof s.tasks)[number]);
    });
    const second = fetched();
    await expect(reg.switchToManaged(old.id, second.folder)).rejects.toThrow(
      /1 open task/,
    );
    expect(reg.get(old.id)).toMatchObject({ path: own, managed: false });
    await expect(
      reg.remove(managed.id, { deleteFolder: true, root }),
    ).rejects.toThrow(/open task/);
    expect(existsSync(folder)).toBe(true);
    expect(reg.find(managed.id)).toBeDefined();
  });

  it('the "nothing changed" accept is stored once, and never over what a person accepted', async () => {
    const reg = await registry();
    const repo = await reg.add(makeRepo());
    const commands = { setup: ['make'], run: null, apm: null };
    const stored = await Promise.all([
      reg.acceptUnchanged(repo.id, commands),
      reg.acceptUnchanged(repo.id, commands),
    ]);
    expect(stored.filter(Boolean)).toHaveLength(1);
    await reg.acceptCommands(repo.id, { setup: ['newer'] });
    expect(await reg.acceptUnchanged(repo.id, commands)).toBe(false);
    expect(reg.get(repo.id).acceptedCommands?.setup).toEqual(['newer']);
  });

  it('remembers settings seen on the page, writes only a change, and keeps it through a refresh that runs meanwhile', async () => {
    const reg = await registry();
    const repo = await reg.add(makeRepo());
    // The refresh read the record before the mark: it must not put the old one back.
    const refreshing = reg.refresh(repo.id);
    await reg.setPageSeen(repo.id, ['.env']);
    await refreshing;
    expect(reg.get(repo.id).pageSettingsSeen).toEqual({ copy: ['.env'] });
    await reg.refresh(repo.id);
    expect(reg.get(repo.id).pageSettingsSeen).toEqual({ copy: ['.env'] });
    const before = reg.list();
    await reg.setPageSeen(repo.id, ['.env']);
    await reg.setPageSeen('unknown', ['.env']);
    expect(reg.list()).toBe(before);
    // Another project says nothing of what the old one's page held.
    await reg.setConnection(repo.id, 'c2');
    expect(reg.get(repo.id).pageSettingsSeen).toBeUndefined();
    await reg.setPageSeen(repo.id, []);
    await reg.setPageSeen(repo.id, null);
    expect(reg.get(repo.id)).not.toHaveProperty('pageSettingsSeen');
  });
});
