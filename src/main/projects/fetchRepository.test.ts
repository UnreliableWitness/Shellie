import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  addOrigin,
  cleanupTempRepos,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { GitAbortedError, GitClient, GitError } from '../services/GitClient';
import type { GitAuth } from '../services/gitAuth';
import {
  fetchRepository,
  type FetchDeps,
  type FetchProgress,
} from './fetchRepository';

const scratch: string[] = [];
function tempDir(): string {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-fetch-')),
  );
  scratch.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  cleanupTempRepos();
});

// The fetch runs with the same clean git settings as the helpers here: a Windows runner's own `core.autocrlf` would
// check files out with CRLF, which the helpers then read as changed.
const noAuth: GitAuth = async () => ({
  env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  connectionId: null,
});
const deps = (over: Partial<FetchDeps> = {}): FetchDeps => ({
  git: new GitClient(),
  auth: noAuth,
  ...over,
});

/** The project's repos folder in a fresh data folder, and the final folder of one repository in it. */
function target(name = 'api'): { repos: string; folder: string } {
  const repos = path.join(tempDir(), 'workspaces', 'webshop', 'repos');
  return { repos, folder: path.join(repos, name) };
}

const leftovers = (repos: string) =>
  existsSync(repos)
    ? readdirSync(repos).filter((n) => n.includes('.fetching-'))
    : [];

/** A bare remote whose `main` has a file. */
function remote(): string {
  const repo = makeRepo('source');
  writeFileSync(path.join(repo, 'app.txt'), 'hello\n');
  git(repo, 'add', 'app.txt');
  git(repo, 'commit', '-q', '-m', 'app');
  return addOrigin(repo);
}

