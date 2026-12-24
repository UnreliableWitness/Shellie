import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { RepoSchema, type Task, TaskSchema } from '../../shared/types';
import { GitClient } from '../services/GitClient';
import type { FoundSession } from './allSessions';
import { isOwnRun, ownRunsOf } from './allSessions';
import { placeSessions } from './placeSessions';

const NOON = new Date(2026, 11, 3, 12).getTime();

const session = (
  folder: string,
  o: Partial<FoundSession> = {},
): FoundSession => ({
  agent: 'claude',
  id: 's1',
  folder,
  branch: null,
  first: NOON,
  last: NOON,
  typed: 3,
  title: null,
  ...o,
});

const repo = (id: string, folder: string) =>
  RepoSchema.parse({
    id,
    name: id,
    path: folder,
    baseBranch: 'main',
    connectionId: null,
    configFound: false,
  });

const task = (o: Partial<Task> & Pick<Task, 'worktreePath'>): Task =>
  TaskSchema.parse({
    id: 't1',
    repoId: 'shop',
    name: 'Basket',
    workItem: null,
    slug: 'basket',
    branch: 'feature/basket',
    baseRef: 'main',
    status: 'done',
    setup: {
      copy: false,
      commands: [],
      startClaude: false,
      openShell: false,
    },
    terminals: [],
    createdAt: '2026-12-01T08:00:00.000Z',
    finishedAt: null,
    ...o,
  });

const item = {
  id: '412',
  type: 'Issue',
  title: 'A basket',
  url: null,
  project: null,
};

const noGit = async () => null;

