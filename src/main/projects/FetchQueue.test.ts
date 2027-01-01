import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { FetchItem } from '../../shared/projectFetch';
import type { FetchProgress, FetchResult } from './fetchRepository';
import type { FirstCommitResult } from './firstCommit';
import { FetchQueue, type FetchQueueDeps } from './FetchQueue';
import { RemoteCache } from './remotes';

const scratch: string[] = [];
function tempDir(): string {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-fetchqueue-')),
  );
  scratch.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

const item = (name: string, owner = 'acme'): FetchItem => ({
  identity: `github.com/${owner}/${name}`,
  address: `https://github.com/${owner}/${name}.git`,
  defaultBranch: 'main',
});

type Call = {
  connectionId: string;
  address: string;
  folder: string;
  defaultBranch: string;
  signal: AbortSignal;
  onProgress: (p: FetchProgress) => void;
  finish: (r: FetchResult) => void;
};

/** A fake fetchRepository whose calls wait until the test finishes them; an aborted call ends `cancelled` by itself. */
function setup(over: Partial<FetchQueueDeps> = {}, root = tempDir()) {
  const calls: Call[] = [];
  const registered: {
    folder: string;
    connectionId: string;
    asksFirst?: boolean;
  }[] = [];
  const events: [string, Record<string, string>][] = [];
  const changed: string[] = [];
  const repos: { id: string; path: string; connectionId: string | null }[] = [];
  const remotes = new Map<string, string>();
  const reads: string[] = [];
  const readFake = async (folder: string) => {
    reads.push(folder);
    const url = remotes.get(folder);
    if (url === undefined) throw new Error('no such folder');
    return url;
  };
  const deps: FetchQueueDeps = {
    root,
    file: path.join(root, 'project-fetches.json'),
    fetch: (connectionId, o) =>
      new Promise<FetchResult>((resolve) => {
        const call: Call = { connectionId, ...o, finish: resolve };
        calls.push(call);
        o.signal.addEventListener('abort', () =>
          resolve({
            ok: false,
            reason: 'cancelled',
            message: 'The fetch was cancelled.',
          }),
        );
      }),
    // Tests that make a first commit pass their own.
    firstCommit: async () => {
      throw new Error('This test makes no first commit.');
    },
    // Tests that keep pass their own.
    switchToManaged: async () => {
      throw new Error('This test does not keep.');
    },
    addManaged: async (folder, connectionId, o) => {
      registered.push({
        folder,
        connectionId,
        ...(o?.asksFirst && { asksFirst: true }),
      });
      const repo = {
        id: `repo-${registered.length}`,
        path: folder,
        connectionId,
      };
      repos.push(repo);
      return repo;
    },
    repos: () => repos,
    remoteUrl: readFake,
    registeredRemoteUrl: readFake,
    projectName: (id) => (id === 'gone' ? null : `Project ${id}`),
    changed: (id) => changed.push(id),
    event: (name, props) => events.push([name, props]),
    ...over,
  };
  const queue = new FetchQueue(deps);
  return {
    queue,
    deps,
    calls,
    registered,
    events,
    changed,
    repos,
    remotes,
    reads,
    root,
  };
}

/** Lets the queue's promise chains and file reads run (for what must not happen). */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 20));
};
/** Waits until `check` passes (the queue reads the disk between steps). */
const until = (check: () => void) =>
  vi.waitFor(check, { timeout: 5000, interval: 2 });
const named = (calls: Call[], name: string): Call => {
  const c = calls.find((x) => path.basename(x.folder) === name);
  if (!c) throw new Error(`no fetch of ${name}`);
  return c;
};
const names = (calls: Call[]) =>
  calls.map((c) => path.basename(c.folder)).sort();
const pendingIn = (root: string) => {
  try {
    return (
      JSON.parse(
        readFileSync(path.join(root, 'project-fetches.json'), 'utf8'),
      ) as { pending: { identity: string }[] }
    ).pending.map((p) => p.identity);
  } catch {
    return null;
  }
};