describe('fetchRepository', () => {
  it('clones into the folder with its files, the address as its remote and long paths on', async () => {
    const bare = remote();
    const { repos, folder } = target();
    const progress: FetchProgress[] = [];
    const r = await fetchRepository(deps(), {
      address: bare,
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    expect(r).toEqual({ ok: true });
    expect(existsSync(path.join(folder, 'app.txt'))).toBe(true);
    expect(git(folder, 'remote', 'get-url', 'origin').trim()).toBe(bare);
    expect(git(folder, 'config', 'core.longpaths').trim()).toBe('true');
    expect(git(folder, 'branch', '--show-current').trim()).toBe('main');
    expect(progress[0]).toEqual({ step: 'connecting', percent: null });
    expect(leftovers(repos)).toEqual([]);
    // Shellie writes nothing into the repository.
    expect(git(folder, 'status', '--porcelain').trim()).toBe('');
  });

  it('checks out a file deeper than Windows’ 260 characters, with long paths on', async () => {
    // The source has the deep file only in git (never written there), so making it needs no long paths.
    const repo = makeRepo('deep');
    writeFileSync(path.join(repo, 'blob.txt'), 'deep\n');
    const sha = git(repo, 'hash-object', '-w', 'blob.txt').trim();
    const deep = [
      ...Array.from({ length: 12 }, (_, i) => `segment-${i}-of-a-deep-tree`),
      'file.txt',
    ].join('/');
    expect(deep.length).toBeGreaterThan(300);
    git(repo, 'update-index', '--add', '--cacheinfo', `100644,${sha},${deep}`);
    git(repo, 'commit', '-q', '-m', 'deep');
    const bare = addOrigin(repo);
    const { folder } = target();
    const r = await fetchRepository(deps(), {
      address: bare,
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toEqual({ ok: true });
    const file = path.join(folder, ...deep.split('/'));
    expect(file.length).toBeGreaterThan(260);
    expect(readFileSync(file, 'utf8')).toBe('deep\n');
  });

  it('reports receiving with percentages over a real transport, never going back', async () => {
    const repo = makeRepo('big');
    for (let i = 0; i < 40; i++)
      writeFileSync(
        path.join(repo, `f${i}.txt`),
        randomBytes(4000).toString('hex'),
      );
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'files');
    const bare = addOrigin(repo);
    const { folder } = target();
    const progress: FetchProgress[] = [];
    const r = await fetchRepository(deps(), {
      address: pathToFileURL(bare).href,
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    expect(r).toEqual({ ok: true });
    // A fetch that worked always ends with the last step at 100, whatever git printed last.
    expect(progress.at(-1)).toEqual({ step: 'checking-out', percent: 100 });
    // Each step's percentages only go up, and the steps come in order.
    const order = ['connecting', 'receiving', 'checking-out'];
    for (let i = 1; i < progress.length; i++) {
      const [a, b] = [progress[i - 1], progress[i]];
      expect(order.indexOf(b.step)).toBeGreaterThanOrEqual(
        order.indexOf(a.step),
      );
      if (a.step === b.step)
        expect(b.percent ?? 0).toBeGreaterThan(a.percent ?? 0);
    }
  });

  it('a fetch that worked ends at 100 even when git printed no progress', async () => {
    const fake = {
      run: async (
        _cwd: string,
        args: string[],
        opts: { onStderr?: (t: string) => void } = {},
      ) => {
        opts.onStderr?.(
          'Receiving objects:  40% (4/10)\rReceiving objects:  30% (3/10)\r',
        );
        mkdirSync(args.at(-1) as string, { recursive: true });
        return '';
      },
    } as unknown as GitClient;
    const progress: FetchProgress[] = [];
    const r = await fetchRepository(deps({ git: fake }), {
      address: 'https://github.com/contoso/api.git',
      folder: target().folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    expect(r).toEqual({ ok: true });
    expect(progress).toEqual([
      { step: 'connecting', percent: null },
      { step: 'receiving', percent: 32 },
      { step: 'checking-out', percent: 100 },
    ]);
  });

  it('says how many megabytes came in, and keeps the last of them', async () => {
    const fake = {
      run: async (
        _cwd: string,
        args: string[],
        opts: { onStderr?: (t: string) => void } = {},
      ) => {
        opts.onStderr?.(
          'Receiving objects:  10% (1/10), 612.00 KiB | 1.1 MiB/s\r' +
            'Receiving objects:  40% (4/10), 34.26 MiB | 5.10 MiB/s\r' +
            'Receiving objects: 100% (10/10), 1.50 GiB | 5.10 MiB/s, done.\n' +
            'Resolving deltas:  50% (5/10)\r',
        );
        mkdirSync(args.at(-1) as string, { recursive: true });
        return '';
      },
    } as unknown as GitClient;
    const progress: FetchProgress[] = [];
    await fetchRepository(deps({ git: fake }), {
      address: 'https://github.com/contoso/api.git',
      folder: target().folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    expect(progress.map((p) => p.megabytes)).toEqual([
      undefined,
      1,
      34,
      1536,
      1536,
      1536,
    ]);
  });

  it('cancelled during the fetch leaves no folder and can be tried again', async () => {
    const repo = makeRepo('large');
    for (let i = 0; i < 300; i++)
      writeFileSync(
        path.join(repo, `f${i}.txt`),
        randomBytes(20_000).toString('base64'),
      );
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'files');
    const bare = addOrigin(repo);
    const address = pathToFileURL(bare).href;
    const { repos, folder } = target();
    const stop = new AbortController();
    let tempAtAbort: string[] = [];
    const r = await fetchRepository(deps(), {
      address,
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: stop.signal,
      onProgress: (p) => {
        if (p.step !== 'receiving' || stop.signal.aborted) return;
        tempAtAbort = leftovers(repos);
        stop.abort();
      },
    });
    expect(r).toMatchObject({ ok: false, reason: 'cancelled' });
    // Git was stopped while it wrote the temporary folder.
    expect(tempAtAbort).toHaveLength(1);
    expect(existsSync(folder)).toBe(false);
    expect(leftovers(repos)).toEqual([]);

    const again = await fetchRepository(deps(), {
      address,
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(again).toEqual({ ok: true });
    expect(existsSync(path.join(folder, 'f299.txt'))).toBe(true);
  });

  it('a signal already stopped never starts git', async () => {
    const { folder } = target();
    const stop = new AbortController();
    stop.abort();
    const r = await fetchRepository(deps(), {
      address: remote(),
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: stop.signal,
      onProgress: () => undefined,
    });
    expect(r).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(existsSync(folder)).toBe(false);
  });

  it('a remote that does not exist is not found, and leaves nothing', async () => {
    const { repos, folder } = target();
    const r = await fetchRepository(deps(), {
      address: path.join(tempDir(), 'missing.git'),
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toMatchObject({ ok: false, reason: 'not-found' });
    expect(existsSync(folder)).toBe(false);
    expect(leftovers(repos)).toEqual([]);
  });

  it("a branch the remote does not have: the remote's own default branch, with a note", async () => {
    const bare = remote();
    const { repos, folder } = target();
    const r = await fetchRepository(deps(), {
      address: bare,
      allowLocal: true,
      folder,
      defaultBranch: 'trunk',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toEqual({
      ok: true,
      note: 'The page names the branch trunk, which this repository does not have. Shellie used main.',
    });
    expect(git(folder, 'branch', '--show-current').trim()).toBe('main');
    expect(existsSync(path.join(folder, 'app.txt'))).toBe(true);
    expect(leftovers(repos)).toEqual([]);
  });

  it.each(['trunk', ''])(
    'says a repository without a commit is empty and leaves nothing (branch "%s")',
    async (defaultBranch) => {
      const empty = path.join(tempDir(), 'kwito.git');
      git(
        path.dirname(empty),
        'init',
        '-q',
        '--bare',
        '-b',
        'main',
        'kwito.git',
      );
      const { repos, folder } = target();
      const r = await fetchRepository(deps(), {
        address: empty,
        allowLocal: true,
        folder,
        defaultBranch,
        signal: new AbortController().signal,
        onProgress: () => undefined,
      });
      expect(r).toEqual({
        ok: false,
        reason: 'empty',
        message: 'kwito is empty. Push a first commit, then try again.',
      });
      expect(existsSync(folder)).toBe(false);
      expect(leftovers(repos)).toEqual([]);
    },
  );

  it('removes a temporary folder an earlier run left, then fetches', async () => {
    const bare = remote();
    const { repos, folder } = target();
    const old = `${folder}.fetching-0a1b2c3d`;
    mkdirSync(path.join(old, '.git'), { recursive: true });
    writeFileSync(path.join(old, 'half.txt'), 'half');
    // Another repository's temporary folder is not this fetch's to remove.
    const other = path.join(repos, 'web.fetching-12345678');
    mkdirSync(other);
    // Only the exact temporary name of this folder: not another shape, and never a registered repository.
    const odd = [
      path.join(repos, 'api.fetching-notahex1'),
      path.join(repos, 'api.fetching-0a1b2c3d-x'),
      path.join(repos, 'api.fetching-0a1b2c3'),
    ];
    for (const f of odd) mkdirSync(f);
    const registered = path.join(repos, 'api.fetching-deadbeef');
    mkdirSync(registered);
    const r = await fetchRepository(
      deps({ isRegistered: (f) => f === registered }),
      {
        address: bare,
        allowLocal: true,
        folder,
        defaultBranch: 'main',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      },
    );
    expect(r).toEqual({ ok: true });
    expect(existsSync(old)).toBe(false);
    expect(existsSync(other)).toBe(true);
    for (const f of odd) expect(existsSync(f), f).toBe(true);
    expect(existsSync(registered)).toBe(true);
    expect(existsSync(path.join(folder, 'app.txt'))).toBe(true);
  });

  it('refuses a folder that is already there and leaves it alone', async () => {
    const { folder } = target();
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'mine.txt'), 'mine');
    const r = await fetchRepository(deps(), {
      address: remote(),
      allowLocal: true,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toMatchObject({ ok: false, reason: 'failed' });
    expect(existsSync(path.join(folder, 'mine.txt'))).toBe(true);
  });

  it('passes the sign-in through the environment and runs git without prompts', async () => {
    const calls: { args: string[]; env?: Record<string, string> }[] = [];
    const fake = {
      run: async (
        _cwd: string,
        args: string[],
        opts: { env?: Record<string, string> } = {},
      ) => {
        calls.push({ args, env: opts.env });
        mkdirSync(args.at(-1) as string, { recursive: true });
        return '';
      },
    } as unknown as GitClient;
    const auth: GitAuth = async ({ url }) => ({
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `http.${url}.extraHeader`,
      },
      connectionId: 'c1',
    });
    const { folder } = target();
    const address = 'https://github.com/contoso/api.git';
    const r = await fetchRepository(deps({ git: fake, auth }), {
      address,
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toEqual({ ok: true });
    const { args, env } = calls[0];
    expect(args).toContain('--progress');
    expect(args).toContain('core.longpaths=true');
    expect(args.slice(-2, -1)).toEqual([address]);
    expect(args.join(' ')).not.toMatch(/extraHeader|Authorization/);
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '1',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      GCM_INTERACTIVE: 'never',
    });
  });

  it('gives up when no progress came for the stall time, and removes the half folder', async () => {
    const fake = {
      run: (
        _cwd: string,
        args: string[],
        opts: { signal?: AbortSignal } = {},
      ) =>
        new Promise<string>((_resolve, reject) => {
          mkdirSync(path.join(args.at(-1) as string, '.git'), {
            recursive: true,
          });
          opts.signal?.addEventListener('abort', () =>
            reject(new GitAbortedError('stopped')),
          );
        }),
    } as unknown as GitClient;
    const { repos, folder } = target();
    const r = await fetchRepository(deps({ git: fake, stallMs: 30 }), {
      address: 'https://github.com/contoso/api.git',
      folder,
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(r).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(existsSync(folder)).toBe(false);
    expect(leftovers(repos)).toEqual([]);
  });

  it('says why in plain words, never with a token or a password', async () => {
    const failing = (stderr: string) =>
      ({
        run: async () => {
          throw new GitError(['clone'], stderr, 128);
        },
      }) as unknown as GitClient;
    const token = `ghp_${'a1'.repeat(20)}`;
    const cases: [string, string][] = [
      [
        `fatal: Authentication failed for 'https://x:${token}@github.com/contoso/api.git/'`,
        'unauthorized',
      ],
      [
        "remote: Repository not found.\nfatal: repository 'https://github.com/contoso/api.git/' not found",
        'not-found',
      ],
      [
        "fatal: unable to access 'https://github.com/contoso/api.git/': Could not resolve host: github.com",
        'unreachable',
      ],
      [
        'fatal: write error: No space left on device\nfatal: index-pack failed',
        'no-room',
      ],
      [
        'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
        'unauthorized',
      ],
      [
        'Host key verification failed.\nfatal: Could not read from remote repository.',
        'unauthorized',
      ],
      ['/bin/sh: ssh: command not found', 'failed'],
      [
        `warning: odd\nfatal: something odd at https://user:s3cretpassw0rd@git.example.com/a.git with ${token}`,
        'failed',
      ],
    ];
    for (const [stderr, reason] of cases) {
      const r = await fetchRepository(deps({ git: failing(stderr) }), {
        address: 'https://github.com/contoso/api.git',
        folder: target().folder,
        defaultBranch: 'main',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      });
      expect(r).toMatchObject({ ok: false, reason });
      const message = r.ok ? '' : r.message;
      expect(message).not.toContain(token);
      expect(message).not.toContain('s3cretpassw0rd');
      expect(message).not.toMatch(/—/);
      expect(message.length).toBeGreaterThan(0);
      if (stderr.includes('something odd'))
        expect(message).toContain('something odd');
    }
  });

  it('names the host for an ssh key refused and for a host key it does not know', async () => {
    const failing = (stderr: string) =>
      ({
        run: async () => {
          throw new GitError(['clone'], stderr, 128);
        },
      }) as unknown as GitClient;
    const run = (stderr: string) =>
      fetchRepository(deps({ git: failing(stderr) }), {
        address: 'git@ssh.dev.azure.com:v3/contoso/shop/api',
        folder: target().folder,
        defaultBranch: 'main',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      });
    expect(
      await run('git@ssh.dev.azure.com: Permission denied (publickey).'),
    ).toEqual({
      ok: false,
      reason: 'unauthorized',
      message: "This computer's ssh key was refused for ssh.dev.azure.com.",
    });
    const hostKey = await run('Host key verification failed.');
    expect(hostKey).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(hostKey.ok ? '' : hostKey.message).toMatch(
      /Connect to ssh\.dev\.azure\.com once in a terminal/,
    );
  });

  it('fetches only from an https or ssh address, and only into a project folder', async () => {
    const calls: string[][] = [];
    const fake = {
      run: async (_cwd: string, args: string[]) => {
        calls.push(args);
        mkdirSync(args.at(-1) as string, { recursive: true });
        return '';
      },
    } as unknown as GitClient;
    const refused = [
      '/tmp/some/repo.git',
      'C:\\repos\\api',
      'file:///tmp/repo.git',
      'git://example.com/a/b.git',
      'http://example.com/a/b.git',
      'ext::sh -c touch% /tmp/pwned',
      'ext::example.com',
      '--upload-pack=touch /tmp/x',
      ' https://github.com/a/b.git',
      'https://user:pw@github.com/a/b.git',
      // A host ssh would read as an option.
      'ssh://-oProxyCommand=touch%20x/a/b',
      'ssh://git@-oProxyCommand=x/a/b',
      'git@-oProxyCommand=x:a/b',
      // A user ssh would read as an option.
      'ssh://-oProxyCommand=x@github.com/a/b',
      '-oProxyCommand=x@github.com:a/b',
    ];
    for (const address of refused) {
      const r = await fetchRepository(deps({ git: fake }), {
        address,
        folder: target().folder,
        defaultBranch: 'main',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      });
      expect(r, address).toMatchObject({ ok: false, reason: 'failed' });
    }
    expect(calls).toEqual([]);
    for (const address of [
      'https://github.com/contoso/api.git',
      'ssh://git@github.com/contoso/api.git',
      'git@github.com:contoso/api.git',
      'git@ssh.dev.azure.com:v3/contoso/shop/api',
    ]) {
      const r = await fetchRepository(deps({ git: fake }), {
        address,
        folder: target().folder,
        defaultBranch: 'main',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      });
      expect(r, address).toEqual({ ok: true });
    }
    const outside = await fetchRepository(deps({ git: fake }), {
      address: 'https://github.com/contoso/api.git',
      folder: path.join(tempDir(), 'api'),
      defaultBranch: 'main',
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(outside).toMatchObject({ ok: false, reason: 'failed' });
  });
});
