import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { git } from '../test-helpers/gitRepo';
import { GitClient, GitError } from '../services/GitClient';
import type { GitAuth } from '../services/gitAuth';
import { makeFirstCommit, type FirstCommitDeps } from './firstCommit';

const scratch: string[] = [];
function tempDir(): string {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-first-')),
  );
  scratch.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

/** An empty bare repository, as a server has a new one. */
function empty(): string {
  const root = tempDir();
  git(root, 'init', '-q', '--bare', '-b', 'main', 'orders-api.git');
  return path.join(root, 'orders-api.git');
}

/** Git with these settings as the person's own, and none of this computer's. */
function person(config = '[user]\n\tname = Ada\n\temail = ada@example.com\n') {
  const file = path.join(tempDir(), 'gitconfig');
  writeFileSync(file, config);
  const auth: GitAuth = async () => ({
    env: { GIT_CONFIG_GLOBAL: file, GIT_CONFIG_SYSTEM: '/dev/null' },
    connectionId: null,
  });
  return auth;
}

function ask(
  address: string,
  over: Partial<FirstCommitDeps> & {
    branch?: string;
    allowLocal?: boolean;
  } = {},
  signal = new AbortController().signal,
) {
  const repos = path.join(tempDir(), 'workspaces', 'orders', 'repos');
  const { branch = '', allowLocal = true, ...deps } = over;
  const result = makeFirstCommit(
    { git: new GitClient(), auth: person(), ...deps },
    {
      address,
      folder: path.join(repos, 'orders-api'),
      project: 'Orders',
      branch,
      signal,
      allowLocal,
    },
  );
  return {
    result,
    left: () => (existsSync(repos) ? readdirSync(repos) : []),
  };
}

/** Another person's commit, pushed from a clone of their own; its id. */
function colleague(bare: string, branch = 'main'): string {
  const dir = path.join(tempDir(), 'theirs');
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', branch);
  writeFileSync(path.join(dir, 'app.txt'), 'hello\n');
  git(dir, 'add', '.');
  git(
    dir,
    '-c',
    'user.name=Bo',
    '-c',
    'user.email=bo@example.com',
    'commit',
    '-q',
    '-m',
    'app',
  );
  git(dir, 'push', '-q', bare, branch);
  return git(dir, 'rev-parse', 'HEAD').trim();
}

/** The real git, except for a push. */
const pushing = (push: () => Promise<string>): FirstCommitDeps['git'] => {
  const real = new GitClient();
  return {
    run: (cwd, args, o) =>
      args.includes('push') ? push() : real.run(cwd, args, o),
  };
};
const refusing = (stderr: string) =>
  pushing(async () => {
    throw new GitError(['push'], stderr, 128);
  });

