import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  promises as fsp,
  rmSync,
  symlinkSync,
} from 'node:fs';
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
    // Not resolved: on macOS the temp folder is behind a link, and git answers with real paths.
    root = mkdtempSync(path.join(os.tmpdir(), 'place-'));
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
        session(shop, { branch: 'main' }),
        session(shop, { branch: 'master' }),
      ],
      { tasks: [], repos: [...repos(), repo('inner', inner)], topOf },
    );
    expect(r.placed.map((p) => [p.repoId, p.work, p.title])).toEqual([
      ['shop', 'branch-feature-pay-now', 'Feature/Pay now'],
      ['shop', 'branch-main-2026-12-03', 'main on 2026-12-03'],
      ['inner', 'branch-x', 'x'],
      ['shop', 'branch-main-2026-12-03', 'main on 2026-12-03'],
      ['shop', 'branch-master-2026-12-03', 'master on 2026-12-03'],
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
      notPlaced: [{ folder: gone, sessions: 1, assignable: false }],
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
      ['shop', 'branch-main-2026-12-03'],
      ['api', 'branch-fix'],
    ]);
    expect(r.notPlaced.map((n) => n.folder)).toEqual([plain, stranger]);
  });

  it('never places another repository inside a registered one in the outer one', async () => {
    const stranger = makeRepo(
      path.join('shop', 'vendor', 'other'),
      'https://github.com/customer/other.git',
    );
    const clone = makeRepo(
      path.join('shop', 'vendor', 'api'),
      'https://github.com/acme/api.git',
    );
    const worktree = path.join(shop, '.worktrees', 'api-fix');
    run(api, 'worktree', 'add', '-b', 'api-fix', worktree);
    const r = await placeSessions(
      [
        session(path.join(stranger, 'src'), { branch: 'x' }),
        session(clone, { branch: 'x' }),
        session(worktree, { branch: 'api-fix' }),
      ],
      { tasks: [], repos: repos(), topOf },
    );
    expect(r.placed.map((p) => [p.repoId, p.session.folder])).toEqual([
      ['api', clone],
      ['api', worktree],
    ]);
    expect(r.notPlaced).toEqual([
      { folder: path.join(stranger, 'src'), sessions: 1, assignable: false },
    ]);
  });

  it("finds a deleted worktree's task through a link above it, either way round", async () => {
    const real = path.join(root, 'disk');
    const link = path.join(root, 'linked');
    mkdirSync(real);
    symlinkSync(real, link, 'junction');
    const at = (dir: string, name: string) =>
      path.join(dir, 'shop.worktrees', name);
    const r = await placeSessions(
      [session(path.join(at(real, 'a'), 'src')), session(at(link, 'b'))],
      {
        tasks: [
          task({ worktreePath: at(link, 'a'), branch: 'a' }),
          task({ worktreePath: at(real, 'b'), branch: 'b' }),
        ],
        repos: repos(),
        topOf,
      },
    );
    expect(r.placed.map((p) => p.work)).toEqual(['branch-a', 'branch-b']);
  });

  it('keeps the repository, not the work, of a session older than every task at its path', async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'older');
    const last = Date.parse('2026-11-01T08:00:00.000Z');
    const r = await placeSessions(
      [
        session(worktreePath, { last, branch: 'Old try' }),
        session(worktreePath, { first: last, last }),
      ],
      {
        tasks: [task({ worktreePath, workItem: item })],
        repos: repos(),
        topOf,
      },
    );
    expect(r.placed.map((p) => [p.repoId, p.work, p.title])).toEqual([
      ['shop', 'branch-old-try', 'Old try'],
      ['shop', 'branch-main-2026-11-01', 'main on 2026-11-01'],
    ]);
  });

  it('places a session in a worktree that is there by its task only where git agrees', async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'live');
    run(shop, 'worktree', 'add', '-b', 'live', worktreePath);
    const inside = (name: string, remote: string) =>
      makeRepo(path.join('shop.worktrees', 'live', 'vendor', name), remote);
    const stranger = inside('other', 'https://github.com/customer/other.git');
    const clone = inside('api', 'https://github.com/acme/api.git');
    // A path of two tasks, checked out again from another repository since.
    const reused = path.join(root, 'shop.worktrees', 'reused');
    run(api, 'worktree', 'add', '-b', 'reused', reused);
    const taken = makeRepo(
      path.join('shop.worktrees', 'taken'),
      'https://github.com/customer/taken.git',
    );
    const r = await placeSessions(
      [
        session(path.join(worktreePath, 'vendor')),
        session(path.join(stranger, 'src'), { branch: 'x' }),
        session(clone, { branch: 'x' }),
        session(reused, { branch: 'reused' }),
        session(taken, { branch: 'x' }),
      ],
      {
        tasks: [worktreePath, reused, taken].map((folder) =>
          task({ worktreePath: folder, workItem: item }),
        ),
        repos: repos(),
        topOf,
      },
    );
    expect(r.placed.map((p) => [p.repoId, p.work, p.session.folder])).toEqual([
      ['shop', 'item-412', path.join(worktreePath, 'vendor')],
      ['api', 'branch-x', clone],
      ['api', 'branch-reused', reused],
    ]);
    expect(r.notPlaced.map((n) => n.folder).sort()).toEqual(
      [path.join(stranger, 'src'), taken].sort(),
    );
  });

  it('asks git about what is left above a deleted folder in a worktree that is there', async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'part');
    run(shop, 'worktree', 'add', '-b', 'part', worktreePath);
    const stranger = makeRepo(
      path.join('shop.worktrees', 'part', 'vendor', 'other'),
      'https://github.com/customer/other.git',
    );
    const taken = makeRepo(
      path.join('shop.worktrees', 'part-taken'),
      'https://github.com/customer/taken.git',
    );
    const own = session(path.join(worktreePath, 'old', 'src'));
    const d = {
      tasks: [worktreePath, taken].map((folder) =>
        task({ worktreePath: folder, workItem: item }),
      ),
      repos: repos(),
    };
    const strange = [
      session(path.join(stranger, 'tmp')),
      session(path.join(taken, 'tmp', 'x')),
    ];
    const r = await placeSessions([own, ...strange], { ...d, topOf });
    expect(r.placed.map((p) => [p.session, p.repoId, p.work])).toEqual([
      [own, 'shop', 'item-412'],
    ]);
    expect(r.notPlaced).toHaveLength(2);
    const failing = await placeSessions([own], { ...d, topOf: noGit });
    expect(failing.placed).toEqual([]);
  });

  it('does not give a session to another clone when git fails in the repository it lies under', async () => {
    const again = makeRepo('shop-again', 'https://github.com/acme/shop.git');
    const worktreePath = path.join(root, 'shop.worktrees', 'failing');
    run(shop, 'worktree', 'add', '-b', 'failing', worktreePath);
    const other = path.join(root, 'elsewhere', 'failing-too');
    run(shop, 'worktree', 'add', '-b', 'failing-too', other);
    const inShop = path.join(shop, 'src');
    const r = await placeSessions(
      [session(worktreePath), session(inShop), session(other)],
      {
        tasks: [task({ worktreePath })],
        repos: [...repos(), repo('again', again)],
        topOf: async (folder) => (folder === shop ? null : topOf(folder)),
      },
    );
    // The last one lies under nothing Shellie knows: its remote is all there is to go by.
    expect(r.placed.map((p) => [p.repoId, p.session.folder])).toEqual([
      ['again', other],
    ]);
    expect(r.notPlaced.map((n) => n.folder).sort()).toEqual(
      [inShop, worktreePath].sort(),
    );
  });

  it("places a deleted repository inside a task's worktree by its own, longer path", async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'outer');
    const inner = path.join(worktreePath, 'inner');
    const r = await placeSessions(
      [
        session(inner, { branch: 'x' }),
        session(path.join(inner, 'src'), { branch: 'x' }),
        session(worktreePath),
      ],
      {
        tasks: [task({ worktreePath })],
        repos: [...repos(), repo('inner', inner)],
        topOf,
      },
    );
    expect(r.placed.map((p) => [p.repoId, p.work])).toEqual([
      ['inner', 'branch-x'],
      ['shop', 'branch-feature-basket'],
    ]);
  });

  it("does not place a session in a task's worktree when git fails there", async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'no-git');
    mkdirSync(worktreePath, { recursive: true });
    const r = await placeSessions([session(worktreePath)], {
      tasks: [task({ worktreePath })],
      repos: repos(),
      topOf: noGit,
    });
    expect(r.placed).toEqual([]);
  });

  it("never gives by hand what lies in a registered repository or a task's worktree", async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'by-hand');
    mkdirSync(worktreePath, { recursive: true });
    const inShop = path.join(shop, 'src');
    const free = path.join(root, 'free');
    mkdirSync(free);
    const r = await placeSessions(
      [
        session(inShop),
        session(path.join(shop, 'gone')),
        session(worktreePath),
        session(free),
      ],
      {
        tasks: [task({ worktreePath, repoId: 'removed' })],
        repos: repos(),
        topOf: noGit,
        byHand: [
          { folder: free, brainId: 'b1' },
          { folder: inShop, brainId: 'b1' },
          { folder: worktreePath, brainId: 'b1' },
        ],
      },
    );
    expect(r.placed.map((p) => [p.session.folder, p.byHandBrainId])).toEqual([
      [free, 'b1'],
    ]);
    expect(r.notPlaced.map((f) => f.assignable)).toEqual([false, false, false]);
  });

  it('gives by hand exactly the folder, never one below it', async () => {
    const work = path.join(root, 'work');
    const customer = path.join(work, 'other-customer');
    mkdirSync(customer, { recursive: true });
    const link = path.join(root, 'work-link');
    symlinkSync(work, link, 'junction');
    const r = await placeSessions([session(work), session(customer)], {
      tasks: [],
      repos: repos(),
      topOf: noGit,
      byHand: [
        { folder: root, brainId: 'b2' },
        { folder: link, brainId: 'b1' },
      ],
    });
    expect(
      r.placed.map((p) => [p.session.folder, p.byHandBrainId, p.byHandFolder]),
    ).toEqual([[work, 'b1', link]]);
    expect(r.notPlaced).toEqual([
      { folder: customer, sessions: 1, assignable: true },
    ]);
  });

  it('leaves out what is in a brain, and asks git nothing about it', async () => {
    const brain = path.join(root, 'brain');
    mkdirSync(path.join(brain, 'wiki'), { recursive: true });
    topOf.mockClear();
    expect(
      await placeSessions([session(brain), session(path.join(brain, 'wiki'))], {
        tasks: [],
        repos: repos(),
        topOf,
        byHand: [{ folder: brain, brainId: 'b1' }],
        leaveOut: [brain],
      }),
    ).toEqual({ placed: [], notPlaced: [] });
    expect(topOf).not.toHaveBeenCalled();
  });

  it('places a folder it cannot look at only by hand', async () => {
    const worktreePath = path.join(root, 'shop.worktrees', 'closed');
    const other = path.join(root, 'closed');
    const real = fsp.realpath;
    const spy = vi.spyOn(fsp, 'realpath').mockImplementation((async (
      f: string,
    ) => {
      if (path.basename(f) === 'closed')
        throw Object.assign(new Error('no'), { code: 'EACCES' });
      return real(f);
    }) as typeof fsp.realpath);
    topOf.mockClear();
    try {
      const r = await placeSessions([session(worktreePath), session(other)], {
        tasks: [task({ worktreePath })],
        repos: [...repos(), repo('closed', other)],
        topOf,
      });
      expect(r.placed).toEqual([]);
      const byHand = await placeSessions([session(other)], {
        tasks: [],
        repos: repos(),
        topOf,
        byHand: [{ folder: other, brainId: 'b1' }],
      });
      expect(byHand.placed.map((p) => p.byHandBrainId)).toEqual(['b1']);
      expect(topOf).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('goes on when git fails in a folder', async () => {
    const folder = path.join(shop, 'src');
    for (const failing of [noGit, () => Promise.reject(new Error('git'))]) {
      const r = await placeSessions([session(folder)], {
        tasks: [],
        repos: repos(),
        topOf: failing,
      });
      expect(r).toEqual({
        placed: [],
        notPlaced: [{ folder, sessions: 1, assignable: false }],
      });
    }
  });

  it('places by hand only what no rule placed', async () => {
    const old = path.join(root, 'old');
    const r = await placeSessions(
      [
        session(path.join(old, 'shop'), { branch: 'Fix it' }),
        session(path.join(old, 'My App')),
        session(path.join(old, 'My App'), { branch: 'master' }),
        session(shop, { branch: 'x' }),
      ],
      {
        tasks: [],
        repos: repos(),
        topOf,
        byHand: [
          { folder: path.join(old, 'shop'), brainId: 'b1' },
          { folder: path.join(old, 'My App'), brainId: 'b1' },
        ],
      },
    );
    expect(
      r.placed.map((p) => [p.repoId, p.byHandBrainId, p.work, p.title]),
    ).toEqual([
      ['', 'b1', 'branch-fix-it', 'Fix it'],
      ['', 'b1', 'branch-main-2026-12-03', 'main on 2026-12-03'],
      ['', 'b1', 'branch-master-2026-12-03', 'master on 2026-12-03'],
      ['shop', undefined, 'branch-x', 'x'],
    ]);
    expect(r.notPlaced).toEqual([]);
  });

  it("counts what was not placed per folder, most first, without Shellie's own runs", async () => {
    const own = await ownRunsOf([path.join(root, 'bots')], []);
    const found = [
      session('/gone/a'),
      session('/gone/b'),
      session(path.join(root, 'bots', 'x')),
      session('/gone/b/'),
    ].filter((s) => !isOwnRun(s, own));
    const r = await placeSessions(found, { tasks: [], repos: [], topOf });
    expect(r.notPlaced).toEqual([
      { folder: '/gone/b', sessions: 2, assignable: true },
      { folder: '/gone/a', sessions: 1, assignable: true },
    ]);
  });

  it('matches Windows paths in another case', async () => {
    // A drive that is there, with nothing on it any more.
    const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
    const stat = vi
      .spyOn(fsp, 'stat')
      .mockResolvedValue({} as Awaited<ReturnType<typeof fsp.stat>>);
    const realpath = vi.spyOn(fsp, 'realpath').mockRejectedValue(gone);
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
    ).finally(() => {
      stat.mockRestore();
      realpath.mockRestore();
    });
    expect(r.placed.map((p) => p.work)).toEqual([
      'branch-feature-basket',
      'branch-x',
    ]);
    expect(r.notPlaced).toEqual([
      { folder: 'C:\\Src\\Shop\\gone', sessions: 1, assignable: false },
    ]);
  });

  it('is empty without sessions', async () => {
    rmSync(path.join(root, 'plain'), { recursive: true, force: true });
    expect(
      await placeSessions([], { tasks: [], repos: repos(), topOf }),
    ).toEqual({ placed: [], notPlaced: [] });
  });
});