describe('FetchQueue: the first commit', () => {
  type Ask = Parameters<FetchQueueDeps['firstCommit']>[1];
  const making = (result: FirstCommitResult, asked: Ask[] = []) =>
    setup({
      firstCommit: async (_id, o) => {
        asked.push(o);
        return result;
      },
    });

  it('makes it, then downloads the branch it made and registers it', async () => {
    const asked: Ask[] = [];
    const t = making({ ok: true, branch: 'main' }, asked);
    await t.queue.start();
    await t.queue.firstCommit('a', { ...item('one'), defaultBranch: '' });
    await until(() => expect(t.calls).toHaveLength(1));
    expect(asked[0]).toMatchObject({
      address: 'https://github.com/acme/one.git',
      project: 'Project a',
      branch: '',
      folder: t.calls[0].folder,
    });
    expect(t.calls[0].defaultBranch).toBe('main');
    t.calls[0].finish({ ok: true });
    await until(() =>
      expect(t.queue.states('a')).toEqual({
        'github.com/acme/one': { state: 'done', repoId: 'repo-1' },
      }),
    );
    expect(t.events.map(([n, p]) => [n, p.outcome])).toEqual([
      ['project.firstCommit', 'made'],
      ['project.fetch', 'ok'],
    ]);
  });

  it('downloads what somebody else pushed meanwhile', async () => {
    const t = making({ ok: true, branch: null });
    await t.queue.start();
    await t.queue.firstCommit('a', item('one'));
    await until(() => expect(t.calls).toHaveLength(1));
    expect(t.calls[0].defaultBranch).toBe('main');
    expect(t.events[0][1].outcome).toBe('not-empty');
  });

  it('a refusal is what the row says, and nothing is downloaded', async () => {
    const t = making({ ok: false, reason: 'no-first-commit', message: 'No.' });
    await t.queue.start();
    await t.queue.firstCommit('a', item('one'));
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toEqual({
        state: 'failed',
        reason: 'no-first-commit',
        message: 'No.',
      }),
    );
    expect(t.calls).toEqual([]);
  });

  it('says that it makes it, and a restart only downloads', async () => {
    const t = setup({ firstCommit: () => new Promise(() => undefined) });
    await t.queue.start();
    await t.queue.firstCommit('a', item('one'));
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toMatchObject({
        state: 'fetching',
        step: 'first-commit',
      }),
    );
    await until(() =>
      expect(pendingIn(t.root)).toEqual(['github.com/acme/one']),
    );
    const next = setup({}, t.root);
    await next.queue.start();
    await until(() => expect(next.calls).toHaveLength(1));
  });
});

