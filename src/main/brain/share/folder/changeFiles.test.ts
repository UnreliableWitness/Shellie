import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GitClient,
  GitError,
  GitTimeoutError,
} from '../../../services/GitClient';
import type { GitRun } from '../gitUtil';
import {
  headsOf,
  readChangeFiles,
  unsentOf,
  writeChangeFile,
  type FolderBrain,
} from './changeFiles';
import { CHANGES_DIR, type ChangeFile } from './layout';
import { readRecord } from './record';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
let tmp: string;
let root: string;
let shared: string;
let stage: string;

const now = new Date('2026-12-17T10:00:00.000Z');
const later = new Date('2026-12-17T11:00:00.000Z');

const head = async (dir: string) =>
  (await git.run(dir, ['rev-parse', 'HEAD'])).trim();

const commit = async (dir: string, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), text);
  await git.run(dir, ['add', '--', rel]);
  await git.run(dir, ['commit', '-q', '-m', rel]);
  return head(dir);
};

const initRepo = async (dir: string) => {
  await fs.mkdir(dir, { recursive: true });
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'T']);
  await git.run(dir, ['config', 'user.email', 't@localhost']);
};

/** A brain cloned from the root repo, with the root as its one head (as a share leaves it). */
const brain = async (name: string, folder = shared): Promise<FolderBrain> => {
  const dir = path.join(tmp, name);
  await git.run(tmp, ['clone', '-q', path.join(tmp, 'origin'), dir]);
  await git.run(dir, ['config', 'user.name', name]);
  await git.run(dir, ['config', 'user.email', `${name}@localhost`]);
  await git.run(dir, ['update-ref', `refs/shellie/heads/${root}`, root]);
  return {
    git,
    dir,
    folder,
    work: path.join(tmp, `${name}-work`),
    installDir: `${name}-000000`,
    root,
  };
};

/** Copies a change file from the staging folder into the shared folder (or its first `bytes`). */
const arrive = async (f: ChangeFile, bytes?: number) => {
  const from = path.join(stage, CHANGES_DIR, f.rel);
  const to = path.join(shared, CHANGES_DIR, f.rel);
  await fs.mkdir(path.dirname(to), { recursive: true });
  const data = await fs.readFile(from);
  await fs.writeFile(to, bytes === undefined ? data : data.subarray(0, bytes));
};

/** Real git, except that `fail` may turn a call into the error it returns. */
const stubGit = (fail: (args: string[]) => GitError | null): GitRun => ({
  run: (cwd, args, o) => {
    const e = fail(args);
    return e ? Promise.reject(e) : git.run(cwd, args, o);
  },
});