describe('makeFirstCommit', () => {
  it('puts one commit with a README that holds the project’s name on main, by the person', async () => {
    const bare = empty();
    const a = ask(bare);
    expect(await a.result).toEqual({ ok: true, branch: 'main' });
    expect(git(bare, 'rev-list', '--all', '--count').trim()).toBe('1');
    expect(git(bare, 'ls-tree', '-r', '--name-only', 'main').trim()).toBe(
      'README.md',
    );
    expect(git(bare, 'show', 'main:README.md')).toBe('# Orders\n');
    expect(git(bare, 'log', '-1', '--format=%an %ae %cn', 'main').trim()).toBe(
      'Ada ada@example.com Ada',
    );
    expect(a.left()).toEqual([]);
  });

  it('uses the branch the project’s page names', async () => {
    const bare = empty();
    expect(await ask(bare, { branch: 'develop' }).result).toEqual({
      ok: true,
      branch: 'develop',
    });
    expect(git(bare, 'branch', '--format=%(refname:short)').trim()).toBe(
      'develop',
    );
  });

  it('is by Shellie when git has no name here', async () => {
    const bare = empty();
    await ask(bare, { auth: person('[user]\n\tname = Ada\n') }).result;
    expect(git(bare, 'log', '-1', '--format=%an %ae', 'main').trim()).toBe(
      'Shellie shellie@localhost',
    );
  });

  it('is made although the person signs commits and has hooks that refuse', async () => {
    const bare = empty();
    const hooks = tempDir();
    writeFileSync(path.join(hooks, 'pre-push'), '#!/bin/sh\nexit 1\n', {
      mode: 0o755,
    });
    const auth = person(
      `[user]\n\tname = Ada\n\temail = ada@example.com\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = nothing-here\n[core]\n\thooksPath = ${hooks.replaceAll('\\', '/')}\n`,
    );
    expect((await ask(bare, { auth }).result).ok).toBe(true);
  });

  it.each(['main', 'other'])(
    'makes nothing when somebody pushed before the click (on %s)',
    async (branch) => {
      const bare = empty();
      const theirs = colleague(bare, branch);
      expect(await ask(bare).result).toEqual({ ok: true, branch: null });
      expect(git(bare, 'rev-list', '--all').trim()).toBe(theirs);
    },
  );

  it('leaves what somebody pushed between the look and the push', async () => {
    const bare = empty();
    const real = new GitClient();
    let theirs = '';
    const a = ask(bare, {
      git: {
        run: (cwd, args, o) => {
          if (args.includes('push')) theirs = colleague(bare);
          return real.run(cwd, args, o);
        },
      },
    });
    expect(await a.result).toEqual({ ok: true, branch: null });
    expect(git(bare, 'rev-list', '--all').trim()).toBe(theirs);
    expect(a.left()).toEqual([]);
  });

  it.each([
    "remote: Permission to acme/orders-api.git denied to ada.\nfatal: unable to access 'https://github.com/acme/orders-api.git/': The requested URL returned error: 403",
    "remote: TF401027: You need the Git 'GenericContribute' permission to perform this action.",
    'ERROR: The key you are authenticating with has been marked as read only.\nfatal: Could not read from remote repository.',
  ])('says it when the sign-in may not write: %s', async (stderr) => {
    const a = ask(empty(), { git: refusing(stderr) });
    expect(await a.result).toMatchObject({
      ok: false,
      reason: 'no-first-commit',
      message: expect.stringMatching(
        /^Your sign-in may not write to orders-api\./,
      ),
    });
    expect(a.left()).toEqual([]);
  });

  it('a real server that refuses the push: said without git’s words', async () => {
    const bare = empty();
    writeFileSync(
      path.join(bare, 'hooks', 'pre-receive'),
      '#!/bin/sh\necho "token ghp_secret" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    expect(await ask(bare).result).toEqual({
      ok: false,
      reason: 'no-first-commit',
      message:
        'The server did not take the first commit. Push one yourself, then try again.',
    });
  });

  it.each([
    [
      'https://github.com/acme/orders-api.git',
      'open orders-api on GitHub and choose the README link',
    ],
    [
      'https://dev.azure.com/acme/Shop/_git/Orders%20API',
      'in Azure DevOps open Repos > Files, choose Orders API and initialize it with a README',
    ],
  ])('says how to make it in the browser: %s', async (address, how) => {
    const a = ask(address, {
      allowLocal: false,
      git: {
        run: async (_cwd, args) => {
          if (args.includes('push'))
            throw new GitError(['push'], 'remote rejected', 1);
          return '';
        },
      },
    });
    expect(await a.result).toMatchObject({
      reason: 'no-first-commit',
      message: `The server did not take the first commit. Make it in the browser: ${how}. Then try again.`,
    });
  });

  it('a lost connection is not a refusal', async () => {
    const stderr =
      "fatal: unable to access 'https://github.com/acme/orders-api.git/': Could not resolve host: github.com";
    expect(await ask(empty(), { git: refusing(stderr) }).result).toMatchObject({
      ok: false,
      reason: 'unreachable',
    });
  });

  it('never forces, and has no sign-in on the command line', async () => {
    const seen: string[][] = [];
    const envs: (Record<string, string> | undefined)[] = [];
    await ask('https://github.com/acme/orders-api.git', {
      allowLocal: false,
      auth: async () => ({ env: { SECRET: 'hunter2' }, connectionId: 'c' }),
      git: {
        run: async (_cwd, args, o) => {
          seen.push(args);
          if (args.includes('push') || args.includes('ls-remote'))
            envs.push(o?.env);
          return '';
        },
      },
    }).result;
    expect(seen.flat().join(' ')).not.toMatch(
      /hunter2|--force|(^| )-f( |$)|\+/,
    );
    expect(envs).toHaveLength(2);
    for (const env of envs)
      expect(env).toMatchObject({
        SECRET: 'hunter2',
        GCM_INTERACTIVE: 'never',
      });
  });

  it('stopped before the push, it sends nothing', async () => {
    const bare = empty();
    const stop = new AbortController();
    const real = new GitClient();
    const a = ask(
      bare,
      {
        git: {
          run: async (cwd, args, o) => {
            const out = await real.run(cwd, args, o);
            if (args.includes('commit-tree')) stop.abort();
            return out;
          },
        },
      },
      stop.signal,
    );
    expect(await a.result).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(git(bare, 'rev-list', '--all').trim()).toBe('');
    expect(a.left()).toEqual([]);
  });

  it('refuses a local address', async () => {
    expect(await ask(empty(), { allowLocal: false }).result).toMatchObject({
      ok: false,
      reason: 'failed',
    });
  });
});