describe('FetchQueue', () => {
  it('projectFolder is the project folder repos/ uses, made on disk', async () => {
    const t = setup();
    await t.queue.start();
    const folder = await t.queue.projectFolder('a');
    expect(folder).toBe(path.join(t.root, 'workspaces', 'project-a'));
    expect(statSync(folder!).isDirectory()).toBe(true);
    await t.queue.fetch('a', [item('one')]);
    await until(() => expect(t.calls).toHaveLength(1));
    expect(t.calls[0].folder).toBe(path.join(folder!, 'repos', 'one'));
    expect(await t.queue.projectFolder('a')).toBe(folder);
    expect(await t.queue.projectFolder('gone')).toBeNull();
  });

  it('keeps the name projectFolder chose, so the next start gives the same folder', async () => {
    const t = setup();
    await t.queue.start();
    const folder = await t.queue.projectFolder('a');
    await until(() =>
      expect(JSON.parse(readFileSync(t.deps.file, 'utf8')).projects).toEqual({
        a: 'project-a',
      }),
    );
    // Restarted: the folder on disk must not make the project another one.
    const again = new FetchQueue(t.deps);
    await again.start();
    expect(await again.projectFolder('a')).toBe(folder);
  });

  it('projectFolderPath names the folder projectFolder will give, writing nothing and fixing no name', async () => {
    const t = setup();
    await t.queue.start();
    const folder = await t.queue.projectFolderPath('a');
    expect(folder).toBe(path.join(t.root, 'workspaces', 'project-a'));
    expect(existsSync(folder!)).toBe(false);
    // Not kept: a folder of that name made meanwhile gives the project another name.
    mkdirSync(folder!, { recursive: true });
    expect(await t.queue.projectFolderPath('a')).not.toBe(folder);
    expect(await t.queue.projectFolder('a')).toBe(
      await t.queue.projectFolderPath('a'),
    );
    expect(await t.queue.projectFolderPath('gone')).toBeNull();
  });

  it('keeps over a restart that a repository asks first, and registers it so', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [{ ...item('one'), asksFirst: true }]);
    await until(() => expect(t.calls).toHaveLength(1));
    await t.queue.stop();
    const again = setup({}, t.root);
    await again.queue.start();
    await until(() => expect(again.calls).toHaveLength(1));
    again.calls[0].finish({ ok: true });
    await until(() =>
      expect(again.registered).toEqual([
        expect.objectContaining({ connectionId: 'a', asksFirst: true }),
      ]),
    );
  });

  it('fetches at most three at once across projects, and starts the next when one ends', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('one'), item('two'), item('three')]);
    await t.queue.fetch('b', [item('four'), item('five')]);
    await until(() => expect(t.calls).toHaveLength(3));
    await settle();
    expect(names(t.calls)).toEqual(['one', 'three', 'two']);
    expect(t.queue.states('b')).toEqual({
      'github.com/acme/four': { state: 'waiting' },
      'github.com/acme/five': { state: 'waiting' },
    });
    const one = t.calls.find((c) => c.folder.endsWith('one'))!;
    one.onProgress({ step: 'receiving', percent: 40 });
    expect(t.queue.states('a')['github.com/acme/one']).toEqual({
      state: 'fetching',
      step: 'receiving',
      percent: 40,
    });
    one.finish({ ok: true });
    await until(() => expect(t.calls).toHaveLength(4));
    expect(t.calls[3].connectionId).toBe('b');
    expect(t.calls[3].folder).toBe(
      path.join(t.root, 'workspaces', 'project-b', 'repos', 'four'),
    );
    expect(t.registered).toEqual([
      {
        folder: path.join(t.root, 'workspaces', 'project-a', 'repos', 'one'),
        connectionId: 'a',
      },
    ]);
    expect(t.queue.states('a')['github.com/acme/one']).toEqual({
      state: 'done',
      repoId: 'repo-1',
    });
    expect(one.address).toBe('https://github.com/acme/one.git');
    expect(one.defaultBranch).toBe('main');
    expect(t.changed).toContain('a');
    expect(t.changed).toContain('b');
    expect(t.events).toContainEqual([
      'project.fetch',
      { outcome: 'ok', duration: '<10s' },
    ]);
  });

  it('cancels one waiting and one running fetch', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);
    await until(() => expect(t.calls).toHaveLength(3));
    t.queue.cancel('a', 'github.com/acme/four');
    t.queue.cancel('a', 'github.com/acme/two');
    expect(named(t.calls, 'two').signal.aborted).toBe(true);
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/two']).toEqual({
        state: 'cancelled',
      }),
    );
    await settle();
    expect(t.queue.states('a')).toEqual({
      'github.com/acme/one': expect.objectContaining({ state: 'fetching' }),
      'github.com/acme/two': { state: 'cancelled' },
      'github.com/acme/three': expect.objectContaining({ state: 'fetching' }),
      'github.com/acme/four': { state: 'cancelled' },
    });
    // The waiting one never starts; the running one's slot is free and nothing else waits.
    expect(t.calls).toHaveLength(3);
    expect(t.registered).toEqual([]);
    expect(t.events).toContainEqual([
      'project.fetch',
      { outcome: 'cancelled', duration: '<10s' },
    ]);
    // Asked again: it is fetched again.
    await t.queue.fetch('a', [item('two')]);
    await until(() => expect(t.calls).toHaveLength(4));
    expect(path.basename(t.calls[3].folder)).toBe('two');
  });

  it('a failure does not stop the others', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);
    await until(() => expect(t.calls).toHaveLength(3));
    named(t.calls, 'one').finish({
      ok: false,
      reason: 'unauthorized',
      message: 'The sign-in cannot read this repository.',
    });
    await until(() => expect(t.calls).toHaveLength(4));
    expect(t.queue.states('a')['github.com/acme/one']).toEqual({
      state: 'failed',
      reason: 'unauthorized',
      message: 'The sign-in cannot read this repository.',
    });
    for (const c of t.calls) c.finish({ ok: true });
    await until(() => expect(t.registered).toHaveLength(3));
    expect(t.registered.map((r) => path.basename(r.folder)).sort()).toEqual([
      'four',
      'three',
      'two',
    ]);
    expect(t.events).toContainEqual([
      'project.fetch',
      { outcome: 'unauthorized', duration: '<10s' },
    ]);
  });

  it('answers done at once for a repository already on this computer, by its remote', async () => {
    const t = setup();
    const own = path.join(t.root, 'own', 'api');
    mkdirSync(own, { recursive: true });
    t.repos.push({ id: 'own-api', path: own, connectionId: 'a' });
    t.remotes.set(own, 'git@github.com:Acme/api.git');
    // A record whose folder is gone is not here.
    const gone = path.join(t.root, 'gone', 'web');
    t.repos.push({ id: 'gone-web', path: gone, connectionId: 'a' });
    t.remotes.set(gone, 'https://github.com/acme/web');
    // Another project's clone, and one added by hand without a project, count too: nothing is cloned twice.
    const other = path.join(t.root, 'other', 'docs');
    mkdirSync(other, { recursive: true });
    t.repos.push({ id: 'other-docs', path: other, connectionId: 'b' });
    t.remotes.set(other, 'https://github.com/acme/docs');
    const byHand = path.join(t.root, 'mine', 'site');
    mkdirSync(byHand, { recursive: true });
    t.repos.push({ id: 'my-site', path: byHand, connectionId: null });
    t.remotes.set(byHand, 'https://github.com/acme/site');
    await t.queue.start();
    await t.queue.fetch('a', [
      item('api'),
      item('web'),
      item('docs'),
      item('site'),
    ]);
    expect(t.queue.states('a')).toEqual({
      'github.com/acme/api': { state: 'done', repoId: 'own-api' },
      'github.com/acme/web': expect.objectContaining({}),
      'github.com/acme/docs': {
        state: 'done',
        repoId: 'other-docs',
        note: 'It is already on this computer.',
      },
      'github.com/acme/site': {
        state: 'done',
        repoId: 'my-site',
        note: 'It is already on this computer.',
      },
    });
    await until(() => expect(t.calls).toHaveLength(1));
    expect(names(t.calls)).toEqual(['web']);
    // Not linked to this project.
    expect(t.registered).toEqual([]);
  });

  it('a second ask for the same repository joins the first; one identity is fetched once at a time across projects', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('api'), item('api')]);
    await t.queue.fetch('a', [item('api')]);
    await t.queue.fetch('b', [item('api')]);
    await until(() => expect(t.calls).toHaveLength(1));
    expect(t.queue.states('b')['github.com/acme/api']).toEqual({
      state: 'waiting',
    });
    t.calls[0].finish({ ok: true });
    await until(() => expect(t.calls).toHaveLength(2));
    expect(t.calls[1].connectionId).toBe('b');
  });

  it('two repositories of one name from different owners get distinct folders', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('api', 'acme'), item('api', 'other')]);
    await until(() => expect(t.calls).toHaveLength(2));
    expect(names(t.calls)).toEqual(['api', 'other-api']);
  });

  it('keeps the project folder of a connection when the project is renamed', async () => {
    let name = 'First name';
    const t = setup({ projectName: () => name });
    await t.queue.start();
    await t.queue.fetch('a', [item('one')]);
    name = 'Second name';
    await t.queue.fetch('a', [item('two')]);
    await until(() => expect(t.calls).toHaveLength(2));
    expect(t.calls.map((c) => c.folder).sort()).toEqual([
      path.join(t.root, 'workspaces', 'first-name', 'repos', 'one'),
      path.join(t.root, 'workspaces', 'first-name', 'repos', 'two'),
    ]);
    // Another connection with the same name gets its own folder.
    name = 'First name';
    await t.queue.fetch('b', [item('three')]);
    await until(() => expect(t.calls).toHaveLength(3));
    expect(named(t.calls, 'three').folder).toBe(
      path.join(t.root, 'workspaces', 'first-name-2', 'repos', 'three'),
    );
  });

  it('refuses an address that does not fit its identity, a branch that is not one, and a project that is gone', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [
      { ...item('api'), address: 'https://github.com/acme/other.git' },
      { ...item('web'), defaultBranch: '--upload-pack=evil' },
    ]);
    await t.queue.fetch('gone', [item('docs')]);
    await settle();
    expect(t.calls).toHaveLength(0);
    expect(t.queue.states('a')['github.com/acme/api']).toMatchObject({
      state: 'failed',
      reason: 'failed',
    });
    expect(t.queue.states('a')['github.com/acme/web']).toMatchObject({
      state: 'failed',
    });
    expect(t.queue.states('gone')['github.com/acme/docs']).toMatchObject({
      state: 'failed',
    });
  });

  it('the list survives a restart: what was not finished is fetched again into the same folder', async () => {
    const root = tempDir();
    const first = setup({}, root);
    await first.queue.start();
    await first.queue.fetch('a', [
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);
    await until(() => expect(first.calls).toHaveLength(3));
    named(first.calls, 'one').finish({ ok: true });
    await until(() => expect(first.calls).toHaveLength(4));
    await until(() =>
      expect(pendingIn(root)).toEqual([
        'github.com/acme/two',
        'github.com/acme/three',
        'github.com/acme/four',
      ]),
    );
    // The app quits: the running fetches are stopped and stay on the list.
    await first.queue.stop();
    expect(pendingIn(root)).toHaveLength(3);

    const second = setup({}, root);
    await second.queue.start();
    await until(() => expect(second.calls).toHaveLength(3));
    expect(second.calls.map((c) => c.folder).sort()).toEqual(
      first.calls
        .filter((c) => !c.folder.endsWith('one'))
        .map((c) => c.folder)
        .sort(),
    );
    expect(second.queue.states('a')['github.com/acme/four']).toMatchObject({
      state: 'fetching',
    });
    for (const c of second.calls) c.finish({ ok: true });
    await until(() => expect(pendingIn(root)).toEqual([]));
    await second.queue.stop();
    const after = JSON.parse(
      readFileSync(path.join(root, 'project-fetches.json'), 'utf8'),
    ) as { projects: Record<string, string> };
    expect(after.projects).toEqual({ a: 'project-a' });
  });

  it('at launch reads each registered folder’s remote once for every connection, through the remote cache', async () => {
    const root = tempDir();
    const first = setup({}, root);
    await first.queue.start();
    await first.queue.fetch('a', [item('one')]);
    await first.queue.fetch('b', [item('two')]);
    await until(() => expect(first.calls).toHaveLength(2));
    await first.queue.stop();

    /** Three registered folders, and the list holds fetches of two connections. */
    const launch = (cached: boolean) => {
      const t = setup({}, root);
      if (cached)
        t.deps.registeredRemoteUrl = new RemoteCache(
          t.deps.remoteUrl,
        ).remoteUrl;
      for (const name of ['api', 'web', 'docs']) {
        const folder = path.join(root, 'own', name);
        // A clone as the cache sees it: a git settings file to stat.
        mkdirSync(path.join(folder, '.git'), { recursive: true });
        writeFileSync(path.join(folder, '.git', 'config'), '[core]\n');
        t.repos.push({ id: name, path: folder, connectionId: 'a' });
        t.remotes.set(folder, `https://github.com/acme/${name}`);
      }
      return t;
    };
    // Without the cache each connection's turn read every folder again: six git processes.
    const before = launch(false);
    await before.queue.start();
    expect(before.reads).toHaveLength(6);
    await until(() => expect(before.calls).toHaveLength(2));
    await before.queue.stop();
    // With it, one per folder.
    const after = launch(true);
    await after.queue.start();
    expect(after.reads).toHaveLength(3);
    await until(() => expect(after.calls).toHaveLength(2));
    await after.queue.stop();
  });

  it('registers a folder a fetch completed before the app quit, instead of fetching it again', async () => {
    const root = tempDir();
    const first = setup({}, root);
    await first.queue.start();
    await first.queue.fetch('a', [item('one')]);
    await until(() => expect(first.calls).toHaveLength(1));
    await first.queue.stop();
    // The rename happened, the registration did not.
    const folder = first.calls[0].folder;
    mkdirSync(folder, { recursive: true });

    const second = setup({}, root);
    second.remotes.set(folder, 'https://github.com/acme/one.git');
    await second.queue.start();
    await until(() => expect(second.registered).toHaveLength(1));
    expect(second.calls).toHaveLength(0);
    expect(second.registered).toEqual([{ folder, connectionId: 'a' }]);
    expect(second.queue.states('a')['github.com/acme/one']).toEqual({
      state: 'done',
      repoId: 'repo-1',
    });
  });

  it('a registration that fails is a failed fetch', async () => {
    const t = setup({
      addManaged: async () => {
        throw new Error('one is already registered');
      },
    });
    await t.queue.start();
    await t.queue.fetch('a', [item('one')]);
    await until(() => expect(t.calls).toHaveLength(1));
    t.calls[0].finish({ ok: true });
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toEqual({
        state: 'failed',
        reason: 'failed',
        message: 'one is already registered',
      }),
    );
  });

  it('adopts a folder a fetch completed but could not register, when it is asked again', async () => {
    let refuse = true;
    const t = setup();
    t.deps.addManaged = async (folder, connectionId) => {
      if (refuse) throw new Error('could not register');
      t.registered.push({ folder, connectionId });
      return { id: 'adopted' };
    };
    await t.queue.start();
    await t.queue.fetch('a', [item('one')]);
    await until(() => expect(t.calls).toHaveLength(1));
    const folder = t.calls[0].folder;
    mkdirSync(folder, { recursive: true });
    t.remotes.set(folder, 'https://github.com/acme/one.git');
    t.calls[0].finish({ ok: true });
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toMatchObject({
        state: 'failed',
      }),
    );
    refuse = false;
    await t.queue.fetch('a', [item('one')]);
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toEqual({
        state: 'done',
        repoId: 'adopted',
      }),
    );
    expect(t.calls).toHaveLength(1);
    expect(t.registered).toEqual([{ folder, connectionId: 'a' }]);
  });

  it('a name used by another folder or by a worktree root is taken', async () => {
    const t = setup();
    await t.queue.start();
    // The project's folder is chosen with its first fetch.
    await t.queue.fetch('a', [item('first')]);
    const repos = path.join(t.root, 'workspaces', 'project-a', 'repos');
    mkdirSync(path.join(repos, 'api.worktrees'), { recursive: true });
    mkdirSync(path.join(repos, 'web'), { recursive: true });
    t.remotes.set(path.join(repos, 'web'), 'https://github.com/someone/web');
    await t.queue.fetch('a', [item('api'), item('web')]);
    await until(() => expect(t.calls).toHaveLength(3));
    expect(names(t.calls)).toEqual(['acme-api', 'acme-web', 'first']);
  });

  it('a name whose local files another repository left is taken, so they never go to this one', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('first')]);
    mkdirSync(path.join(t.root, 'workspaces', 'project-a', 'local', 'api'), {
      recursive: true,
    });
    await t.queue.fetch('a', [item('api')]);
    await until(() => expect(t.calls).toHaveLength(2));
    expect(names(t.calls)).toEqual(['acme-api', 'first']);
  });

  it('keeps the note of a fetch that says how it went', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('one')]);
    await until(() => expect(t.calls).toHaveLength(1));
    t.calls[0].finish({
      ok: true,
      note: 'Fetched on its default branch.',
    } as FetchResult);
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toEqual({
        state: 'done',
        repoId: 'repo-1',
        note: 'Fetched on its default branch.',
      }),
    );
  });

  it('a retry after another repository took the freed folder name picks the next name', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [item('api', 'acme')]);
    await until(() => expect(t.calls).toHaveLength(1));
    t.queue.cancel('a', 'github.com/acme/api');
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/api']).toEqual({
        state: 'cancelled',
      }),
    );
    await t.queue.fetch('a', [item('api', 'other')]);
    await until(() => expect(t.calls).toHaveLength(2));
    const taken = t.calls[1].folder;
    expect(path.basename(taken)).toBe('api');
    mkdirSync(taken, { recursive: true });
    t.remotes.set(taken, 'https://github.com/other/api');
    t.calls[1].finish({ ok: true });
    await until(() => expect(t.registered).toHaveLength(1));
    await t.queue.fetch('a', [item('api', 'acme')]);
    await until(() => expect(t.calls).toHaveLength(3));
    expect(path.basename(t.calls[2].folder)).toBe('acme-api');
  });

  it('a folder that took a waiting fetch’s name meanwhile gives it another name, and is left alone', async () => {
    const t = setup();
    await t.queue.start();
    await t.queue.fetch('a', [
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);
    await until(() => expect(t.calls).toHaveLength(3));
    const repos = path.join(t.root, 'workspaces', 'project-a', 'repos');
    const inTheWay = path.join(repos, 'four');
    mkdirSync(path.join(inTheWay, 'mine'), { recursive: true });
    t.remotes.set(inTheWay, 'https://github.com/someone/four.git');
    named(t.calls, 'one').finish({ ok: false, reason: 'failed', message: 'x' });
    await until(() => expect(t.calls).toHaveLength(4));
    expect(path.basename(t.calls[3].folder)).toBe('acme-four');
    expect(existsSync(path.join(inTheWay, 'mine'))).toBe(true);
  });

  it('removes the temporary folders a quit left, at start, never a registered folder or another name', async () => {
    const root = tempDir();
    const repos = path.join(root, 'workspaces', 'project-a', 'repos');
    const left = path.join(repos, 'api.fetching-0123abcd');
    const registered = path.join(repos, 'web.fetching-89abcdef');
    const other = path.join(repos, 'docs.fetching-later');
    const plain = path.join(repos, 'site');
    for (const f of [left, registered, other, plain])
      mkdirSync(path.join(f, 'x'), { recursive: true });
    const t = setup({}, root);
    t.repos.push({ id: 'odd', path: registered, connectionId: 'a' });
    await t.queue.start();
    expect(existsSync(left)).toBe(false);
    for (const f of [registered, other, plain])
      expect(existsSync(f), f).toBe(true);
  });

  it('a clone kept under the old project folder is found again by its address after the connection is added again', async () => {
    const t = setup();
    // Removing the connection unlinked its repositories; the clone stays in the old project's folder.
    const old = path.join(t.root, 'workspaces', 'project-a', 'repos', 'api');
    mkdirSync(old, { recursive: true });
    t.repos.push({ id: 'api', path: old, connectionId: null });
    t.remotes.set(old, 'https://github.com/acme/api.git');
    await t.queue.start();
    await t.queue.fetch('a2', [item('api')]);
    expect(t.queue.states('a2')['github.com/acme/api']).toEqual({
      state: 'done',
      repoId: 'api',
      note: 'It is already on this computer.',
    });
    await settle();
    expect(t.calls).toHaveLength(0);
  });

  it('a removed connection: waiting fetches go, running ones stop, nothing is registered, the list forgets it', async () => {
    let connected = true;
    const t = setup({
      projectName: (id) => (id === 'a' && !connected ? null : `Project ${id}`),
    });
    await t.queue.start();
    await t.queue.fetch('a', [
      item('one'),
      item('two'),
      item('three'),
      item('four'),
    ]);
    await t.queue.fetch('b', [item('five')]);
    await until(() => expect(t.calls).toHaveLength(3));
    connected = false;
    t.queue.forget('a');
    for (const c of t.calls) expect(c.signal.aborted).toBe(true);
    expect(t.queue.states('a')).toEqual({});
    await until(() => expect(t.calls).toHaveLength(4));
    expect(t.calls[3].connectionId).toBe('b');
    await until(() =>
      expect(pendingIn(t.root)).toEqual(['github.com/acme/five']),
    );
    const saved = JSON.parse(
      readFileSync(path.join(t.root, 'project-fetches.json'), 'utf8'),
    ) as { projects: Record<string, string> };
    expect(saved.projects).toEqual({ b: 'project-b' });
    expect(t.registered).toEqual([]);
    // Asked again while gone: refused.
    await t.queue.fetch('a', [item('one')]);
    expect(t.queue.states('a')['github.com/acme/one']).toMatchObject({
      state: 'failed',
    });
  });

  it('never registers against a connection removed while git finished, and never takes up a removed one after a restart', async () => {
    let connected = true;
    const root = tempDir();
    const t = setup(
      { projectName: (id) => (connected ? `Project ${id}` : null) },
      root,
    );
    await t.queue.start();
    await t.queue.fetch('a', [item('one'), item('two')]);
    await until(() => expect(t.calls).toHaveLength(2));
    connected = false;
    // The clone is complete on disk (the fake fetch makes no folder, so the test does).
    const done = named(t.calls, 'one').folder;
    mkdirSync(path.join(done, '.git'), { recursive: true });
    named(t.calls, 'one').finish({ ok: true });
    await until(() =>
      expect(t.queue.states('a')['github.com/acme/one']).toMatchObject({
        state: 'failed',
        message: 'The project is no longer connected on this computer.',
      }),
    );
    expect(t.registered).toEqual([]);
    // Nothing would ever find it again: it is removed.
    await until(() => expect(existsSync(done)).toBe(false));
    await t.queue.stop();
    // `two` was still on the list when the app quit; its connection is gone at the next start.
    const again = setup({ projectName: () => null }, root);
    await again.queue.start();
    await settle();
    expect(again.calls).toHaveLength(0);
    expect(again.queue.states('a')['github.com/acme/two']).toMatchObject({
      state: 'failed',
    });
  });

  describe('keep (Let Shellie keep it)', () => {
    /** The person's own clone of acme/api, registered as `old` on connection `a`. */
    function own(t: ReturnType<typeof setup>) {
      const folder = path.join(t.root, 'own', 'api');
      mkdirSync(folder, { recursive: true });
      t.repos.push({ id: 'old', path: folder, connectionId: 'a' });
      t.remotes.set(folder, 'https://github.com/acme/api.git');
      return folder;
    }

    it('fetches a copy although the repository is here, then switches the record to it', async () => {
      const switched: [string, string][] = [];
      const t = setup({
        switchToManaged: async (id, folder) => {
          switched.push([id, folder]);
          return { id, oldPath: path.join('/somewhere', 'api') };
        },
      });
      own(t);
      await t.queue.start();
      await t.queue.keep('a', item('api'), 'old');
      await until(() => expect(t.calls).toHaveLength(1));
      expect(t.calls[0].folder).toBe(
        path.join(t.root, 'workspaces', 'project-a', 'repos', 'api'),
      );
      // The list is written after the ask, one write after the other: waited for, as a loaded machine is slow.
      await until(() =>
        expect(pendingIn(t.root)).toEqual(['github.com/acme/api']),
      );
      t.calls[0].finish({ ok: true });
      await until(() =>
        expect(t.queue.states('a')['github.com/acme/api']).toMatchObject({
          state: 'done',
        }),
      );
      expect(switched).toEqual([['old', t.calls[0].folder]]);
      expect(t.registered).toEqual([]);
      expect(t.queue.states('a')['github.com/acme/api']).toEqual({
        state: 'done',
        repoId: 'old',
      });
      // A plain fetch of it afterwards is already here.
      await t.queue.fetch('a', [item('api')]);
      expect(t.calls).toHaveLength(1);
    });

    it('a switch that is refused ends failed, registers nothing, and the copy is adopted when asked again', async () => {
      let refuse = true;
      const t = setup({
        switchToManaged: async (id) => {
          if (refuse) throw new Error('api has 1 open task. Finish it first.');
          return { id, oldPath: '/x/api' };
        },
      });
      const folder = own(t);
      await t.queue.start();
      await t.queue.keep('a', item('api'), 'old');
      await until(() => expect(t.calls).toHaveLength(1));
      const copy = t.calls[0].folder;
      t.calls[0].finish({ ok: true });
      await until(() =>
        expect(t.queue.states('a')['github.com/acme/api']).toEqual({
          state: 'failed',
          reason: 'failed',
          message: 'api has 1 open task. Finish it first.',
        }),
      );
      expect(t.events.at(-1)).toEqual([
        'project.fetch',
        expect.objectContaining({ outcome: 'not-registered' }),
      ]);
      // The copy is on disk now (the fake fetch makes no folder, so the test does).
      mkdirSync(copy, { recursive: true });
      t.remotes.set(copy, 'https://github.com/acme/api.git');
      refuse = false;
      await t.queue.keep('a', item('api'), 'old');
      await until(() =>
        expect(t.queue.states('a')['github.com/acme/api']).toMatchObject({
          state: 'done',
          repoId: 'old',
        }),
      );
      expect(t.calls).toHaveLength(1);
      expect(folder).toBeTruthy();
    });

    it('says a keep of the repository runs while it waits or runs, and not after', async () => {
      const t = setup({
        switchToManaged: async (id) => ({ id, oldPath: '/x/api' }),
      });
      own(t);
      await t.queue.start();
      expect(t.queue.keeping('old')).toBe(false);
      await t.queue.keep('a', item('api'), 'old');
      expect(t.queue.keeping('old')).toBe(true);
      await until(() => expect(t.calls).toHaveLength(1));
      expect(t.queue.keeping('old')).toBe(true);
      expect(t.queue.keeping('other')).toBe(false);
      t.calls[0].finish({ ok: true });
      await until(() => expect(t.queue.keeping('old')).toBe(false));
    });

    it('refuses a keep while a fetch of the same repository waits or runs', async () => {
      const t = setup();
      await t.queue.start();
      await t.queue.fetch('a', [item('api')]);
      await until(() => expect(t.calls).toHaveLength(1));
      own(t);
      await expect(t.queue.keep('a', item('api'), 'old')).rejects.toThrow(
        /already fetching/,
      );
    });

    it('a pending keep whose record already uses the copy is done, not fetched again', async () => {
      const root = tempDir();
      const first = setup({}, root);
      own(first);
      await first.queue.start();
      await first.queue.keep('a', item('api'), 'old');
      await until(() => expect(first.calls).toHaveLength(1));
      const copy = first.calls[0].folder;
      await first.queue.stop();
      // The switch landed, the list was not saved: the record now has the copy.
      const second = setup({}, root);
      mkdirSync(copy, { recursive: true });
      second.repos.push({ id: 'old', path: copy, connectionId: 'a' });
      await second.queue.start();
      await settle();
      expect(second.calls).toEqual([]);
      expect(second.queue.states('a')['github.com/acme/api']).toEqual({
        state: 'done',
        repoId: 'old',
      });
    });

    it('survives a restart as a keep', async () => {
      const root = tempDir();
      const first = setup({}, root);
      own(first);
      await first.queue.start();
      await first.queue.keep('a', item('api'), 'old');
      await until(() => expect(first.calls).toHaveLength(1));
      await first.queue.stop();
      const switched: string[] = [];
      const second = setup(
        {
          switchToManaged: async (id) => {
            switched.push(id);
            return { id, oldPath: '/x/api' };
          },
        },
        root,
      );
      own(second);
      await second.queue.start();
      await until(() => expect(second.calls).toHaveLength(1));
      second.calls[0].finish({ ok: true });
      await until(() => expect(switched).toEqual(['old']));
    });
  });
});