const gitDirPath = async (dir: string, rel: string) =>
  path.resolve(
    dir,
    (await git.run(dir, ['rev-parse', '--git-path', rel])).trim(),
  );

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-changefiles-')),
  );
  const origin = path.join(tmp, 'origin');
  await initRepo(origin);
  root = await commit(origin, 'wiki/index.md', 'root');
  shared = path.join(tmp, 'Shellie brain - X');
  stage = path.join(tmp, 'stage');
  await fs.mkdir(path.join(shared, CHANGES_DIR), { recursive: true });
  await fs.mkdir(path.join(stage, CHANGES_DIR), { recursive: true });
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('change files', () => {
  it('B reads what A wrote', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/a.md', 'a');
    const f = await writeChangeFile(a, await head(a.dir));
    expect(f).toMatchObject({ installDir: 'a-000000', seq: 1, whole: false });
    expect(await headsOf(a)).toEqual([await head(a.dir)]);

    const got = await readChangeFiles(b, { now });
    expect(got.read.map((x) => x.rel)).toEqual([f.rel]);
    expect(got.waiting).toEqual([]);
    expect(got.foreign).toEqual([]);
    expect(await headsOf(b)).toEqual([await head(a.dir)]);
    expect((await readChangeFiles(b, { now })).read).toEqual([]);
    // the sender does not read its own file back
    expect((await readChangeFiles(a, { now })).read).toEqual([]);
  });

  it('files in any order', async () => {
    const a = await brain('a', stage);
    const b = await brain('b');
    const files: ChangeFile[] = [];
    for (const n of [1, 2, 3]) {
      await commit(a.dir, `wiki/${n}.md`, String(n));
      files.push(await writeChangeFile(a, await head(a.dir)));
    }
    expect(files.map((f) => f.seq)).toEqual([1, 2, 3]);

    await arrive(files[2]);
    const first = await readChangeFiles(b, { now });
    expect(first.read).toEqual([]);
    expect(first.waiting).toEqual([
      { file: files[2], since: now.toISOString() },
    ]);

    await arrive(files[0]);
    await arrive(files[1]);
    const second = await readChangeFiles(b, { now: later });
    expect(second.read.map((f) => f.seq).sort()).toEqual([1, 2, 3]);
    expect(second.waiting).toEqual([]);
    expect(await headsOf(b)).toEqual([await head(a.dir)]);
  });

  it('half a file waits', async () => {
    const a = await brain('a', stage);
    const b = await brain('b');
    await commit(a.dir, 'wiki/a.md', 'a'.repeat(4000));
    const f = await writeChangeFile(a, await head(a.dir));

    await arrive(f, 150);
    expect((await readChangeFiles(b, { now })).waiting).toEqual([
      { file: f, since: now.toISOString() },
    ]);
    expect((await readChangeFiles(b, { now: later })).waiting).toEqual([
      { file: f, since: now.toISOString() },
    ]);
    expect(await headsOf(b)).toEqual([root]);

    await arrive(f);
    const got = await readChangeFiles(b, { now: later });
    expect(got.read).toEqual([f]);
    expect(got.waiting).toEqual([]);
    expect(await headsOf(b)).toEqual([await head(a.dir)]);
  });

  it('a foreign bundle is left out', async () => {
    const a = await brain('a');
    const b = await brain('b');
    const other = path.join(tmp, 'other');
    await initRepo(other);
    const otherTip = await commit(other, 'x.md', 'x');
    await git.run(other, ['update-ref', 'refs/shellie/out', otherTip]);
    const foreignRel = `zed-111111/000001-${otherTip.slice(0, 12)}.bundle`;
    await fs.mkdir(path.join(shared, CHANGES_DIR, 'zed-111111'));
    await git.run(other, [
      'bundle',
      'create',
      path.join(shared, CHANGES_DIR, foreignRel),
      'refs/shellie/out',
    ]);
    await commit(a.dir, 'wiki/a.md', 'a');
    const good = await writeChangeFile(a, await head(a.dir));

    const got = await readChangeFiles(b, { now });
    expect(got.foreign.map((f) => f.rel)).toEqual([foreignRel]);
    expect(got.read).toEqual([good]);
    expect(await headsOf(b)).toEqual([await head(a.dir)]);

    const again = await readChangeFiles(b, { now: later });
    expect(again).toEqual({ read: [], waiting: [], foreign: [], timedOut: [] });
  });

  it('a whole file needs nothing before it', async () => {
    const a = await brain('a');
    const early: ChangeFile[] = [];
    for (const n of [1, 2]) {
      await commit(a.dir, `wiki/${n}.md`, String(n));
      early.push(await writeChangeFile(a, await head(a.dir)));
    }
    const whole = await writeChangeFile(a, await head(a.dir), { whole: true });
    expect(whole).toMatchObject({ seq: 3, whole: true });
    for (const f of early)
      await fs.writeFile(path.join(shared, CHANGES_DIR, f.rel), '');

    const dir = path.join(tmp, 'c');
    await initRepo(dir);
    const c: FolderBrain = {
      git,
      dir,
      folder: shared,
      work: path.join(tmp, 'c-work'),
      installDir: 'c-000000',
      root,
    };
    const got = await readChangeFiles(c, { now });
    expect(got.read.map((f) => f.seq).sort()).toEqual([1, 2, 3]);
    expect(got.waiting).toEqual([]);
    expect(await headsOf(c)).toEqual([await head(a.dir)]);
  });

  it('a file inside a starting point read before costs no git call of its own', async () => {
    const a = await brain('a');
    const early: ChangeFile[] = [];
    for (const n of [1, 2, 3]) {
      await commit(a.dir, `wiki/${n}.md`, String(n));
      early.push(await writeChangeFile(a, await head(a.dir)));
    }
    // one commit more, so the starting point's own name names none of the three
    await commit(a.dir, 'wiki/4.md', '4');
    await writeChangeFile(a, await head(a.dir), { whole: true });
    const dir = path.join(tmp, 'c');
    await initRepo(dir);
    const calls: string[][] = [];
    const c: FolderBrain = {
      git: {
        run: (cwd, args, o) => {
          calls.push(args);
          return git.run(cwd, args, o);
        },
      },
      dir,
      folder: shared,
      work: path.join(tmp, 'c-work'),
      installDir: 'c-000000',
      root,
    };
    const got = await readChangeFiles(c, { now });
    expect(got.read.map((f) => f.seq).sort()).toEqual([1, 2, 3, 4]);
    const named = calls.filter((args) =>
      args.some((x) => early.some((f) => x.includes(f.tip))),
    );
    expect(named).toEqual([]);
  });

  it('numbers go on from the folder after a restore', async () => {
    const a = await brain('a');
    for (const n of [1, 2]) {
      await commit(a.dir, `wiki/${n}.md`, String(n));
      await writeChangeFile(a, await head(a.dir));
    }
    const record = (
      await git.run(a.dir, ['rev-parse', '--git-path', 'shellie-folder.json'])
    ).trim();
    await fs.rm(path.resolve(a.dir, record));
    await commit(a.dir, 'wiki/3.md', '3');
    expect((await writeChangeFile(a, await head(a.dir))).seq).toBe(3);
  });

  it('never overwrites a name that is there', async () => {
    const a = await brain('a');
    await commit(a.dir, 'wiki/1.md', '1');
    const tip = await head(a.dir);
    const taken = path.join(
      shared,
      CHANGES_DIR,
      'a-000000',
      `000001-${tip.slice(0, 12)}.bundle`,
    );
    await fs.mkdir(path.dirname(taken), { recursive: true });
    await fs.writeFile(taken, 'not ours');
    // the folder's highest counts, so the name is free; a second write of the same seq would not be
    const f = await writeChangeFile(a, tip);
    expect(f.seq).toBe(2);
    expect(await fs.readFile(taken, 'utf8')).toBe('not ours');
  });

  it('refuses a file with nothing in it', async () => {
    const a = await brain('a');
    await expect(writeChangeFile(a, root)).rejects.toThrow(/nothing/i);
  });

  it('unsent leaves merges out', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/a.md', 'a');
    await commit(b.dir, 'wiki/b.md', 'b');
    expect(await unsentOf(a)).toEqual([await head(a.dir)]);
    await writeChangeFile(a, await head(a.dir));
    await writeChangeFile(b, await head(b.dir));
    await readChangeFiles(a, { now });
    expect((await headsOf(a)).sort()).toEqual(
      [await head(a.dir), await head(b.dir)].sort(),
    );
    await git.run(a.dir, ['merge', '-q', '--no-edit', await head(b.dir)]);
    expect(await unsentOf(a)).toEqual([]);
  });

  it('unsent up to a given commit, not HEAD', async () => {
    const a = await brain('a');
    const first = await commit(a.dir, 'wiki/a.md', 'a');
    await commit(a.dir, 'wiki/b.md', 'b');
    expect(await unsentOf(a, first)).toEqual([first]);
  });

  it('a root check that fails is not foreign', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/a.md', 'a');
    const f = await writeChangeFile(a, await head(a.dir));
    const broken: FolderBrain = {
      ...b,
      git: stubGit((args) =>
        args[0] === 'merge-base' && args[1] === '--is-ancestor'
          ? new GitError(args, 'fatal: bad object', 128)
          : null,
      ),
    };
    await expect(readChangeFiles(broken, { now })).rejects.toThrow(
      /bad object/,
    );
    expect((await readRecord(git, b.dir)).read).toEqual([]);
    const got = await readChangeFiles(b, { now });
    expect(got.read).toEqual([f]);
    expect(got.foreign).toEqual([]);
  });

  it('a whole foreign file in a new repo is foreign', async () => {
    const other = path.join(tmp, 'other');
    await initRepo(other);
    const otherTip = await commit(other, 'x.md', 'x');
    await git.run(other, ['update-ref', 'refs/shellie/out', otherTip]);
    const rel = `zed-111111/000001-${otherTip.slice(0, 12)}-all.bundle`;
    await fs.mkdir(path.join(shared, CHANGES_DIR, 'zed-111111'));
    await git.run(other, [
      'bundle',
      'create',
      path.join(shared, CHANGES_DIR, rel),
      'refs/shellie/out',
    ]);
    const dir = path.join(tmp, 'c');
    await initRepo(dir);
    const c: FolderBrain = {
      git,
      dir,
      folder: shared,
      work: path.join(tmp, 'c-work'),
      installDir: 'c-000000',
      root,
    };
    const got = await readChangeFiles(c, { now });
    expect(got.foreign.map((f) => f.rel)).toEqual([rel]);
    expect(await headsOf(c)).toEqual([]);
  });

  it('trouble on this machine rejects, keeping what was read', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    const f1 = await writeChangeFile(a, await head(a.dir));
    await commit(a.dir, 'wiki/2.md', '2');
    const f2 = await writeChangeFile(a, await head(a.dir));
    let fetches = 0;
    const full: FolderBrain = {
      ...b,
      git: stubGit((args) =>
        args.includes('fetch') && ++fetches === 2
          ? new GitError(args, 'fatal: No space left on device', 128)
          : null,
      ),
    };
    await expect(readChangeFiles(full, { now })).rejects.toThrow(
      /No space left/,
    );
    const heads = await headsOf(b);
    expect(heads).toHaveLength(1);
    expect(heads[0].startsWith(f1.tip)).toBe(true);
    expect((await readRecord(git, b.dir)).read).toEqual([f1.rel]);
    expect((await readChangeFiles(b, { now })).read).toEqual([f2]);
  });

  it("git reads a file in git's own words: what it says is matched in English", async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    await writeChangeFile(a, await head(a.dir));
    const envs: (Record<string, string> | undefined)[] = [];
    const watched: FolderBrain = {
      ...b,
      git: {
        run: (cwd, args, o) => {
          if (args.includes('fetch')) envs.push(o?.env);
          return git.run(cwd, args, o);
        },
      },
    };
    await readChangeFiles(watched, { now });
    expect(envs).toHaveLength(1);
    expect(envs[0]).toMatchObject({ LC_ALL: 'C' });
  });

  it('leaves no temporary file in the shared folder when the file cannot be placed', async () => {
    const a = await brain('a');
    await commit(a.dir, 'wiki/1.md', '1');
    const own = path.join(shared, CHANGES_DIR, a.installDir);
    const full = Object.assign(new Error('no room'), { code: 'ENOSPC' });
    // the volume is full once the copy is in the folder: neither a link nor an exclusive copy can be made
    const realCopy = fs.copyFile;
    const link = vi.spyOn(fs, 'link').mockRejectedValue(full);
    const copy = vi
      .spyOn(fs, 'copyFile')
      .mockImplementation((from, to, mode) =>
        mode ? Promise.reject(full) : realCopy(from, to),
      );
    try {
      await expect(writeChangeFile(a, await head(a.dir))).rejects.toThrow(
        'no room',
      );
    } finally {
      link.mockRestore();
      copy.mockRestore();
    }
    expect(await fs.readdir(own)).toEqual([]);
  });

  it('git missing rejects instead of waiting', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    await writeChangeFile(a, await head(a.dir));
    const gone: FolderBrain = {
      ...b,
      // git is gone once the file is opened (the record and the heads were read before)
      git: stubGit((args) =>
        args[0] === 'bundle' ||
        args.includes('fetch') ||
        (args[0] === 'rev-parse' && args[1] === '--git-dir')
          ? new GitError(args, 'git is not installed', null)
          : null,
      ),
    };
    await expect(readChangeFiles(gone, { now })).rejects.toThrow(
      /not installed/,
    );
    expect((await readRecord(git, b.dir)).waiting).toEqual({});
  });

  it('a stale lock of its own does not stop a read', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    const f = await writeChangeFile(a, await head(a.dir));
    const lock = await gitDirPath(b.dir, 'refs/shellie/in.lock');
    await fs.mkdir(path.dirname(lock), { recursive: true });
    await fs.writeFile(lock, '');
    expect((await readChangeFiles(b, { now })).read).toEqual([f]);
  });

  it('a write clears its own leftover bundles in work', async () => {
    const a = await brain('a');
    await fs.mkdir(a.work, { recursive: true });
    const left = path.join(a.work, 'out-old.bundle');
    await fs.writeFile(left, 'half');
    await commit(a.dir, 'wiki/1.md', '1');
    await writeChangeFile(a, await head(a.dir));
    await expect(fs.access(left)).rejects.toThrow();
  });

  it('an own folder that cannot be listed rejects a write', async () => {
    const a = await brain('a');
    await fs.writeFile(path.join(shared, CHANGES_DIR, a.installDir), 'file');
    await commit(a.dir, 'wiki/1.md', '1');
    await expect(writeChangeFile(a, await head(a.dir))).rejects.toThrow();
  });

  it.skipIf(process.platform === 'win32')(
    'files that hang cost at most two time limits',
    async () => {
      const a = await brain('a', stage);
      const b = await brain('b');
      await commit(a.dir, 'wiki/1.md', '1');
      const good = await writeChangeFile(a, await head(a.dir));
      const zed = path.join(shared, CHANGES_DIR, 'zed-111111');
      await fs.mkdir(zed);
      for (const n of [1, 2, 3, 4])
        execFileSync('mkfifo', [
          path.join(zed, `00000${n}-${'a'.repeat(11)}${n}.bundle`),
        ]);
      const limit = 1000;

      let start = Date.now();
      const first = await readChangeFiles(b, { now, timeoutMs: limit });
      expect(Date.now() - start).toBeLessThan(2 * limit + 3000);
      expect(first.waiting).toHaveLength(4);

      await arrive(good);
      start = Date.now();
      const second = await readChangeFiles(b, { now: later, timeoutMs: limit });
      expect(Date.now() - start).toBeLessThan(2 * limit + 3000);
      expect(second.read).toEqual([good]);
      expect(second.waiting).toHaveLength(4);
      expect(second.waiting[0].since).toBe(now.toISOString());

      expect(
        await fs.readFile(path.join(b.dir, 'wiki', 'index.md'), 'utf8'),
      ).toBe('root');
      await new Promise((r) => setTimeout(r, 300));
      const ps = execFileSync('ps', ['-ax', '-o', 'command'], {
        encoding: 'utf8',
      });
      expect(ps.split('\n').filter((l) => l.includes(zed))).toEqual([]);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'a fetch that hangs after a good verify leaves nothing running',
    async () => {
      const a = await brain('a');
      const b = await brain('b');
      await commit(a.dir, 'wiki/1.md', '1');
      const f = await writeChangeFile(a, await head(a.dir));
      // a git whose index-pack hangs: fetch runs `git index-pack` from the exec path
      const stub = path.join(tmp, 'stub');
      await fs.mkdir(stub);
      const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
      await fs.writeFile(
        path.join(stub, 'git'),
        `#!/bin/sh\nfor a in "$@"; do [ "$a" = index-pack ] && exec sleep 979; done\nexec "${real}" "$@"\n`,
        { mode: 0o755 },
      );
      const hanging: FolderBrain = {
        ...b,
        git: {
          run: (cwd, args, o) =>
            git.run(
              cwd,
              args,
              args.includes('fetch')
                ? { ...o, env: { ...o?.env, GIT_EXEC_PATH: stub } }
                : o,
            ),
        },
      };
      const started = Date.now();
      const got = await readChangeFiles(hanging, { now, timeoutMs: 1000 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(got.waiting).toEqual([{ file: f, since: now.toISOString() }]);
      await new Promise((r) => setTimeout(r, 300));
      const ps = execFileSync('ps', ['-ax', '-o', 'command'], {
        encoding: 'utf8',
      });
      expect(ps.split('\n').filter((l) => l.trim() === 'sleep 979')).toEqual(
        [],
      );
    },
  );

  it('a skipped file is not opened and stays waiting, unless a head holds it', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    const f = await writeChangeFile(a, await head(a.dir));
    const run = vi.spyOn(git, 'run');
    const got = await readChangeFiles(b, { now, skip: () => true });
    const opened = run.mock.calls.filter(([, args]) => args.includes('bundle'));
    run.mockRestore();
    expect(opened).toEqual([]);
    expect(got.read).toEqual([]);
    expect(got.waiting).toEqual([{ file: f, since: now.toISOString() }]);
    expect(got.timedOut).toEqual([]);
    expect((await readChangeFiles(b, { now })).read).toEqual([f]);
    // the same commits in another install's file: inside a head, so read without opening it
    const twin = path.join(shared, CHANGES_DIR, 'zed-111111');
    await fs.mkdir(twin);
    await fs.copyFile(
      path.join(shared, CHANGES_DIR, f.rel),
      path.join(twin, path.basename(f.rel)),
    );
    const more = await readChangeFiles(b, { now, skip: () => true });
    expect(more.read).toHaveLength(1);
    expect(more.waiting).toEqual([]);
  });

  it('names the files that ran out of time', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    const f = await writeChangeFile(a, await head(a.dir));
    const slow: FolderBrain = {
      ...b,
      git: {
        run: (cwd, args, o) =>
          args.includes('verify')
            ? Promise.reject(new GitTimeoutError('git bundle timed out'))
            : git.run(cwd, args, o),
      },
    };
    const got = await readChangeFiles(slow, { now });
    expect(got.timedOut).toEqual([f]);
    expect(got.waiting.map((w) => w.file)).toEqual([f]);
  });

  it('a record that cannot be saved does not hide the first error', async () => {
    const a = await brain('a');
    const b = await brain('b');
    await commit(a.dir, 'wiki/1.md', '1');
    await writeChangeFile(a, await head(a.dir));
    let fetched = false;
    const full: FolderBrain = {
      ...b,
      git: stubGit((args) =>
        args.includes('fetch')
          ? ((fetched = true),
            new GitError(args, 'fatal: No space left on device', 128))
          : fetched && args.includes('shellie-folder.json')
            ? new GitError(args, 'fatal: cannot save', 128)
            : null,
      ),
    };
    await expect(readChangeFiles(full, { now })).rejects.toThrow(
      /No space left/,
    );
  });
});
