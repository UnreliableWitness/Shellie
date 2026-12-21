import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Repo, Task } from '../../shared/types';
import { GitClient } from '../services/GitClient';
import { cleanupTempRepos, commitFile, git } from '../test-helpers/gitRepo';
import { moreThan, NO_WORK, workWords } from '../../shared/workAtRisk';
import {
  deletesFolder,
  inUse,
  openTasksRefusal,
  removalCheck,
  removeLocalFiles,
  removeWorktreeFolder,
  type RemovalDeps,
} from './repoRemoval';
import { seenRefusal, ShownWork, workAtRisk } from './workAtRisk';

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
    extraWorkspaces: [],
    ...over,
  }) as Task;

/** A second workspace of a multi-repo task: a worktree of `repoId` at `worktreePath`. */
const extra = (repoId: string, worktreePath: string) =>
  ({
    id: 'w2',
    repoId,
    branch: 'task/x',
    worktreePath,
    baseRef: 'origin/main',
    baseSha: null,
    source: 'manual',
    summary: null,
    pullRequest: null,
    reopen: null,
    dropped: false,
  }) as unknown as Task['extraWorkspaces'][number];

const deps = (
  root: string,
  over: Pick<RemovalDeps, 'busy'> & { tasks?: Task[]; cwds?: string[] } = {},
): RemovalDeps => ({
  root,
  git: new GitClient(),
  copySources: async () => [],
  busy: over.busy,
  tasks: () => over.tasks ?? [],
  terminalCwds: () => over.cwds ?? [],
});
const g = { git: new GitClient(), copySources: async () => [] };