describe('placeSessions', () => {
  let root: string;
  let shop: string;
  let api: string;
  const git = new GitClient();
  const topOf = vi.fn(async (folder: string) => {
    if (!(await git.toplevel(folder))) return null;
    return {
      commonDir: await git.commonDir(folder),
      remote: await git.remoteUrl(folder, 'origin'),
    };
  });
  const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'pipe' });
  const makeRepo = (name: string, remote: string) => {
    const dir = path.join(root, name);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    run(dir, 'init', '-b', 'main');
    run(dir, 'remote', 'add', 'origin', remote);
    run(
      dir,
      '-c',
      'user.name=An',
      '-c',
      'user.email=an@example.com',
      'commit',
      '--allow-empty',
      '-m',
      'first',
    );
    return dir;
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'place-')));
    shop = makeRepo('shop', 'https://github.com/acme/shop.git');
    api = makeRepo('api', 'https://github.com/acme/api.git');
  });

  const repos = () => [repo('shop', shop), repo('api', api)];

  it("places a session in a deleted worktree with its task's work", async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'basket');
    const joined = path.join(root, 'api.worktrees', 'basket');
    const t = task({
      worktreePath,
      workItem: item,
      extraWorkspaces: [
        {
          id: 'w2',
          repoId: 'api',
          branch: 'feature/basket',
          worktreePath: joined,
          baseRef: 'main',
          baseSha: null,
          source: 'detected',
          summary: null,
          pullRequest: null,
          reopen: null,
          dropped: true,
        },
      ],
    });
    const a = session(path.join(worktreePath, 'src'), { branch: 'other' });
    const b = session(joined);
    const r = await placeSessions([a, b], {
      tasks: [t],
      repos: repos(),
      topOf,
    });
    expect(r).toEqual({
      placed: [
        { session: a, repoId: 'shop', work: 'item-412', title: 'A basket' },
        { session: b, repoId: 'api', work: 'item-412', title: 'A basket' },
      ],
      notPlaced: [],
    });
  });

  it('takes the task that was there at the time when two had the same worktree path', async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'again');
    const tasks = [
      task({ worktreePath, name: 'First', branch: 'first' }),
      task({
        worktreePath,
        name: 'Second',
        branch: 'second',
        createdAt: '2026-12-10T08:00:00.000Z',
      }),
    ];
    const r = await placeSessions(
      [
        session(worktreePath),
        session(worktreePath, { last: Date.parse('2026-12-11T08:00:00Z') }),
      ],
      { tasks, repos: repos(), topOf },
    );
    expect(r.placed.map((p) => [p.work, p.title])).toEqual([
      ['branch-first', 'First'],
      ['branch-second', 'Second'],
    ]);
  });

  it('does not place the session of a task without a repository, or of one Shellie no longer has', async () => {
    const scratch = path.join(root, 'scratch');
    const removed = path.join(root, 'removed.worktrees', 'x');
    const r = await placeSessions([session(scratch), session(removed)], {
      tasks: [
        task({ worktreePath: scratch, repoId: null, branch: '', baseRef: '' }),
        task({ worktreePath: removed, repoId: 'removed' }),
      ],
      repos: repos(),
      topOf,
    });
    expect(r.placed).toEqual([]);
    expect(r.notPlaced).toHaveLength(2);
  });

  it("places a session under a repository's path by its branch, or by its day without one", async () => {
    const inner = path.join(shop, 'packages', 'inner');
    mkdirSync(inner, { recursive: true });
    const r = await placeSessions(
      [
        session(path.join(shop, 'src'), { branch: 'Feature/Pay now' }),
        session(shop),
        session(inner, { branch: 'x' }),
      ],
      { tasks: [], repos: [...repos(), repo('inner', inner)], topOf: noGit },
    );
    expect(r.placed.map((p) => [p.repoId, p.work, p.title])).toEqual([
      ['shop', 'branch-feature-pay-now', 'Feature/Pay now'],
      ['shop', 'branch-main-2026-12-03', 'main on 2026-12-03'],
      ['inner', 'branch-x', 'x'],
    ]);
  });

  it("places a session of a repository's own path when the folder is gone", async () => {
    const gone = path.join(root, 'moved');
    const r = await placeSessions([session(gone, { branch: 'x' })], {
      tasks: [],
      repos: [repo('moved', gone)],
      topOf,
    });
    expect(r.placed.map((p) => p.repoId)).toEqual(['moved']);
  });

  it('never places a folder that is gone in the repository it lies under', async () => {
    topOf.mockClear();
    const gone = path.join(shop, 'other-project');
    const r = await placeSessions([session(gone, { branch: 'main' })], {
      tasks: [],
      repos: repos(),
      topOf,
    });
    expect(r).toEqual({
      placed: [],
      notPlaced: [{ folder: gone, sessions: 1 }],
    });
    expect(topOf).not.toHaveBeenCalledWith(gone);
  });

  it("places a worktree no task made, and another clone, by the repository's git folder and remote", async () => {
    const worktree = path.join(root, 'elsewhere', 'try-out');
    run(shop, 'worktree', 'add', '-b', 'try-out', worktree);
    const clone = makeRepo('api-again', 'git@github.com:Acme/api.git');
    const stranger = makeRepo('stranger', 'https://github.com/acme/other');
    const plain = path.join(root, 'plain');
    mkdirSync(plain);
    const sessions = [
      session(worktree, { branch: 'try-out' }),
      session(worktree, { agent: 'opencode' }),
      session(path.join(clone, 'src'), { branch: 'fix' }),
      session(stranger),
      session(plain),
    ];
    const r = await placeSessions(sessions, {
      tasks: [],
      repos: repos(),
      topOf,
    });
    expect(r.placed.map((p) => [p.repoId, p.work])).toEqual([
      ['shop', 'branch-try-out'],
      ['shop', 'branch-try-out'],
      ['api', 'branch-fix'],
    ]);
    expect(r.notPlaced.map((n) => n.folder)).toEqual([plain, stranger]);
  });

  it('goes on when git fails in a folder', async () => {
    const folder = path.join(root, 'broken');
    mkdirSync(folder);
    const r = await placeSessions([session(folder)], {
      tasks: [],
      repos: repos(),
      topOf: () => Promise.reject(new Error('git')),
    });
    expect(r.notPlaced).toEqual([{ folder, sessions: 1 }]);
  });

  it('places by hand only what no rule placed', async () => {
    const old = path.join(root, 'old');
    const r = await placeSessions(
      [
        session(path.join(old, 'shop'), { branch: 'Fix it' }),
        session(path.join(old, 'My App')),
        session(shop, { branch: 'x' }),
      ],
      {
        tasks: [],
        repos: repos(),
        topOf,
        byHand: [
          { folder: root, brainId: 'wide' },
          { folder: old, brainId: 'b1' },
        ],
      },
    );
    expect(
      r.placed.map((p) => [p.repoId, p.byHandBrainId, p.work, p.title]),
    ).toEqual([
      ['', 'b1', 'branch-fix-it', 'Fix it'],
      ['', 'b1', 'branch-my-app', 'My App'],
      ['shop', undefined, 'branch-x', 'x'],
    ]);
    expect(r.notPlaced).toEqual([]);
  });

  it("counts what was not placed per folder, most first, without Shellie's own runs", async () => {
    const own = ownRunsOf([path.join(root, 'bots')], []);
    const found = [
      session('/gone/a'),
      session('/gone/b'),
      session(path.join(root, 'bots', 'x')),
      session('/gone/b/'),
    ].filter((s) => !isOwnRun(s, own));
    const r = await placeSessions(found, { tasks: [], repos: [], topOf });
    expect(r.notPlaced).toEqual([
      { folder: '/gone/b', sessions: 2 },
      { folder: '/gone/a', sessions: 1 },
    ]);
  });

  it('matches Windows paths in another case', async () => {
    const r = await placeSessions(
      [
        session('c:/SRC/shop.worktrees/Basket/src'),
        session('c:/src/SHOP', { branch: 'x' }),
        session('C:\\Src\\Shop\\gone', { branch: 'x' }),
      ],
      {
        tasks: [task({ worktreePath: 'C:\\src\\shop.worktrees\\basket' })],
        repos: [repo('shop', 'C:\\src\\shop')],
        topOf: noGit,
        path: path.win32,
      },
    );
    expect(r.placed.map((p) => p.work)).toEqual([
      'branch-feature-basket',
      'branch-x',
    ]);
    expect(r.notPlaced).toEqual([
      { folder: 'C:\\Src\\Shop\\gone', sessions: 1 },
    ]);
  });

  it('is empty without sessions', async () => {
    rmSync(path.join(root, 'plain'), { recursive: true, force: true });
    expect(
      await placeSessions([], { tasks: [], repos: repos(), topOf }),
    ).toEqual({ placed: [], notPlaced: [] });
  });
});
