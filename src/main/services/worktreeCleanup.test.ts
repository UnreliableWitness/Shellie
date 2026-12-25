import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type {
  DiscardedCleanup,
  PendingCleanup,
  Task,
} from '../../shared/types';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { GitClient, GitError } from './GitClient';
import {
  BRANCH_IN_USE_ATTEMPTS,
  cleanupErrorCode,
  GIVE_UP_MS,
  removeWorkspace,
  WorktreeCleanup,
} from './worktreeCleanup';

const errno = (code: string, message = code) =>
  Object.assign(new Error(message), { code });

/** A fake git and file system: `held` folders cannot be removed until released. */
function fakeGit() {
  const folders = new Set<string>();
  const branches = new Set<string>();
  const held = new Map<string, Error>();
  const worktrees: { path: string; branch: string | null }[] = [];
  /** Branches git refuses to delete, with the error, until a remove takes the worktree. */
  const blocked = new Map<string, { path: string; error: Error }>();
  const calls: string[] = [];
  return {
    folders,
    branches,
    held,
    worktrees,
    blocked,
    calls,
    exists: async (p: string) => folders.has(p),
    git: {
      worktreeRemove: async (_repo: string, p: string) => {
        calls.push(`remove ${p}`);
        const e = held.get(p);
        if (e) throw e;
        folders.delete(p);
        for (const [b, x] of blocked) if (x.path === p) blocked.delete(b);
      },
      worktreePrune: async () => {
        calls.push('prune');
      },
      worktreeList: async () => worktrees,
      branchExists: async (_repo: string, b: string) => branches.has(b),
      deleteBranch: async (_repo: string, b: string) => {
        calls.push(`branch -D ${b}`);
        const x = blocked.get(b);
        if (x) throw x.error;
        branches.delete(b);
      },
    },
  };
}

const T0 = Date.parse('2026-10-23T08:00:00Z');

afterAll(cleanupTempRepos);

describe('cleanupErrorCode', () => {
  it('names the fs code, also through a cause', () => {
    expect(cleanupErrorCode(errno('EBUSY'))).toBe('EBUSY');
    expect(
      cleanupErrorCode(new Error('wrapped', { cause: errno('EPERM') })),
    ).toBe('EPERM');
  });
  it('tells a folder git found in use from other git failures', () => {
    expect(
      cleanupErrorCode(
        new GitError(['worktree', 'remove'], 'error: Permission denied', 1),
      ),
    ).toBe('in-use');
    expect(
      cleanupErrorCode(new GitError(['worktree'], 'fatal: something', 128)),
    ).toBe('git');
    expect(cleanupErrorCode(new Error('x'))).toBe('other');
  });
  it('tells a branch a worktree still has from other git failures (#379)', () => {
    expect(cleanupErrorCode(usedByWorktree('/wt'))).toBe('branch-in-use');
  });
});

const usedByWorktree = (p: string) =>
  new GitError(
    ['branch', '-D', 'feature/x'],
    `error: cannot delete branch 'feature/x' used by worktree at '${p}'`,
    1,
  );

