import { describe, expect, it } from 'vitest';
import {
  RepoSchema,
  TaskSchema,
  type Repo,
  type Task,
  type Workspace,
} from './types';
import {
  RECENT_DAYS,
  projectRepos,
  projectTasks,
  tasksOfProject,
} from './projectRepos';

const mkTask = (over: Partial<Task> = {}): Task =>
  TaskSchema.parse({
    id: 't1',
    repoId: 'r1',
    name: 'n',
    workItem: null,
    slug: 's',
    branch: 'feature/a',
    worktreePath: '/wt/a',
    baseRef: 'main',
    status: 'ready',
    setup: { copy: true, commands: [], startClaude: false, openShell: true },
    terminals: [],
    createdAt: '2026-10-16T00:00:00.000Z',
    finishedAt: null,
    ...over,
  });

const mkRepo = (
  id: string,
  connectionId: string | null,
  over: Partial<Repo> = {},
): Repo =>
  RepoSchema.parse({
    id,
    name: id,
    path: `/repos/${id}`,
    baseBranch: 'main',
    connectionId,
    configFound: true,
    ...over,
  }) as Repo;

const extra = (over: Partial<Workspace> = {}): Workspace => ({
  id: 'w2',
  repoId: 'r2',
  branch: 'feature/b',
  worktreePath: '/wt/b',
  baseRef: 'main',
  baseSha: null,
  source: 'detected',
  summary: null,
  pullRequest: null,
  reopen: null,
  dropped: false,
  ...over,
});

const now = new Date('2026-11-05T12:00:00.000Z');
const daysAgo = (d: number) =>
  new Date(now.getTime() - d * 86_400_000).toISOString();
const connections = [
  { id: 'c1', project: 'Shellie' },
  { id: 'c2', project: 'IML HUB' },
];
const repos = [mkRepo('r1', 'c1'), mkRepo('r2', 'c2'), mkRepo('r3', 'c1')];
const view = (tasks: Task[], rs = repos) =>
  projectRepos({ tasks, repos: rs, connections, connectionId: 'c1', now });

describe('projectRepos', () => {
  it('a task spanning a linked repo and a repo of another project lists it as used from elsewhere', () => {
    const g = view([mkTask({ extraWorkspaces: [extra()] })]);
    expect(g.linked.map((n) => n.repoId)).toEqual(['r1', 'r3']);
    expect(g.elsewhere).toHaveLength(1);
    expect(g.elsewhere[0].repoId).toBe('r2');
    expect(g.elsewhere[0].projectName).toBe('IML HUB');
  });

  it('tasksOfProject keeps finished tasks of any age; projectTasks drops those past the window', () => {
    const old = mkTask({ id: 'old', status: 'done', finishedAt: daysAgo(400) });
    const open = mkTask({ id: 'open' });
    const loose = mkTask({ id: 'loose', repoId: null, connectionId: 'c1' });
    const elsewhere = mkTask({ id: 'else', repoId: 'r2' });
    const all = [old, open, loose, elsewhere];
    expect(tasksOfProject(all, repos, 'c1').map((t) => t.id)).toEqual([
      'old',
      'open',
      'loose',
    ]);
    expect(projectTasks(all, repos, 'c1', now).map((t) => t.id)).toEqual([
      'open',
      'loose',
    ]);
  });

  it('a task whose connectionId is another project but whose home repo is linked here counts here', () => {
    const t = mkTask({ connectionId: 'c2', extraWorkspaces: [extra()] });
    expect(projectTasks([t], repos, 'c1', now)).toEqual([t]);
    expect(projectTasks([t], repos, 'c2', now)).toEqual([]);
    expect(view([t]).elsewhere).toHaveLength(1);
  });

  it('a dropped workspace is not a repository used from elsewhere', () => {
    const g = view([mkTask({ extraWorkspaces: [extra({ dropped: true })] })]);
    expect(g.elsewhere).toEqual([]);
  });

  it('setupMissing is false when a setup override exists', () => {
    const rs = [
      mkRepo('r1', 'c1', { configFound: false }),
      mkRepo('r3', 'c1', { configFound: false, overrides: { setup: [] } }),
    ];
    const g = view([], rs);
    expect(g.linked.map((n) => n.setupMissing)).toEqual([true, false]);
  });

  it('settings on the page in the project count as found', () => {
    const rs = [1, 2, 3].map((n) =>
      mkRepo(`r${n}`, 'c1', { configFound: false }),
    );
    const g = projectRepos({
      tasks: [],
      repos: rs,
      connections,
      connectionId: 'c1',
      now,
      pages: {
        r1: { state: 'settings', base: 'develop' },
        r2: { state: 'unreadable', reason: 'x' },
      },
    });
    expect(g.linked.map((n) => [n.setupMissing, n.settingsUnread])).toEqual([
      [false, false],
      [false, true],
      [true, false],
    ]);
  });

  it('a no-repo task with this connectionId counts for projectTasks but to no repository', () => {
    const t = mkTask({ repoId: null, connectionId: 'c1' });
    expect(projectTasks([t], repos, 'c1', now)).toEqual([t]);
    const g = view([t]);
    expect(g.elsewhere).toEqual([]);
    expect(g.linked.every((n) => n.openTasks === 0)).toBe(true);
  });

  it('counts open tasks per repository, and a repository used from elsewhere only while the work is recent', () => {
    expect(RECENT_DAYS).toBe(90);
    const done = (id: string, days: number) =>
      mkTask({
        id,
        status: 'done',
        finishedAt: daysAgo(days),
        extraWorkspaces: [extra()],
      });
    expect(
      view([mkTask(), done('a', 1)]).linked.map((r) => r.openTasks),
    ).toEqual([1, 0]);
    expect(view([done('a', 89)]).elsewhere).toHaveLength(1);
    expect(view([done('a', 91)]).elsewhere).toEqual([]);
  });
});
