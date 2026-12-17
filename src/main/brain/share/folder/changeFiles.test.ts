import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../../services/GitClient';
import {
  headsOf,
  readChangeFiles,
  unsentOf,
  writeChangeFile,
  type FolderBrain,
} from './changeFiles';
import { CHANGES_DIR, type ChangeFile } from './layout';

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
    expect(again).toEqual({ read: [], waiting: [], foreign: [] });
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
});