describe('removeWorkspace', () => {
  const ws = {
    workspaceId: 'home',
    repoPath: '/repo',
    worktreePath: '/wt',
    branch: 'feature/x',
  };

  it('removes the folder, prunes and deletes the branch', async () => {
    const f = fakeGit();
    f.folders.add('/wt');
    f.branches.add('feature/x');
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toBeNull();
    expect(f.calls).toEqual(['remove /wt', 'prune', 'branch -D feature/x']);
  });

  it('removes the empty worktrees folder beside Shellie’s copy, never one that holds more or beside another', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'shellie-beside-'));
    const repoPath = path.join(root, 'api');
    const beside = `${repoPath}.worktrees`;
    mkdirSync(path.join(beside, 'one'), { recursive: true });
    mkdirSync(path.join(beside, 'two'), { recursive: true });
    const gitThatRemoves = {
      worktreeRemove: async (_c: string, p: string) =>
        rmSync(p, { recursive: true, force: true }),
      worktreePrune: async () => undefined,
      deleteBranch: async () => undefined,
      branchExists: async () => false,
      worktreeList: async () => [],
    };
    const t = (name: string) => ({
      workspaceId: 'home',
      repoPath,
      worktreePath: path.join(beside, name),
      branch: null,
    });
    // Another task's worktree is still there: the folder stays.
    await removeWorkspace(gitThatRemoves, t('one'), {
      now: () => T0,
      managed: () => true,
    });
    expect(existsSync(beside)).toBe(true);
    // Not Shellie's copy: the empty folder is left as it is.
    await removeWorkspace(gitThatRemoves, t('two'), {
      now: () => T0,
      managed: () => false,
    });
    expect(existsSync(beside)).toBe(true);
    mkdirSync(path.join(beside, 'three'));
    await removeWorkspace(gitThatRemoves, t('three'), {
      now: () => T0,
      managed: (p) => p === repoPath,
    });
    expect(existsSync(beside)).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  it('removes a task folder once its last worktree is gone and only .shellie is left, never outside workspaces', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'shellie-taskfolder-'));
    const folder = path.join(root, 'workspaces', 'p', 'tasks', 't');
    mkdirSync(path.join(folder, 'api'), { recursive: true });
    mkdirSync(path.join(folder, 'web'), { recursive: true });
    mkdirSync(path.join(folder, '.shellie'));
    writeFileSync(path.join(folder, '.shellie', 'task.md'), '# Task\n');
    const gitThatRemoves = {
      worktreeRemove: async (_c: string, p: string) =>
        rmSync(p, { recursive: true, force: true }),
      worktreePrune: async () => undefined,
      deleteBranch: async () => undefined,
      branchExists: async () => false,
      worktreeList: async () => [],
    };
    const t = (wt: string) => ({
      workspaceId: 'home',
      repoPath: '/repo',
      worktreePath: wt,
      branch: null,
    });
    await removeWorkspace(gitThatRemoves, t(path.join(folder, 'api')), {
      now: () => T0,
      root,
    });
    // The other worktree is still there.
    expect(existsSync(folder)).toBe(true);
    await removeWorkspace(gitThatRemoves, t(path.join(folder, 'web')), {
      now: () => T0,
      root,
    });
    expect(existsSync(folder)).toBe(false);

    // A file of the person's own keeps the folder.
    const kept = path.join(root, 'workspaces', 'p', 'tasks', 'k');
    mkdirSync(path.join(kept, 'api'), { recursive: true });
    writeFileSync(path.join(kept, 'notes.txt'), 'mine');
    await removeWorkspace(gitThatRemoves, t(path.join(kept, 'api')), {
      now: () => T0,
      root,
    });
    expect(existsSync(kept)).toBe(true);

    // Outside the data folder's workspaces nothing is deleted, even when it looks like a task folder.
    const other = mkdtempSync(path.join(tmpdir(), 'shellie-elsewhere-'));
    const outside = path.join(other, 'workspaces', 'p', 'tasks', 'x');
    mkdirSync(path.join(outside, 'api'), { recursive: true });
    await removeWorkspace(gitThatRemoves, t(path.join(outside, 'api')), {
      now: () => T0,
      root,
    });
    expect(existsSync(outside)).toBe(true);
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  });

  it('keeps the branch when asked to', async () => {
    const f = fakeGit();
    f.folders.add('/wt');
    f.branches.add('feature/x');
    await removeWorkspace(
      f.git,
      { ...ws, branch: null },
      { exists: f.exists, now: () => T0 },
    );
    expect(f.branches.has('feature/x')).toBe(true);
  });

  it('returns what is left, with the code, instead of throwing, when a process holds a file', async () => {
    const f = fakeGit();
    f.folders.add('/wt');
    f.branches.add('feature/x');
    f.held.set('/wt', errno('EPERM', 'Could not delete /wt: EPERM'));
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toEqual<PendingCleanup>({
      ...ws,
      since: new Date(T0).toISOString(),
      attempts: 1,
      error: 'Could not delete /wt: EPERM',
      code: 'EPERM',
      notified: false,
    });
    // The branch waits for the folder: git refuses to delete a branch a worktree still has.
    expect(f.calls).toEqual(['remove /wt']);
  });

  it('carries on when the removal failed but the folder is gone anyway', async () => {
    const f = fakeGit();
    f.branches.add('feature/x');
    f.held.set('/wt', errno('ENOENT'));
    // exists says no from the start: removal is skipped, the branch goes.
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toBeNull();
    expect(f.branches.has('feature/x')).toBe(false);
  });

  it('removes its own worktree again when that one still holds the branch (#379)', async () => {
    const f = fakeGit();
    f.branches.add('feature/x');
    f.worktrees.push(
      { path: '/repo', branch: 'main' },
      { path: '/wt', branch: 'feature/x' },
    );
    f.blocked.set('feature/x', { path: '/wt', error: usedByWorktree('/wt') });
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toBeNull();
    expect(f.calls).toEqual([
      'prune',
      'branch -D feature/x',
      'remove /wt',
      'prune',
      'branch -D feature/x',
    ]);
    expect(f.branches.has('feature/x')).toBe(false);
  });

  it('never touches another worktree that holds the branch, and says branch-in-use (#379)', async () => {
    const f = fakeGit();
    f.branches.add('feature/x');
    f.worktrees.push(
      { path: '/repo', branch: 'main' },
      { path: '/other', branch: 'feature/x' },
    );
    f.blocked.set('feature/x', {
      path: '/other',
      error: usedByWorktree('/other'),
    });
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toMatchObject({ code: 'branch-in-use' });
    expect(f.calls).toEqual(['prune', 'branch -D feature/x']);
    expect(f.branches.has('feature/x')).toBe(true);
  });

  it('frees its own worktree when git lists it under a link to the same folder (#400)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'shellie-cleanup-'));
    const real = path.join(dir, 'real');
    const link = path.join(dir, 'link');
    mkdirSync(real);
    symlinkSync(real, link, 'junction');
    try {
      const f = fakeGit();
      f.branches.add('feature/x');
      f.worktrees.push(
        { path: '/repo', branch: 'main' },
        { path: real, branch: 'feature/x' },
      );
      f.blocked.set('feature/x', { path: real, error: usedByWorktree(real) });
      const left = await removeWorkspace(
        f.git,
        { ...ws, worktreePath: link },
        { exists: f.exists, now: () => T0 },
      );
      expect(left).toBeNull();
      expect(f.calls).toContain(`remove ${real}`);
      expect(f.branches.has('feature/x')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks it final when another worktree that is there holds the branch (#400)', async () => {
    const f = fakeGit();
    f.branches.add('feature/x');
    f.folders.add('/other');
    f.worktrees.push(
      { path: '/repo', branch: 'main' },
      { path: '/other', branch: 'feature/x' },
    );
    f.blocked.set('feature/x', {
      path: '/other',
      error: usedByWorktree('/other'),
    });
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toMatchObject({ code: 'branch-in-use', final: true });
  });

  it('keeps retrying when the holder is not listed', async () => {
    const f = fakeGit();
    f.branches.add('feature/x');
    f.blocked.set('feature/x', {
      path: '/other',
      error: usedByWorktree('/other'),
    });
    const left = await removeWorkspace(f.git, ws, {
      exists: f.exists,
      now: () => T0,
    });
    expect(left).toMatchObject({ code: 'branch-in-use' });
    expect(left?.final).toBeUndefined();
  });

  it('still deletes uncommitted files and unpushed commits: the user chose that at Finish or Discard (#244)', async () => {
    const repo = makeRepo();
    const wt = path.join(path.dirname(repo), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'feature/x', wt);
    commitFile(wt, 'work.txt', 'work');
    writeFileSync(path.join(wt, 'draft.txt'), 'draft');
    const real = new GitClient();
    const left = await removeWorkspace(
      real,
      { ...ws, repoPath: repo, worktreePath: wt },
      { now: () => T0 },
    );
    expect(left).toBeNull();
    expect(existsSync(wt)).toBe(false);
    expect(await real.branchExists(repo, 'feature/x')).toBe(false);
  });
});

