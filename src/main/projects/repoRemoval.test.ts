import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Repo, Task } from '../../shared/types';
import { GitClient } from '../services/GitClient';
import { cleanupTempRepos, commitFile, git } from '../test-helpers/gitRepo';
import {
  deletesFolder,
  inUse,
  removalCheck,
  removeWorktreeFolder,
  workAtRisk,
} from './repoRemoval';

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
  cleanupTempRepos();
});

/** A data folder with `api` fetched into a project's folder from a bare remote, on branch `main`. */
function fetched() {
  const root = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-removal-')),
  );
  scratch.push(root);
  const remote = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  const repos = path.join(root, 'workspaces', 'webshop', 'repos');
  mkdirSync(repos, { recursive: true });
  const folder = path.join(repos, 'api');
  git(repos, 'init', '-q', '-b', 'main', 'api');
  git(folder, 'config', 'user.email', 'tests@shellie.local');
  git(folder, 'config', 'user.name', 'Shellie tests');
  git(folder, 'config', 'core.autocrlf', 'false');
  commitFile(folder, 'README.md', '# api\n');
  git(folder, 'remote', 'add', 'origin', remote);
  git(folder, 'push', '-q', '-u', 'origin', 'main');
  const repo: Repo = {
    id: 'r1',
    name: 'api',
    path: folder,
    baseBranch: 'main',
    connectionId: 'c1',
    configFound: false,
    discovered: false,
    managed: true,
    overrides: {},
  } as Repo;
  return { root, folder, repo };
}

const task = (over: Partial<Task>): Task =>
  ({
    id: 't',
    repoId: 'r1',
    status: 'ready',
    worktreePath: '/x',
    ...over,
  }) as Task;

const deps = (
  root: string,
  over: { tasks?: Task[]; cwds?: string[] } = {},
) => ({
  root,
  git: new GitClient(),
  tasks: () => over.tasks ?? [],
  terminalCwds: () => over.cwds ?? [],
});

describe('workAtRisk', () => {
  it('is empty for a clean clone whose branches are pushed', async () => {
    const { folder } = fetched();
    expect(await workAtRisk(new GitClient(), folder)).toEqual({
      uncommitted: 0,
      unpushed: [],
      stashes: 0,
    });
  });

  it('counts uncommitted files, branches with commits on no remote, and stashes', async () => {
    const { folder } = fetched();
    git(folder, 'switch', '-q', '-c', 'feature/x');
    commitFile(folder, 'x.txt', 'x\n');
    git(folder, 'switch', '-q', 'main');
    writeFileSync(path.join(folder, 'README.md'), '# changed\n');
    git(folder, 'stash', 'push', '-q', '-m', 'one');
    writeFileSync(path.join(folder, 'README.md'), '# changed again\n');
    writeFileSync(path.join(folder, 'new.txt'), 'new\n');
    expect(await workAtRisk(new GitClient(), folder)).toEqual({
      uncommitted: 2,
      unpushed: ['feature/x'],
      stashes: 1,
    });
  });

  it('is empty for a folder that is gone', async () => {
    const { folder } = fetched();
    rmSync(folder, { recursive: true, force: true });
    expect(await workAtRisk(new GitClient(), folder)).toEqual({
      uncommitted: 0,
      unpushed: [],
      stashes: 0,
    });
  });
});

describe('removalCheck', () => {
  it('deletes the folder of a managed repository inside the workspaces folder, with its work', async () => {
    const { root, folder, repo } = fetched();
    writeFileSync(path.join(folder, 'new.txt'), 'new\n');
    expect(await removalCheck(deps(root), repo)).toEqual({
      deletesFolder: true,
      refusal: null,
      work: { uncommitted: 1, unpushed: [], stashes: 0 },
    });
  });

  it('only forgets an own folder, and one outside the workspaces folder', async () => {
    const { root, repo } = fetched();
    expect(await removalCheck(deps(root), { ...repo, managed: false })).toEqual(
      { deletesFolder: false, refusal: null, work: null },
    );
    const other = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-removal-other-')),
    );
    scratch.push(other);
    expect(deletesFolder(other, repo)).toBe(false);
  });

  it('refuses with open tasks, as today, for any repository', async () => {
    const { root, repo } = fetched();
    const tasks = [task({}), task({ id: 't2' }), task({ status: 'done' })];
    expect(
      (await removalCheck(deps(root, { tasks }), { ...repo, managed: false }))
        .refusal,
    ).toBe('api has 2 open tasks. Finish them first.');
  });

  it('refuses while an open task of another repository or a terminal works in the folder or its worktrees', async () => {
    const { root, folder, repo } = fetched();
    const beside = path.join(`${folder}.worktrees`, 'fix');
    expect(
      inUse(
        deps(root, {
          tasks: [task({ repoId: 'other', worktreePath: beside })],
        }),
        repo,
      ),
    ).toBe(
      'A task that is not finished works in the folder of api. Finish it first.',
    );
    expect(inUse(deps(root, { cwds: [path.join(folder, 'src')] }), repo)).toBe(
      'A terminal is open in the folder of api. Close it first.',
    );
    expect(inUse(deps(root, { cwds: [beside] }), repo)).toBe(
      'A terminal is open in the folder of api. Close it first.',
    );
    // A finished task's worktree does not hold it.
    expect(
      inUse(
        deps(root, {
          tasks: [task({ status: 'done', worktreePath: beside })],
        }),
        repo,
      ),
    ).toBeNull();
  });
});

describe('removeWorktreeFolder', () => {
  it('deletes the worktrees beside a managed clone, and nothing outside the workspaces folder', async () => {
    const { root, folder, repo } = fetched();
    const beside = `${folder}.worktrees`;
    mkdirSync(path.join(beside, 'old-task'), { recursive: true });
    writeFileSync(path.join(beside, 'old-task', 'f.txt'), 'x');
    await removeWorktreeFolder(root, repo);
    expect(existsSync(beside)).toBe(false);
    expect(existsSync(folder)).toBe(true);
    // Nothing there: nothing happens.
    await removeWorktreeFolder(root, repo);

    const other = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-removal-own-')),
    );
    scratch.push(other);
    mkdirSync(path.join(other, 'mine.worktrees'));
    await expect(
      removeWorktreeFolder(root, {
        ...repo,
        path: path.join(other, 'mine'),
      }),
    ).rejects.toThrow(/outside/);
    expect(existsSync(path.join(other, 'mine.worktrees'))).toBe(true);
  });
});