describe('workAtRisk', () => {
  it('is empty for a clean clone whose branches are pushed', async () => {
    const { folder } = fetched();
    expect(await workAtRisk(g, folder, { worktrees: true })).toEqual(NO_WORK);
  });

  it('names uncommitted files and the settings file, unpushed branches, detached commits, stashes and ignored settings', async () => {
    const { folder } = fetched();
    git(folder, 'switch', '-q', '-c', 'feature/x');
    commitFile(folder, 'x.txt', 'x\n');
    git(folder, 'switch', '-q', 'main');
    writeFileSync(path.join(folder, 'README.md'), '# changed\n');
    git(folder, 'stash', 'push', '-q', '-m', 'one');
    // A commit on a detached HEAD that no branch holds.
    git(folder, 'switch', '-q', '--detach');
    commitFile(folder, 'loose.txt', 'loose\n');
    commitFile(folder, '.gitignore', '.env\ndist/\nconfig/local.json\n');
    writeFileSync(path.join(folder, '.env'), 'SECRET=1\n');
    mkdirSync(path.join(folder, 'dist'));
    writeFileSync(path.join(folder, 'dist', 'a.js'), 'x');
    mkdirSync(path.join(folder, 'config'));
    writeFileSync(path.join(folder, 'config', 'local.json'), '{}');
    writeFileSync(path.join(folder, 'README.md'), '# changed again\n');
    mkdirSync(path.join(folder, 'notes'));
    writeFileSync(path.join(folder, 'notes', 'a.txt'), 'a');
    writeFileSync(path.join(folder, 'notes', 'b.txt'), 'b');
    writeFileSync(path.join(folder, '.shellie.yml'), 'copy: [.env]\n');
    const w = await workAtRisk(
      { ...g, copySources: async () => ['config/local.json'] },
      folder,
      { worktrees: false },
    );
    expect(w).toEqual({
      // README, notes/a.txt, notes/b.txt (each untracked file), .shellie.yml
      uncommitted: 4,
      settingsFile: true,
      unpushed: ['feature/x'],
      detached: 2,
      stashes: 1,
      ignored: { count: 3, names: ['.env', 'config/local.json'] },
      worktrees: [],
    });
    // Never a file's contents.
    expect(JSON.stringify(w)).not.toContain('SECRET');
  });

  it('reads the finished tasks’ worktrees beside the clone, never a half removed one', async () => {
    const { folder } = fetched();
    const beside = `${folder}.worktrees`;
    git(
      folder,
      'worktree',
      'add',
      '-q',
      '-b',
      'task/old',
      path.join(beside, 'old'),
    );
    writeFileSync(path.join(beside, 'old', 'wip.txt'), 'wip');
    git(path.join(beside, 'old'), 'switch', '-q', '--detach');
    commitFile(path.join(beside, 'old'), 'gone.txt', 'gone\n');
    writeFileSync(path.join(beside, 'old', 'wip2.txt'), 'wip');
    // A folder whose .git went first: git would read the clone instead.
    mkdirSync(path.join(beside, 'half'));
    writeFileSync(path.join(beside, 'half', 'left.txt'), 'x');
    const w = await workAtRisk(g, folder, { worktrees: true });
    expect(w.worktrees).toEqual([{ name: 'old', uncommitted: 2 }]);
    expect(w.detached).toBe(1);
    // A keep does not delete them: not read.
    const own = await workAtRisk(g, folder, { worktrees: false });
    expect(own.worktrees).toEqual([]);
    expect(own.detached).toBe(0);
  });

  it('names a worktree of the clone in another folder, also a clean one, since it stops working', async () => {
    const { root, folder } = fetched();
    const away = path.join(root, 'elsewhere', 'mine');
    mkdirSync(path.dirname(away));
    git(folder, 'worktree', 'add', '-q', '-b', 'task/away', away);
    git(
      folder,
      'worktree',
      'add',
      '-q',
      '-b',
      'task/old',
      path.join(`${folder}.worktrees`, 'old'),
    );
    const clean = await workAtRisk(g, folder, { worktrees: true });
    expect(clean.worktrees).toEqual([
      { name: 'mine', uncommitted: 0, elsewhere: true },
    ]);
    writeFileSync(path.join(away, 'wip.txt'), 'wip');
    const w = await workAtRisk(g, folder, { worktrees: true });
    expect(w.worktrees).toEqual([
      { name: 'mine', uncommitted: 1, elsewhere: true },
    ]);
    expect(workWords(w, 'remove')).toContain(
      'A worktree of it in another folder, mine, stops working; it has 1 file with changes that are not committed.',
    );
    expect(moreThan(w, clean)).toBe(true);
    // A keep leaves the folder and its worktrees alone: not read.
    expect(
      (await workAtRisk(g, folder, { worktrees: false })).worktrees,
    ).toEqual([]);
  });

  it('names an untracked settings file such as .env, which a copy never has', async () => {
    const { folder } = fetched();
    writeFileSync(path.join(folder, '.env'), 'SECRET=1\n');
    writeFileSync(path.join(folder, 'notes.txt'), 'x');
    const w = await workAtRisk(g, folder, { worktrees: false });
    expect(w).toMatchObject({ uncommitted: 2, settingsNames: ['.env'] });
    expect(workWords(w, 'keep')).toContain(
      '2 files have changes that are not committed, such as .env, which git does not track.',
    );
    expect(JSON.stringify(w)).not.toContain('SECRET');
    expect(moreThan(w, { ...w, settingsNames: [] })).toBe(true);
  });

  it('is empty for a folder that is gone', async () => {
    const { folder } = fetched();
    rmSync(folder, { recursive: true, force: true });
    expect(await workAtRisk(g, folder, { worktrees: true })).toEqual(NO_WORK);
  });
  it('reads with six git processes, however many branches the folder has', async () => {
    const { folder } = fetched();
    for (const b of ['one', 'two', 'three', 'four']) {
      git(folder, 'switch', '-q', '-c', b, 'main');
      commitFile(folder, `${b}.txt`, `${b}\n`);
    }
    git(folder, 'switch', '-q', '-c', 'pushed', 'main');
    git(folder, 'switch', '-q', 'main');
    const commands: string[][] = [];
    const real = new GitClient();
    const counted = {
      run: (cwd: string, args: string[]) => {
        commands.push(args);
        return real.run(cwd, args);
      },
    };
    const w = await workAtRisk(
      { git: counted, copySources: async () => [] },
      folder,
      { worktrees: false },
    );
    expect(w.unpushed.sort()).toEqual(['four', 'one', 'three', 'two']);
    // Before: a `rev-list --count` per branch (six here), so eleven in all; now one `rev-list` for every branch.
    expect(commands).toHaveLength(6);
    expect(commands.filter((a) => a.includes('rev-list'))).toHaveLength(1);
  });
});

describe('what was shown', () => {
  const more = { ...NO_WORK, uncommitted: 2 };
  it('refuses a confirm the question did not show, and a folder that holds more than shown', () => {
    const shown = new ShownWork();
    const token = shown.remember('remove:r1', { ...NO_WORK, uncommitted: 1 });
    expect(shown.get(token, 'remove:r2')).toBeUndefined();
    expect(shown.get('nope', 'remove:r1')).toBeUndefined();
    const was = shown.get(token, 'remove:r1');
    expect(seenRefusal(undefined, NO_WORK)).toMatch(/did not show/);
    expect(seenRefusal(was, more)).toMatch(/more work/);
    expect(seenRefusal(was, NO_WORK)).toBeNull();
    expect(seenRefusal(was, null)).toMatch(/cannot read/);
    // Shown as unreadable and still unreadable: the person saw that.
    expect(seenRefusal(null, null)).toBeNull();
    expect(seenRefusal(null, NO_WORK)).toMatch(/more work/);
  });

  it('counts as more: a new branch, settings name, task folder or settings file, never less', () => {
    const base = {
      ...NO_WORK,
      unpushed: ['a'],
      ignored: { count: 1, names: ['.env'] },
      worktrees: [{ name: 't', uncommitted: 1 }],
    };
    expect(moreThan(base, base)).toBe(false);
    expect(moreThan({ ...base, unpushed: ['b'] }, base)).toBe(true);
    expect(
      moreThan({ ...base, ignored: { count: 1, names: ['.env.local'] } }, base),
    ).toBe(true);
    expect(
      moreThan({ ...base, worktrees: [{ name: 't', uncommitted: 2 }] }, base),
    ).toBe(true);
    expect(moreThan({ ...base, settingsFile: true }, base)).toBe(true);
    expect(moreThan(NO_WORK, base)).toBe(false);
  });
});