/**
 * A task's worktree as git leaves it when a process holds a file there (#498): what git could not delete, no `.git`
 * file and no registration. Under a data folder reached through a link, as the temp folder is on macOS.
 */
function letGo(name = 'api', keepDotGit = false) {
  const root = mkdtempSync(path.join(tmpdir(), 'shellie-letgo-'));
  const repo = makeRepo();
  const folder = path.join(root, 'workspaces', 'p', 'tasks', 't');
  const wt = path.join(folder, name);
  mkdirSync(folder, { recursive: true });
  git(repo, 'worktree', 'add', '-q', '-b', 'feature/x', wt);
  mkdirSync(path.join(wt, 'bin'));
  writeFileSync(path.join(wt, 'bin', 'held.dll'), 'x');
  // Git stops deleting at the first entry it cannot delete, so the `.git` file may still be there.
  if (keepDotGit)
    rmSync(path.join(repo, '.git', 'worktrees'), { recursive: true });
  else rmSync(path.join(wt, '.git'));
  git(repo, 'worktree', 'prune');
  const client = new GitClient();
  const run = vi.spyOn(client, 'run');
  return {
    root,
    repo,
    folder,
    wt,
    client,
    target: {
      workspaceId: 'home',
      repoPath: repo,
      worktreePath: wt,
      branch: 'feature/x',
    },
    /** How often git was asked to remove a worktree. */
    removals: () =>
      run.mock.calls.filter(([, args]) => args.includes('remove')).length,
  };
}

