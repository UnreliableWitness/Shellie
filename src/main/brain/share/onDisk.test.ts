import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GitClient } from '../../services/GitClient';
import {
  gitDirOnDisk,
  headOfFolder,
  headOnDisk,
  inStepOnDisk,
  noRefOnDisk,
  refOnDisk,
  trackedStamp,
} from './onDisk';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
let root: string;
let dir: string;

const commit = (cwd: string, message: string) =>
  git.run(cwd, [
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@localhost',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    message,
  ]);
const head = async (cwd: string) =>
  (await git.run(cwd, ['rev-parse', 'HEAD'])).trim();
const server = (to: string) =>
  git.run(dir, ['update-ref', 'refs/remotes/origin/main', to]);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ondisk-'));
  dir = path.join(root, 'brain');
  await git.run(root, ['init', '-q', '-b', 'main', dir]);
  await commit(dir, 'one');
});
afterEach(() => vi.restoreAllMocks());
afterEach(() =>
  fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

it('is in step only while HEAD is the server commit, loose or packed', async () => {
  expect(await inStepOnDisk(dir)).toBe(false);
  await server(await head(dir));
  expect(await inStepOnDisk(dir)).toBe(true);
  await git.run(dir, ['pack-refs', '--all']);
  expect(await inStepOnDisk(dir)).toBe(true);
  await commit(dir, 'two');
  expect(await inStepOnDisk(dir)).toBe(false);
  await server(await head(dir));
  expect(await inStepOnDisk(dir)).toBe(true);
});

it('reads a worktree through its .git file: its own HEAD, the shared refs', async () => {
  const wt = path.join(root, 'wt');
  await git.run(dir, ['worktree', 'add', '-q', '-b', 'dream/x', wt]);
  await commit(wt, 'in the worktree');
  const gitDir = (await gitDirOnDisk(wt))!;
  expect(await headOnDisk(gitDir)).toBe(await head(wt));
  expect(await refOnDisk(gitDir, 'refs/heads/main')).toBe(await head(dir));
});

it('says nothing of a folder without git, or with refs kept another way', async () => {
  expect(await gitDirOnDisk(root)).toBeNull();
  expect(await inStepOnDisk(root)).toBe(false);
  // what the reftable format leaves in HEAD
  await fs.writeFile(
    path.join(dir, '.git', 'HEAD'),
    'ref: refs/heads/.invalid\n',
  );
  expect(await inStepOnDisk(dir)).toBe(false);
  expect(await trackedStamp(dir)).toBeNull();
});

/** Reading `file` fails as for one another process holds for a moment. */
function lock(file: string, code: string) {
  const real = fs.readFile;
  vi.spyOn(fs, 'readFile').mockImplementation(((
    ...args: Parameters<typeof fs.readFile>
  ) =>
    args[0] === file
      ? Promise.reject(Object.assign(new Error(code), { code }))
      : real(...args)) as typeof fs.readFile);
}

it.each(['EBUSY', 'EPERM', 'EACCES'])(
  'asks git when a ref file cannot be read (%s), never the older packed-refs',
  async (code) => {
    const old = await head(dir);
    await server(old);
    await git.run(dir, ['pack-refs', '--all']);
    await commit(dir, 'two');
    const now = await head(dir);
    const gitDir = path.join(dir, '.git');
    // the ref's own file wins over its line in packed-refs
    expect(await headOnDisk(gitDir)).toBe(now);
    lock(path.join(gitDir, 'refs/heads/main'), code);
    expect(await headOnDisk(gitDir)).toBeNull();
    expect(await inStepOnDisk(dir)).toBe(false);
    expect(await trackedStamp(dir)).toBeNull();
    expect(await noRefOnDisk(gitDir, 'refs/heads/main')).toBe(false);
    expect(await headOfFolder(git, dir)).toBe(now);
  },
);

it('asks git when the shared folder of a worktree cannot be read', async () => {
  const wt = path.join(root, 'wt');
  await git.run(dir, ['worktree', 'add', '-q', '-b', 'dream/x', wt]);
  const gitDir = (await gitDirOnDisk(wt))!;
  lock(path.join(gitDir, 'commondir'), 'EBUSY');
  expect(await headOnDisk(gitDir)).toBeNull();
  expect(await headOfFolder(git, wt)).toBe(await head(dir));
});

it('finds a packed ref whose place an empty folder took, and knows a missing one', async () => {
  const gitDir = path.join(dir, '.git');
  await git.run(dir, ['pack-refs', '--all']);
  await fs.mkdir(path.join(gitDir, 'refs/heads/main'), { recursive: true });
  expect(await headOnDisk(gitDir)).toBe(await head(dir));
  expect(await noRefOnDisk(gitDir, 'refs/heads/other')).toBe(true);
});

it('reads a detached HEAD, and asks git for a ref that names another', async () => {
  const gitDir = path.join(dir, '.git');
  const at = await head(dir);
  await git.run(dir, ['symbolic-ref', 'refs/heads/alias', 'refs/heads/main']);
  expect(await refOnDisk(gitDir, 'refs/heads/alias')).toBeNull();
  expect(await noRefOnDisk(gitDir, 'refs/heads/alias')).toBe(false);
  await git.run(dir, ['checkout', '-q', '--detach']);
  expect(await headOnDisk(gitDir)).toBe(at);
});

it('has no head before the first commit', async () => {
  const empty = path.join(root, 'empty');
  await git.run(root, ['init', '-q', empty]);
  expect(await headOfFolder(git, empty)).toBe('');
});

it('has no head in a folder that is in no repository, without asking git', async () => {
  // a brain shared through a synced folder, or not shared at all
  const plain = path.join(root, 'plain');
  await fs.mkdir(plain);
  const run = vi.spyOn(git, 'run');
  expect(await headOfFolder(git, plain)).toBe('');
  expect(await headOfFolder(git, path.join(root, 'gone'))).toBe('');
  expect(run).not.toHaveBeenCalled();
});

it('asks git for the head of a folder inside a repository, as git would find it', async () => {
  const inside = path.join(dir, 'pages');
  await fs.mkdir(inside);
  expect(await headOfFolder(git, inside)).toBe(await head(dir));
});

it('asks git in a repo that keeps its refs as a reftable', async (ctx) => {
  const rt = path.join(root, 'reftable');
  const made = await git
    .run(root, ['init', '-q', '-b', 'main', '--ref-format=reftable', rt])
    .then(
      () => true,
      () => false,
    );
  // git before 2.45 does not know the format
  if (!made) return ctx.skip();
  await commit(rt, 'one');
  const at = await head(rt);
  await git.run(rt, ['update-ref', 'refs/remotes/origin/main', at]);
  const gitDir = path.join(rt, '.git');
  expect(await headOnDisk(gitDir)).toBeNull();
  expect(await noRefOnDisk(gitDir, 'refs/heads/main')).toBe(false);
  expect(await inStepOnDisk(rt)).toBe(false);
  expect(await headOfFolder(git, rt)).toBe(at);
});

it('the tracked stamp changes with the index and with HEAD', async () => {
  await fs.writeFile(path.join(dir, 'a.md'), 'a');
  await git.run(dir, ['add', 'a.md']);
  const one = await trackedStamp(dir);
  expect(await trackedStamp(dir)).toEqual(one);
  await fs.writeFile(path.join(dir, 'b.md'), 'b');
  await git.run(dir, ['add', 'b.md']);
  const two = await trackedStamp(dir);
  expect(two?.index).not.toBe(one?.index);
  await commit(dir, 'two');
  expect((await trackedStamp(dir))?.head).not.toBe(two?.head);
});