describe('removalCheck', () => {
  it('deletes the folder of a managed repository inside the workspaces folder, with its work and a token', async () => {
    const { root, folder, repo } = fetched();
    writeFileSync(path.join(folder, 'new.txt'), 'new\n');
    const shown = new ShownWork();
    const c = await removalCheck(deps(root), repo, shown);
    expect(c).toMatchObject({
      deletesFolder: true,
      refusal: null,
      work: { ...NO_WORK, uncommitted: 1 },
    });
    expect(shown.get(c.seen, 'remove:r1')).toEqual(c.work);
  });

  it('only forgets an own folder, and one outside the workspaces folder', async () => {
    const { root, repo } = fetched();
    expect(
      await removalCheck(
        deps(root),
        { ...repo, managed: false },
        new ShownWork(),
      ),
    ).toMatchObject({ deletesFolder: false, refusal: null, work: null });
    const other = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), 'shellie-removal-other-')),
    );
    scratch.push(other);
    expect(deletesFolder(other, repo)).toBe(false);
  });

  it('says when an earlier removal stopped half way, and refuses while a bot runs for the project', async () => {
    const { root, repo } = fetched();
    expect(
      await removalCheck(
        deps(root),
        { ...repo, removing: { since: 'x', error: 'EBUSY' } },
        new ShownWork(),
      ),
    ).toMatchObject({ deletesFolder: true, work: null, unfinished: true });
    expect(
      (
        await removalCheck(
          deps(root, { busy: () => 'A bot is running for this project.' }),
          repo,
          new ShownWork(),
        )
      ).refusal,
    ).toBe('A bot is running for this project.');
  });

  it('refuses with open tasks, as today, for any repository', async () => {
    const { root, repo } = fetched();
    const tasks = [task({}), task({ id: 't2' }), task({ status: 'done' })];
    expect(
      (
        await removalCheck(
          deps(root, { tasks }),
          { ...repo, managed: false },
          new ShownWork(),
        )
      ).refusal,
    ).toBe('api has 2 open tasks. Finish them first.');
  });

  it('refuses while an open task has the repository as a second workspace, wherever its worktree is', async () => {
    const { root, folder, repo } = fetched();
    const away = path.join(root, 'elsewhere', 'w');
    const tasks = [
      task({
        repoId: 'other',
        worktreePath: '/y',
        extraWorkspaces: [extra('r1', away)],
      }),
    ];
    expect(
      (await removalCheck(deps(root, { tasks }), repo, new ShownWork()))
        .refusal,
    ).toBe('api has 1 open task. Finish it first.');
    // An own folder is only forgotten: still refused, as `RepoRegistry.remove` refuses it.
    expect(
      (
        await removalCheck(
          deps(root, { tasks }),
          { ...repo, managed: false },
          new ShownWork(),
        )
      ).refusal,
    ).toBe('api has 1 open task. Finish it first.');
    // Another repository's second workspace in this clone's worktrees folder holds it too.
    const beside = path.join(`${folder}.worktrees`, 'fix');
    expect(
      inUse(
        deps(root, {
          tasks: [
            task({
              repoId: 'other',
              worktreePath: '/y',
              extraWorkspaces: [extra('other2', beside)],
            }),
          ],
        }),
        repo,
      ),
    ).toBe(
      'A task that is not finished works in the folder of api. Finish it first.',
    );
    // A dropped workspace or a finished task does not.
    expect(
      openTasksRefusal(
        {
          tasks: () => [
            task({
              repoId: 'other',
              extraWorkspaces: [{ ...extra('r1', away), dropped: true }],
            }),
          ],
        },
        repo,
      ),
    ).toBeNull();
    expect(
      openTasksRefusal(
        {
          tasks: () => [
            task({
              repoId: 'other',
              status: 'done',
              extraWorkspaces: [extra('r1', away)],
            }),
          ],
        },
        repo,
      ),
    ).toBeNull();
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

describe('removeLocalFiles', () => {
  it.skipIf(process.platform === 'win32')(
    'deletes nothing when the project folder leads outside the workspaces folder',
    async () => {
      const { root, folder, repo } = fetched();
      const project = path.dirname(path.dirname(folder));
      const outside = path.join(root, 'outside');
      renameSync(project, outside);
      symlinkSync(outside, project);
      const kept = path.join(outside, 'local', 'api', '.env');
      mkdirSync(path.dirname(kept), { recursive: true });
      writeFileSync(kept, 'x');
      await expect(removeLocalFiles(root, repo)).rejects.toThrow(
        /outside Shellie's workspaces folder/,
      );
      expect(existsSync(kept)).toBe(true);
    },
  );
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