describe('removeWorkspace: a task folder’s worktree git already let go of (#498)', () => {
  it('deletes the folder by hand, without asking git to remove what it no longer knows', async () => {
    const f = letGo();
    const left = await removeWorkspace(f.client, f.target, {
      now: () => T0,
      root: f.root,
    });
    expect(left).toBeNull();
    expect(existsSync(f.wt)).toBe(false);
    expect(existsSync(f.folder)).toBe(false);
    expect(f.removals()).toBe(0);
    expect(await f.client.branchExists(f.repo, 'feature/x')).toBe(false);
  });

  it('deletes it also when git stopped before the .git file: it names a worktree the repository no longer has', async () => {
    const f = letGo('api', true);
    expect(existsSync(path.join(f.wt, '.git'))).toBe(true);
    const left = await removeWorkspace(f.client, f.target, {
      now: () => T0,
      root: f.root,
    });
    expect(left).toBeNull();
    expect(existsSync(f.wt)).toBe(false);
    expect(f.removals()).toBe(0);
  });

  it('stays a leftover with the fs code while a process holds a file, and goes once it is free', async () => {
    const f = letGo();
    const left = await removeWorkspace(f.client, f.target, {
      now: () => T0,
      root: f.root,
      removeTree: async () => {
        throw errno('EBUSY', 'EBUSY: resource busy or locked');
      },
    });
    expect(left).toMatchObject({ code: 'EBUSY', attempts: 1 });
    expect(left!.error).toContain('Could not delete');
    expect(existsSync(path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
    expect(await f.client.branchExists(f.repo, 'feature/x')).toBe(true);
    expect(
      await removeWorkspace(f.client, f.target, {
        now: () => T0,
        root: f.root,
      }),
    ).toBeNull();
    expect(existsSync(f.wt)).toBe(false);
    expect(f.removals()).toBe(0);
  });

  it('deletes what git leaves when it lets go during this very removal', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'shellie-letgo-'));
    const repo = makeRepo();
    const wt = path.join(root, 'workspaces', 'p', 'tasks', 't', 'api');
    mkdirSync(path.dirname(wt), { recursive: true });
    git(repo, 'worktree', 'add', '-q', '-b', 'feature/x', wt);
    const client = new GitClient();
    let asked = 0;
    // Git on a held folder: it deletes what it can, drops the registration and fails.
    vi.spyOn(client, 'worktreeRemove').mockImplementation(async () => {
      asked++;
      rmSync(path.join(wt, '.git'));
      git(repo, 'worktree', 'prune');
      throw new GitError(
        ['worktree', 'remove'],
        `error: failed to delete '${wt}': Permission denied`,
        255,
      );
    });
    const target = {
      workspaceId: 'home',
      repoPath: repo,
      worktreePath: wt,
      branch: 'feature/x',
    };
    const held = await removeWorkspace(client, target, {
      now: () => T0,
      root,
      removeTree: async () => {
        throw errno('EPERM');
      },
    });
    expect(held).toMatchObject({ code: 'EPERM' });
    expect(existsSync(wt)).toBe(true);
    expect(await removeWorkspace(client, target, { now: () => T0, root })).toBe(
      null,
    );
    expect(existsSync(wt)).toBe(false);
    expect(asked).toBe(1);
  });

  /** Runs the removal and says whether `file` survived; git's own refusal is what comes back. */
  const kept = async (
    f: ReturnType<typeof letGo>,
    file: string,
    root = f.root,
  ) => {
    const left = await removeWorkspace(f.client, f.target, {
      now: () => T0,
      root,
    });
    expect(left).toMatchObject({ code: 'git' });
    return existsSync(file);
  };

  it('never deletes a folder that has a .git entry: it may be a live checkout', async () => {
    const f = letGo();
    writeFileSync(path.join(f.wt, '.git'), 'gitdir: /somewhere/else\n');
    expect(await kept(f, path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
    rmSync(path.join(f.wt, '.git'));
    mkdirSync(path.join(f.wt, '.git'));
    expect(await kept(f, path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
    rmSync(path.join(f.wt, '.git'), { recursive: true });
    // A worktree of another repository, whose git folder is gone or cannot be reached now.
    const other = makeRepo();
    writeFileSync(
      path.join(f.wt, '.git'),
      `gitdir: ${path.join(other, '.git', 'worktrees', 'api')}\n`,
    );
    expect(await kept(f, path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
    // A worktree the repository still has: the folder was only moved here.
    const moved = path.join(path.dirname(f.repo), 'moved');
    git(f.repo, 'worktree', 'add', '-q', '-b', 'moved', moved);
    writeFileSync(
      path.join(f.wt, '.git'),
      readFileSync(path.join(moved, '.git')),
    );
    expect(await kept(f, path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
  });

  it('never deletes a folder outside the data folder’s workspaces, or one that is not a task’s repository folder', async () => {
    const f = letGo();
    // Another data folder: this one's workspaces are not that one's.
    const other = mkdtempSync(path.join(tmpdir(), 'shellie-other-'));
    expect(await kept(f, f.wt, other)).toBe(true);
    // Without a data folder nothing is deleted by hand.
    const left = await removeWorkspace(f.client, f.target, { now: () => T0 });
    expect(left).toMatchObject({ code: 'git' });
    expect(existsSync(f.wt)).toBe(true);
    // The task folder itself, and a folder deeper than a task's repository folder.
    for (const p of [f.folder, path.join(f.wt, 'bin')]) {
      const again = await removeWorkspace(
        f.client,
        { ...f.target, worktreePath: p },
        { now: () => T0, root: f.root },
      );
      expect(again).toMatchObject({ code: 'git' });
      expect(existsSync(path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
    }
  });

  it('never deletes through a link: a task folder or a worktree folder that leads elsewhere', async () => {
    const f = letGo();
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'shellie-elsewhere-'));
    mkdirSync(path.join(elsewhere, 'mine'));
    writeFileSync(path.join(elsewhere, 'mine', 'keep.txt'), 'x');
    // The task folder is a link to a folder of the person's own.
    const linkedTask = path.join(f.root, 'workspaces', 'p', 'tasks', 'linked');
    symlinkSync(elsewhere, linkedTask, 'junction');
    const viaTask = await removeWorkspace(
      f.client,
      { ...f.target, worktreePath: path.join(linkedTask, 'mine') },
      { now: () => T0, root: f.root },
    );
    expect(viaTask).toMatchObject({ code: 'git' });
    // The worktree folder itself is a link.
    const linkedWt = path.join(f.folder, 'link');
    symlinkSync(path.join(elsewhere, 'mine'), linkedWt, 'junction');
    const viaWt = await removeWorkspace(
      f.client,
      { ...f.target, worktreePath: linkedWt },
      { now: () => T0, root: f.root },
    );
    expect(viaWt).toMatchObject({ code: 'git' });
    expect(existsSync(linkedWt)).toBe(true);
    expect(existsSync(path.join(elsewhere, 'mine', 'keep.txt'))).toBe(true);
  });

  it('never deletes a folder that holds another checkout of the repository, or when git cannot list them', async () => {
    const f = letGo();
    git(f.repo, 'worktree', 'add', '-q', '-b', 'other', path.join(f.wt, 'in'));
    expect(await kept(f, path.join(f.wt, 'in', 'README.md'))).toBe(true);
    git(f.repo, 'worktree', 'remove', '--force', path.join(f.wt, 'in'));
    vi.spyOn(f.client, 'worktreeList').mockRejectedValue(new Error('no git'));
    expect(await kept(f, path.join(f.wt, 'bin', 'held.dll'))).toBe(true);
  });
});

describe('WorktreeCleanup: a task folder’s worktree git let go of (#498)', () => {
  it('the background retry deletes it and stops asking git', async () => {
    const f = letGo();
    const task = doneTask([
      entry({ ...f.target, code: 'in-use', error: 'Permission denied' }),
    ]);
    const events: string[] = [];
    const cleanup = new WorktreeCleanup({
      git: f.client,
      tasks: () => [task],
      claim: () => true,
      release: () => undefined,
      mutate: async (_id, change) => change(task),
      notice: () => undefined,
      event: (name) => events.push(name),
      now: () => T0,
      root: f.root,
    });
    await cleanup.retryAll();
    expect(task.pendingCleanup).toEqual([]);
    expect(events).toEqual(['cleanup.done']);
    expect(existsSync(f.wt)).toBe(false);
    expect(f.removals()).toBe(0);
  });
});

const doneTask = (pending: PendingCleanup[], over: Partial<Task> = {}) =>
  ({
    id: 't1',
    status: 'done',
    pendingCleanup: pending,
    ...over,
  }) as Task;

const entry = (over: Partial<PendingCleanup> = {}): PendingCleanup => ({
  workspaceId: 'home',
  repoPath: '/repo',
  worktreePath: '/wt',
  branch: 'feature/x',
  since: new Date(T0).toISOString(),
  attempts: 1,
  error: 'EPERM',
  code: 'EPERM',
  notified: false,
  ...over,
});

function harness(task: Task, now: () => number) {
  const f = fakeGit();
  const tasks = [task];
  const notices: string[] = [];
  const events: { name: string; props?: unknown; m?: unknown }[] = [];
  const busy = new Set<string>();
  const cleanup = new WorktreeCleanup({
    git: f.git,
    exists: f.exists,
    now,
    tasks: () => tasks,
    claim: (id) => {
      if (busy.has(id)) return false;
      busy.add(id);
      return true;
    },
    release: (id) => busy.delete(id),
    mutate: async (id, fn) => {
      const t = tasks.find((x) => x.id === id);
      if (t) fn(t);
    },
    notice: (m) => notices.push(m),
    event: (name, props, m) => events.push({ name, props, m }),
  });
  return { f, tasks, notices, events, busy, cleanup };
}

describe('WorktreeCleanup', () => {
  it('finishes the cleanup once the folder is free, and reports it by code only', async () => {
    const h = harness(doneTask([entry()]), () => T0 + 10 * 60_000);
    h.f.folders.add('/wt');
    h.f.branches.add('feature/x');
    await h.cleanup.retryAll();
    expect(h.tasks[0].pendingCleanup).toEqual([]);
    expect(h.f.folders.has('/wt')).toBe(false);
    expect(h.f.branches.has('feature/x')).toBe(false);
    expect(h.events).toEqual([
      {
        name: 'cleanup.done',
        props: { code: 'EPERM' },
        m: { attempts: 2, minutes: 10 },
      },
    ]);
    expect(h.notices).toEqual([]);
    expect(h.busy.size).toBe(0);
  });

  it('counts a failed retry quietly, then gives one notice after a day', async () => {
    let now = T0 + 60_000;
    const h = harness(doneTask([entry()]), () => now);
    h.f.folders.add('/wt');
    h.f.held.set('/wt', errno('EBUSY', 'resource busy'));
    await h.cleanup.retryAll();
    expect(h.tasks[0].pendingCleanup[0]).toMatchObject({
      attempts: 2,
      code: 'EBUSY',
      error: 'resource busy',
      notified: false,
    });
    expect(h.notices).toEqual([]);
    now = T0 + GIVE_UP_MS + 1;
    await h.cleanup.retryAll();
    await h.cleanup.retryAll();
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toContain('/wt');
    expect(h.tasks[0].pendingCleanup[0]).toMatchObject({
      attempts: 4,
      notified: true,
    });
    expect(h.events.filter((e) => e.name === 'cleanup.gaveUp')).toEqual([
      { name: 'cleanup.gaveUp', props: { code: 'EBUSY' }, m: { attempts: 3 } },
    ]);
  });

  it('leaves a task alone while it is busy or no longer done (a reopen)', async () => {
    const h = harness(doneTask([entry()]), () => T0);
    h.f.folders.add('/wt');
    h.busy.add('t1');
    await h.cleanup.retryAll();
    expect(h.f.calls).toEqual([]);
    h.busy.clear();
    h.tasks[0].status = 'ready';
    await h.cleanup.retryAll();
    expect(h.f.calls).toEqual([]);
  });

  it('stops retrying a branch another worktree holds, with one notice (#400)', async () => {
    const h = harness(
      doneTask([entry({ code: 'branch-in-use' })]),
      () => T0 + 60_000,
    );
    h.f.branches.add('feature/x');
    h.f.folders.add('/other');
    h.f.worktrees.push({ path: '/other', branch: 'feature/x' });
    h.f.blocked.set('feature/x', {
      path: '/other',
      error: usedByWorktree('/other'),
    });
    await h.cleanup.retryAll();
    expect(h.tasks[0].pendingCleanup[0]).toMatchObject({
      attempts: 2,
      final: true,
      notified: true,
    });
    h.f.calls.length = 0;
    await h.cleanup.retryAll();
    await h.cleanup.retryAll();
    expect(h.f.calls).toEqual([]);
    expect(h.f.folders.has('/other')).toBe(true);
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toContain('feature/x');
    expect(h.events).toEqual([
      {
        name: 'cleanup.gaveUp',
        props: { code: 'branch-in-use', reason: 'other-worktree' },
        m: { attempts: 2 },
      },
    ]);
    // Retry now on the Done page still tries it.
    expect(await h.cleanup.retryTask('t1')).toBe(false);
    expect(h.f.calls).toContain('branch -D feature/x');
    expect(h.notices).toHaveLength(1);
  });

  it('gives up on a branch an unlisted worktree holds after a few attempts (#400)', async () => {
    const h = harness(
      doneTask([entry({ code: 'branch-in-use' })]),
      () => T0 + 60_000,
    );
    h.f.branches.add('feature/x');
    h.f.blocked.set('feature/x', {
      path: '/gone',
      error: usedByWorktree('/gone'),
    });
    for (let i = 0; i < BRANCH_IN_USE_ATTEMPTS + 3; i++)
      await h.cleanup.retryAll();
    expect(h.tasks[0].pendingCleanup[0]).toMatchObject({
      attempts: BRANCH_IN_USE_ATTEMPTS,
      final: true,
      notified: true,
    });
    expect(h.notices).toHaveLength(1);
    expect(h.events).toEqual([
      {
        name: 'cleanup.gaveUp',
        props: { code: 'branch-in-use', reason: 'attempts' },
        m: { attempts: BRANCH_IN_USE_ATTEMPTS },
      },
    ]);
  });

  it('retries one task on demand and says whether anything is left', async () => {
    const h = harness(doneTask([entry()]), () => T0);
    h.f.folders.add('/wt');
    h.f.held.set('/wt', errno('EPERM'));
    expect(await h.cleanup.retryTask('t1')).toBe(false);
    h.f.held.clear();
    expect(await h.cleanup.retryTask('t1')).toBe(true);
  });
});

describe('WorktreeCleanup: discarded tasks (#124)', () => {
  function discardHarness(list: DiscardedCleanup[], tasks: Task[] = []) {
    const f = fakeGit();
    const state = { list };
    const notices: string[] = [];
    const events: string[] = [];
    const cleanup = new WorktreeCleanup({
      git: f.git,
      exists: f.exists,
      now: () => T0 + 5 * 60_000,
      tasks: () => tasks,
      claim: () => true,
      release: () => undefined,
      mutate: async () => undefined,
      notice: (m) => notices.push(m),
      event: (name) => events.push(name),
      discarded: {
        list: () => state.list,
        mutate: async (fn) => {
          state.list = fn(state.list);
        },
      },
    });
    return { f, state, notices, events, cleanup };
  }

  it('retries what a discarded task left until it is gone', async () => {
    const h = discardHarness([{ ...entry(), taskId: 'gone' }]);
    h.f.folders.add('/wt');
    h.f.branches.add('feature/x');
    h.f.held.set('/wt', errno('EBUSY'));
    await h.cleanup.retryAll();
    expect(h.state.list).toEqual([
      expect.objectContaining({ taskId: 'gone', attempts: 2, code: 'EBUSY' }),
    ]);
    h.f.held.delete('/wt');
    await h.cleanup.retryAll();
    expect(h.state.list).toEqual([]);
    expect(h.f.folders.has('/wt')).toBe(false);
    expect(h.f.branches.has('feature/x')).toBe(false);
    expect(h.events).toEqual(['cleanup.done']);
  });

  it('never touches a folder a live task uses now: that leftover is dropped', async () => {
    const live = {
      id: 'new',
      status: 'ready',
      repoId: 'r',
      branch: 'feature/x',
      worktreePath: '/wt',
      baseRef: 'main',
      baseSha: null,
      summary: null,
      pullRequest: null,
      reopen: null,
      homeDropped: false,
      extraWorkspaces: [],
      pendingCleanup: [],
    } as unknown as Task;
    const h = discardHarness([{ ...entry(), taskId: 'gone' }], [live]);
    h.f.folders.add('/wt');
    await h.cleanup.retryAll();
    expect(h.f.calls).toEqual([]);
    expect(h.f.folders.has('/wt')).toBe(true);
    expect(h.state.list).toEqual([]);
  });

  it('keeps a leftover added while a retry ran', async () => {
    const h = discardHarness([{ ...entry(), taskId: 'a' }]);
    h.f.folders.add('/wt');
    const later = { ...entry({ worktreePath: '/wt2' }), taskId: 'b' };
    const realRemove = h.f.git.worktreeRemove;
    h.f.git.worktreeRemove = async (r: string, p: string) => {
      h.state.list = [...h.state.list, later];
      return realRemove(r, p);
    };
    await h.cleanup.retryAll();
    expect(h.state.list).toEqual([later]);
  });
});
