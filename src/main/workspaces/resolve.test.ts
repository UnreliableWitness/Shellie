import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import {
  checkoutsOn,
  resolveCandidate,
  scanBranch,
  siblingRepos,
} from './resolve';

const client = new GitClient();
afterAll(cleanupTempRepos);

function withWorktree(branch = 'feat/x') {
  const repo = makeRepo();
  const wt = path.join(path.dirname(repo), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', branch, wt);
  return { repo, wt: realpathSync.native(wt), branch };
}

describe('resolveCandidate', () => {
  it('resolves a file inside a linked worktree', async () => {
    const { repo, wt, branch } = withWorktree();
    writeFileSync(path.join(wt, 'a.txt'), 'x');
    expect(await resolveCandidate(client, path.join(wt, 'a.txt'))).toEqual({
      repoPath: repo,
      worktreePath: wt,
      branch,
      mainCheckout: false,
    });
  });

  it('flags the main checkout', async () => {
    const repo = makeRepo();
    const c = await resolveCandidate(client, path.join(repo, 'README.md'));
    expect(c).toMatchObject({
      repoPath: repo,
      worktreePath: repo,
      branch: 'main',
      mainCheckout: true,
    });
  });

  it('resolves a deleted file whose folder exists, and one in a missing folder', async () => {
    const { wt } = withWorktree();
    expect(
      (await resolveCandidate(client, path.join(wt, 'gone.txt')))?.worktreePath,
    ).toBe(wt);
    expect(
      (await resolveCandidate(client, path.join(wt, 'no', 'such', 'f.txt')))
        ?.worktreePath,
    ).toBe(wt);
  });

  it('ignores a path outside any git repo', async () => {
    const dir = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-plain-')),
    );
    try {
      expect(
        await resolveCandidate(client, path.join(dir, 'notes.md')),
      ).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('scanBranch', () => {
  it('finds the worktree on the branch and skips a missing repo', async () => {
    const { repo, wt, branch } = withWorktree();
    const missing = path.join(path.dirname(repo), 'nope');
    expect(await scanBranch(client, [missing, repo], branch)).toEqual([
      { repoPath: repo, worktreePath: wt, branch, mainCheckout: false },
    ]);
    expect(await scanBranch(client, [repo], 'other')).toEqual([]);
  });

  it('does not ask git about a repo whose folder is gone', async () => {
    const { repo, wt, branch } = withWorktree();
    const missing = path.join(path.dirname(repo), 'gone');
    const run = vi.spyOn(client, 'run');
    try {
      const found = await scanBranch(client, [missing, repo], branch);
      expect(found.map((c) => c.worktreePath)).toEqual([wt]);
      expect(run).not.toHaveBeenCalled();
    } finally {
      run.mockRestore();
    }
  });

  it('finds what `git worktree list` finds without starting git, keeping the order', async () => {
    const a = withWorktree('feat/y');
    const b = withWorktree('feat/y');
    const idle = makeRepo();
    const run = vi.spyOn(client, 'run');
    try {
      const found = await scanBranch(client, [b.repo, idle, a.repo], 'feat/y');
      expect(run).not.toHaveBeenCalled();
      expect(found.map((c) => c.repoPath)).toEqual([b.repo, a.repo]);
      for (const c of found)
        expect(
          (await client.worktreeList(c.repoPath)).find(
            (w) => w.branch === 'feat/y',
          )?.path,
        ).toBe(c.worktreePath);
    } finally {
      run.mockRestore();
    }
  });
});

describe('checkoutsOn', () => {
  it('reads the main checkout and each linked worktree', async () => {
    const { repo, wt, branch } = withWorktree('feat/z');
    expect(await checkoutsOn(repo, branch)).toEqual([wt]);
    expect(await checkoutsOn(repo, 'feat/none')).toEqual([]);
    const main = git(repo, 'branch', '--show-current').trim();
    expect(await checkoutsOn(repo, main)).toEqual([repo]);
  });

  it('says the same from inside a linked worktree as git does', async () => {
    const { repo, wt, branch } = withWorktree('feat/v');
    const main = git(repo, 'branch', '--show-current').trim();
    for (const b of [branch, main, 'feat/none'])
      expect(await checkoutsOn(wt, b)).toEqual(
        (await client.worktreeList(wt))
          .filter((w) => w.branch === b)
          .map((w) => w.path),
      );
  });

  it('passes over what a removed worktree left behind, as git does', async () => {
    const { repo, wt, branch } = withWorktree('feat/u');
    const kept = path.join(repo, '.git', 'worktrees');
    mkdirSync(path.join(kept, 'left'));
    mkdirSync(path.join(kept, 'half'));
    writeFileSync(path.join(kept, 'half', 'HEAD'), `ref: refs/heads/${branch}`);
    writeFileSync(path.join(kept, 'stray'), '');
    expect(await checkoutsOn(repo, branch)).toEqual([wt]);
    expect(
      (await client.worktreeList(repo)).filter((w) => w.branch === branch),
    ).toHaveLength(1);
  });

  it('leaves a submodule, a missing repo and a bare one to git', async () => {
    const { repo, wt } = withWorktree('feat/w');
    const sub = path.join(path.dirname(repo), 'sub');
    mkdirSync(path.join(repo, '.git', 'modules', 'sub'), { recursive: true });
    mkdirSync(sub);
    writeFileSync(
      path.join(sub, '.git'),
      `gitdir: ${path.join(repo, '.git', 'modules', 'sub')}\n`,
    );
    expect(await checkoutsOn(sub, 'feat/none')).toBeNull();
    expect(await checkoutsOn(path.join(wt, 'nope'), 'feat/none')).toBeNull();
    const main = git(repo, 'branch', '--show-current').trim();
    git(repo, 'config', 'core.bare', 'true');
    expect(await checkoutsOn(repo, main)).toBeNull();
  });
});

describe('siblingRepos', () => {
  it('returns a sibling repo, not the repo itself or its .worktrees folder', async () => {
    const repo = makeRepo('app');
    const root = path.dirname(repo);
    git(root, 'init', '-q', 'lib');
    git(root, 'init', '-q', 'app.worktrees');
    expect(await siblingRepos([repo])).toEqual([path.join(root, 'lib')]);
  });
});
