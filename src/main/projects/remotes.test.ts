import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  gitConfigFileOf,
  gitRemoteUrl,
  personalGitConfigs,
  readRemote,
  RemoteCache,
  REMOTE_KEPT_MS,
  type RemoteUrl,
} from './remotes';

const scratch: string[] = [];
afterAll(() => {
  for (const d of scratch.splice(0))
    rmSync(d, { recursive: true, force: true });
});
const tempDir = () => {
  const d = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-remotes-')),
  );
  scratch.push(d);
  return d;
};
/** A folder that looks like a clone to the cache: a `.git/config` it can stat (the stand-in reader runs no git). */
const fakeClone = (name: string) => {
  const folder = path.join(tempDir(), name);
  mkdirSync(path.join(folder, '.git'), { recursive: true });
  writeFileSync(path.join(folder, '.git', 'config'), '[core]\n');
  return folder;
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' });

/** A remote reader that records every folder it is asked for (one git process each). */
function recorder(answer: (folder: string) => Promise<string | null>) {
  const reads: string[] = [];
  const read: RemoteUrl = (folder) => {
    reads.push(folder);
    return answer(folder);
  };
  return { reads, read };
}

const signal = new AbortController().signal;

describe('RemoteCache', () => {
  it('shares one read between readers at the same moment and keeps it while the settings file stays', async () => {
    let now = 1000;
    const api = fakeClone('api');
    const r = recorder(async () => 'https://github.com/acme/api');
    const cache = new RemoteCache(r.read, { now: () => now });
    const [a, b] = await Promise.all([
      cache.remoteUrl(api, signal),
      cache.remoteUrl(`${api}${path.sep}`, signal),
    ]);
    expect(a).toBe('https://github.com/acme/api');
    expect(b).toBe(a);
    now += REMOTE_KEPT_MS - 1;
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(1);
    // Older than the longest it is kept: read again.
    now += 1;
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(2);
  });

  it('reads again when the person’s own git settings change, also ones made later', async () => {
    const api = fakeClone('api');
    const personal = path.join(tempDir(), '.gitconfig');
    const r = recorder(async () => 'https://github.com/acme/api');
    const cache = new RemoteCache(r.read, { personal: [personal] });
    await cache.remoteUrl(api, signal);
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(1);
    writeFileSync(personal, '[url "git@github.com:"]\n');
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(2);
    writeFileSync(personal, '[url "git@github.com:"]\n\tinsteadOf = x\n');
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(3);
  });

  it('starts no git for minutes of reads of an unchanged folder', async () => {
    let now = 0;
    const api = fakeClone('api');
    const r = recorder(async () => 'https://github.com/acme/api');
    const cache = new RemoteCache(r.read, { now: () => now, personal: [] });
    for (; now < 5 * 60_000; now += 15_000) await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(1);
  });

  it('gives the new address at once after `git remote set-url`', async () => {
    const folder = path.join(tempDir(), 'api');
    git(path.dirname(folder), 'init', '-q', 'api');
    git(folder, 'remote', 'add', 'origin', 'https://github.com/acme/api.git');
    const real = gitRemoteUrl(new GitClient());
    let gits = 0;
    const cache = new RemoteCache((f, s) => {
      gits++;
      return real(f, s);
    });
    expect(await cache.remoteUrl(folder, signal)).toBe(
      'https://github.com/acme/api.git',
    );
    expect(await cache.remoteUrl(folder, signal)).toBe(
      'https://github.com/acme/api.git',
    );
    expect(gits).toBe(1);
    git(
      folder,
      'remote',
      'set-url',
      'origin',
      'https://github.com/acme/web.git',
    );
    expect(await cache.remoteUrl(folder, signal)).toBe(
      'https://github.com/acme/web.git',
    );
    expect(gits).toBe(2);
  });

  it('never serves a folder that was deleted or moved from the cache', async () => {
    const api = fakeClone('api');
    const r = recorder(async () => 'https://github.com/acme/api');
    const cache = new RemoteCache(r.read);
    await cache.remoteUrl(api, signal);
    renameSync(api, `${api}-moved`);
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(2);
    // Gone, and back: its new settings file is found and kept again.
    renameSync(`${api}-moved`, api);
    await cache.remoteUrl(api, signal);
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(3);
    rmSync(api, { recursive: true, force: true });
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(4);
  });

  it('finds a linked worktree’s settings file through its `.git` file, without git', async () => {
    const root = tempDir();
    git(root, 'init', '-q', 'api');
    const clone = path.join(root, 'api');
    git(
      clone,
      '-c',
      'user.name=Shellie tests',
      '-c',
      'user.email=tests@shellie.local',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'x',
    );
    git(clone, 'worktree', 'add', '-q', path.join(root, 'api-wt'));
    expect(await gitConfigFileOf(path.join(root, 'api-wt'))).toBe(
      path.join(clone, '.git', 'config'),
    );
    expect(await gitConfigFileOf(path.join(root, 'nothing'))).toBeNull();
  });

  it('reads again after clear (the registered folders changed)', async () => {
    const api = fakeClone('api');
    const r = recorder(async () => null);
    const cache = new RemoteCache(r.read);
    expect(await cache.remoteUrl(api, signal)).toBeNull();
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(1);
    cache.clear();
    await cache.remoteUrl(api, signal);
    expect(r.reads).toHaveLength(2);
  });

  it('never keeps a read that failed', async () => {
    const api = fakeClone('api');
    let fail = true;
    const r = recorder(async () => {
      if (fail) throw new Error('broken');
      return 'https://github.com/acme/api';
    });
    const cache = new RemoteCache(r.read);
    await expect(cache.remoteUrl(api, signal)).rejects.toThrow('broken');
    fail = false;
    expect(await cache.remoteUrl(api, signal)).toBe(
      'https://github.com/acme/api',
    );
    expect(r.reads).toHaveLength(2);
  });

  it('keeps each folder apart', async () => {
    const api = fakeClone('api');
    const web = fakeClone('web');
    const r = recorder(async (f) => f);
    const cache = new RemoteCache(r.read);
    await cache.remoteUrl(api, signal);
    await cache.remoteUrl(web, signal);
    await cache.remoteUrl(api, signal);
    expect(r.reads).toEqual([api, web]);
  });

  it('a shared read goes on for a later reader when the first gives up, and stops when every reader has', async () => {
    const api = fakeClone('api');
    let answer!: (url: string) => void;
    let gitSignal: AbortSignal | undefined;
    const cache = new RemoteCache((_f, s) => {
      gitSignal = s;
      return new Promise((resolve) => (answer = resolve));
    });
    // The first reader gives up on its own limit ("could not be read in time"); the second still gets the address.
    const first = readRemote(
      { remoteUrl: cache.remoteUrl, timeoutMs: 300 },
      api,
    );
    await expect.poll(() => gitSignal).toBeDefined();
    const second = readRemote(
      { remoteUrl: cache.remoteUrl, timeoutMs: 5_000 },
      api,
    );
    expect(await first).toEqual({
      ok: false,
      reason: 'Its remote could not be read in time.',
    });
    expect(gitSignal?.aborted).toBe(false);
    answer('https://github.com/acme/api.git');
    expect(await second).toEqual({
      ok: true,
      address: 'https://github.com/acme/api.git',
      identity: 'github.com/acme/api',
    });

    // Every reader gave up: the git is stopped, and the next reader starts a new read.
    const web = fakeClone('web');
    let reads = 0;
    const signals: AbortSignal[] = [];
    const slow = new RemoteCache((_f, s) => {
      reads++;
      signals.push(s);
      return new Promise((_resolve, reject) =>
        s.addEventListener('abort', () => reject(new Error('killed'))),
      );
    });
    const a = new AbortController();
    const b = new AbortController();
    const one = slow.remoteUrl(web, a.signal);
    const two = slow.remoteUrl(web, b.signal);
    // Both wait for it once their looks at the settings files are done.
    await expect.poll(() => reads).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    a.abort();
    await expect(one).rejects.toThrow();
    expect(signals[0].aborted).toBe(false);
    b.abort();
    await expect(two).rejects.toThrow();
    expect(signals[0].aborted).toBe(true);
    void slow.remoteUrl(web, new AbortController().signal).catch(() => {});
    await expect.poll(() => reads).toBe(2);
  });
});

describe('personalGitConfigs', () => {
  it('watches the home drive too when Git for Windows would look there first', () => {
    const drive = { HOMEDRIVE: 'H:', HOMEPATH: '/me' };
    expect(personalGitConfigs(drive)[0]).toBe(path.join('H:/me', '.gitconfig'));
    expect(personalGitConfigs({ ...drive, HOME: '/home/me' })[0]).toBe(
      path.join('/home/me', '.gitconfig'),
    );
  });
});
