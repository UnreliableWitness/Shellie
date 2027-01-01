import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BudgetRecord } from '../../shared/budget';
import type { CostRecord } from '../../shared/ledger';
import type { Connection, Repo, Task } from '../../shared/types';
import {
  forgetGithubRepoNames,
  rememberGithubRepoName,
} from '../trackers/github/repoNames';
import {
  attribute,
  attributionContext,
  costProject,
  isBrainRecord,
  merge,
  raises,
} from './attribute';

const conn = (id: string, org: string, project: string) =>
  ({ id, organizationUrl: org, project }) as Connection;
const repo = (
  id: string,
  name: string,
  p: string,
  connectionId: string | null,
) => ({ id, name, path: p, connectionId }) as Repo;

const task = (o: Partial<Task> & { id: string }): Task =>
  ({
    repoId: 'r1',
    workItem: { id: '42', type: 'Bug', title: 'Fix the thing', url: null },
    worktreePath: `/wt/${o.id}`,
    terminals: [],
    closedTerminals: [],
    extraWorkspaces: [],
    connectionId: null,
    openPeriods: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    finishedAt: null,
    ...o,
  }) as Task;

const rec = (o: Partial<BudgetRecord> = {}): BudgetRecord => ({
  id: 'cc:1',
  tool: 'claude-code',
  sessionId: 'S',
  model: 'claude-sonnet-5-5',
  provider: 'anthropic',
  at: '2026-10-12T10:00:00.000Z',
  cwd: null,
  fast: false,
  inputTokens: 10,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...o,
});

const repos = [
  repo('r1', 'web', '/src/web', 'c1'),
  repo('r2', 'api', '/src/api', 'c2'),
];
const connections = [
  conn('c1', 'https://dev.azure.com/acme', 'Shop'),
  conn('c2', 'https://dev.azure.com/other', 'Backend'),
];

describe('attribute', () => {
  it('attributes a Claude session the usage store knows for a task (no tab of its own)', () => {
    const t = task({ id: 't1' });
    const without = attributionContext([t], repos, connections);
    expect(
      attribute(rec({ sessionId: 'OT', cwd: '/elsewhere' }), without),
    ).toEqual({ level: 'none' });
    const ctx = attributionContext([t], repos, connections, (id) =>
      id === 't1' ? ['OT', 'OT'] : [],
    );
    expect(
      attribute(rec({ sessionId: 'OT', cwd: '/elsewhere' }), ctx),
    ).toMatchObject({ level: 'task', taskId: 't1', workItemId: 42 });
    // Stored records move up once the session is known: the key changes.
    expect(ctx.key).not.toBe(without.key);
  });

  it('attributes the sessions of a build, which have no tab, to its task once', () => {
    const t = task({ id: 't1', botSessions: ['B1', 'B2'] });
    const ctx = attributionContext([t], repos, connections, () => ['B1']);
    // A reviewer stands in a folder of its own, outside every worktree.
    expect(
      attribute(rec({ sessionId: 'B2', cwd: '/data/builds/b1' }), ctx),
    ).toMatchObject({ level: 'task', taskId: 't1', workItemId: 42 });
    expect(ctx.tasks[0].sessions).toEqual(['B1', 'B2']);
  });

  it('attributes a Claude session of a task tab', () => {
    const t = task({
      id: 't1',
      terminals: [{ id: 'a', kind: 'claude', label: 'C', sessionId: 'S1' }],
      closedTerminals: [
        { id: 'b', kind: 'claude', label: 'C', sessionId: 'S2' },
      ],
    } as Partial<Task> & { id: string });
    const ctx = attributionContext([t], repos, connections);
    const want = {
      level: 'task',
      taskId: 't1',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      workItemId: 42,
      workItemTitle: 'Fix the thing',
      workItemType: 'Bug',
      repo: 'web',
    };
    expect(attribute(rec({ sessionId: 'S1' }), ctx)).toEqual(want);
    expect(attribute(rec({ sessionId: 'S2' }), ctx)).toEqual(want);
    // The task's own connection wins over the home repo's.
    const t2 = { ...t, connectionId: 'c2' };
    expect(
      attribute(
        rec({ sessionId: 'S1' }),
        attributionContext([t2], repos, connections),
      ),
    ).toMatchObject({
      organization: 'https://dev.azure.com/other',
      project: 'Backend',
    });
    // A record that carries its task id (Copilot CLI, PR summary).
    expect(
      attribute(rec({ id: 'cp:x', tool: 'copilot-cli', taskId: 't1' }), ctx),
    ).toEqual(want);
  });

  it('attributes OpenCode in a joined repo to the task, naming that repo', () => {
    const t = task({
      id: 't1',
      extraWorkspaces: [
        {
          id: 'x',
          repoId: 'r2',
          worktreePath: '/wt/t1-api',
          dropped: false,
        },
      ],
    } as Partial<Task> & { id: string });
    const ctx = attributionContext([t], repos, connections);
    const a = attribute(
      rec({ id: 'oc:1', tool: 'opencode', cwd: '/wt/t1-api/src' }),
      ctx,
    );
    expect(a).toMatchObject({
      level: 'task',
      taskId: 't1',
      repo: 'api',
      // The task's work item is what gets billed, also from a repo in another organization.
      organization: 'https://dev.azure.com/acme',
      workItemId: 42,
    });
  });

  it('gives a bot’s OpenCode sessions to its task wherever they ran, a helper’s by its parent', () => {
    const t = task({ id: 't1', worktreePath: '/wt/t1', botSessions: ['B1'] });
    const other = task({ id: 't2', worktreePath: '/wt/t2' });
    const ctx = attributionContext([t, other], repos, connections);
    const of = (o: Partial<BudgetRecord>) =>
      attribute(rec({ id: 'oc:1', tool: 'opencode', ...o }), ctx);
    const mine = { level: 'task', taskId: 't1', repo: 'web' };
    // The reviewer stands outside every worktree.
    expect(of({ sessionId: 'B1', cwd: '/data/builds/b1/work' })).toMatchObject(
      mine,
    );
    expect(
      of({ sessionId: 'H1', parentSessionId: 'B1', cwd: '/data/builds/b1' }),
    ).toMatchObject(mine);
    expect(of({ sessionId: 'B1', cwd: '/wt/t2' })).toMatchObject(mine);
    // A person's own session is still found by its folder alone.
    expect(of({ sessionId: 'P1', cwd: '/wt/t2' })).toMatchObject({
      taskId: 't2',
    });
    expect(of({ sessionId: 'P1', cwd: '/data/builds/b1' }).level).not.toBe(
      'task',
    );
  });

  it('ignores OpenCode in a reused worktree before the task opened', () => {
    const a = task({
      id: 'A',
      worktreePath: '/wt/shared',
      openPeriods: [
        { start: '2026-10-01T00:00:00.000Z', end: '2026-10-06T00:00:00.000Z' },
      ],
    });
    const b = task({
      id: 'B',
      worktreePath: '/wt/shared',
      openPeriods: [{ start: '2026-10-10T00:00:00.000Z', end: null }],
    });
    const msg = rec({
      id: 'oc:1',
      tool: 'opencode',
      cwd: '/wt/shared',
      at: '2026-10-05T12:00:00.000Z',
    });
    expect(
      attribute(msg, attributionContext([a, b], repos, connections)),
    ).toMatchObject({ level: 'task', taskId: 'A' });
    // Without A, B does not take a message from before it opened: the folder is still the repo's.
    expect(attribute(msg, attributionContext([b], repos, connections))).toEqual(
      {
        level: 'repo',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        repo: 'web',
      },
    );
    // Older tasks without periods fall back to createdAt until finishedAt (or now).
    const old = task({
      id: 'O',
      worktreePath: '/wt/shared',
      createdAt: '2026-10-04T00:00:00.000Z',
      finishedAt: '2026-10-07T00:00:00.000Z',
    });
    expect(
      attribute(msg, attributionContext([old], repos, connections)),
    ).toMatchObject({ level: 'task', taskId: 'O' });
  });

  it('falls back to the repo by folder, then none', () => {
    const ctx = attributionContext([], repos, connections);
    expect(attribute(rec({ cwd: '/src/api/lib' }), ctx)).toEqual({
      level: 'repo',
      organization: 'https://dev.azure.com/other',
      project: 'Backend',
      repo: 'api',
    });
    // A task worktree of the repo counts too, for a Claude session that is not a task tab.
    const t = task({ id: 't1', worktreePath: '/wt/t1' });
    expect(
      attribute(
        rec({ cwd: '/wt/t1/sub', sessionId: 'elsewhere' }),
        attributionContext([t], repos, connections),
      ),
    ).toMatchObject({ level: 'repo', repo: 'web' });
    expect(attribute(rec({ cwd: '/home/me/play' }), ctx)).toEqual({
      level: 'none',
    });
    expect(attribute(rec({ cwd: null }), ctx)).toEqual({ level: 'none' });
  });
});

describe('GitHub cost records', () => {
  afterEach(() => forgetGithubRepoNames());
  const gh = {
    id: 'g1',
    organizationUrl: 'https://github.com/acme',
    project: 'Roadmap',
    provider: 'github',
  } as Connection;
  const ghRepos = [
    repo('r1', 'web', '/src/web', 'g1'),
    repo('r2', 'api', '/src/api', 'g1'),
  ];
  const dreamsDir = '/data/dreams';
  const ctx = (tasks: Task[]) =>
    attributionContext(tasks, ghRepos, [gh], () => [], [], dreamsDir);

  it('names the repository of the issue as the project', () => {
    const t = task({
      id: 't1',
      repoId: 'r2',
      workItem: {
        id: '4',
        type: 'Bug',
        title: 'Login fails',
        url: null,
        project: 'web',
      },
    });
    expect(attribute(rec({ taskId: 't1' }), ctx([t]))).toEqual({
      level: 'task',
      taskId: 't1',
      organization: 'https://github.com/acme',
      project: 'web',
      workItemId: 4,
      workItemTitle: 'Login fails',
      workItemType: 'Bug',
      repo: 'api',
    });
  });

  it('a task keeps its row when its project gets another name', () => {
    const wi = { id: '4', type: 'Bug', title: 'x', url: null, project: 'web' };
    const tasks = [
      task({ id: 't1', repoId: 'r2', workItem: wi }),
      task({ id: 't2', repoId: 'r2', workItem: null }),
    ];
    const at = (project: string) => {
      const c = attributionContext(
        tasks,
        ghRepos,
        [{ ...gh, project }],
        () => [],
        [],
        dreamsDir,
      );
      return ['t1', 't2'].map((taskId) => attribute(rec({ taskId }), c));
    };
    expect(at('Shop')).toEqual(at('web'));
  });

  it('a task with no work item names its first workspace repository', () => {
    const t = task({ id: 't1', repoId: 'r2', workItem: null });
    expect(attribute(rec({ taskId: 't1' }), ctx([t]))).toMatchObject({
      organization: 'https://github.com/acme',
      project: 'api',
      workItemId: null,
    });
  });

  it("names the repository's name on GitHub once its remote was read, not the folder's", () => {
    rememberGithubRepoName('/src/api', 'api-service');
    rememberGithubRepoName('/src/web', 'web-app');
    const t = task({ id: 't1', repoId: 'r2', workItem: null });
    expect(attribute(rec({ taskId: 't1' }), ctx([t]))).toMatchObject({
      project: 'api-service',
      repo: 'api',
    });
    expect(attribute(rec({ cwd: '/src/api/lib' }), ctx([]))).toMatchObject({
      level: 'repo',
      project: 'api-service',
      repo: 'api',
    });
    expect(
      attribute(
        rec({ tool: 'opencode', cwd: '/data/dreams/r1/d1/wt' }),
        ctx([]),
      ),
    ).toMatchObject({ level: 'dream', project: 'web-app', repo: 'web' });
  });

  it('a repo record and a dream record name their repository', () => {
    expect(attribute(rec({ cwd: '/src/api/lib' }), ctx([]))).toEqual({
      level: 'repo',
      organization: 'https://github.com/acme',
      project: 'api',
      repo: 'api',
    });
    expect(
      attribute(
        rec({ tool: 'opencode', cwd: '/data/dreams/r1/d1/wt' }),
        ctx([]),
      ),
    ).toMatchObject({ level: 'dream', project: 'web', repo: 'web' });
  });
});

describe('costProject', () => {
  const ado = { provider: 'azure-devops', project: 'Shop' } as const;
  const gh = { provider: 'github', project: 'Roadmap' } as const;
  it("is the Azure DevOps connection's project, whatever the item says", () => {
    expect(costProject(ado, { project: 'Other' }, 'web')).toBe('Shop');
  });
  it("is the GitHub item's repository, else the repo, else the connection's", () => {
    expect(costProject(gh, { project: 'web' }, 'api')).toBe('web');
    expect(costProject(gh, { project: null }, 'api')).toBe('api');
    expect(costProject(gh, null, 'api')).toBe('api');
    expect(costProject(gh, null, '')).toBe('Roadmap');
  });
});

const cost = (o: Partial<CostRecord> = {}): CostRecord => ({
  id: 'cc:1',
  tool: 'claude-code',
  provider: 'anthropic',
  vendor: 'claude',
  model: 'claude-sonnet-5-5',
  modelLabel: 'Claude Sonnet 5.5',
  at: '2026-10-12T10:00:00.000Z',
  fast: false,
  inputTokens: 10,
  outputTokens: 10,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  costUsd: 1,
  costEur: 0.92,
  rateId: 'r',
  billable: true,
  attribution: { level: 'none' },
  developer: null,
  shellieVersion: '1.0.0',
  ...o,
});
const taskLevel = cost({
  attribution: {
    level: 'task',
    taskId: 't1',
    organization: 'o',
    project: 'p',
    workItemId: 1,
    workItemTitle: 't',
    workItemType: 'Bug',
    repo: 'web',
  },
});
const repoLevel = cost({
  attribution: { level: 'repo', organization: 'o', project: 'p', repo: 'web' },
});
const noneLevel = cost();

describe('merge', () => {
  it('never lowers attribution', () => {
    expect(merge(taskLevel, noneLevel).attribution.level).toBe('task');
    expect(merge(taskLevel, repoLevel).attribution.level).toBe('task');
    expect(merge(repoLevel, noneLevel).attribution.level).toBe('repo');
    expect(merge(noneLevel, repoLevel).attribution.level).toBe('repo');
    expect(merge(repoLevel, taskLevel).attribution.level).toBe('task');
    expect(merge(undefined, noneLevel)).toEqual(noneLevel);
    // At task level only billable still changes.
    const m = merge(taskLevel, { ...noneLevel, billable: false });
    expect(m.attribution).toEqual(taskLevel.attribution);
    expect(m.billable).toBe(false);
  });

  it('fills in the organization of a repo once it is linked', () => {
    const unlinked = cost({
      attribution: {
        level: 'repo',
        organization: null,
        project: null,
        repo: 'web',
      },
    });
    expect(merge(unlinked, repoLevel).attribution).toEqual(
      repoLevel.attribution,
    );
    // A linked repo is not overwritten by another same-level attribution.
    expect(merge(repoLevel, unlinked).attribution).toEqual(
      repoLevel.attribution,
    );
  });

  it('keeps the larger copy of a re-written message', () => {
    const big = cost({ outputTokens: 500, costUsd: 5, costEur: 4.6 });
    const small = cost({ outputTokens: 20, costUsd: 2, costEur: 1.84 });
    const m = merge(big, small);
    expect(m.outputTokens).toBe(500);
    expect(m.costEur).toBe(4.6);
    expect(merge(small, big).outputTokens).toBe(500);
  });

  it('takes a fresh price for an unpriced copy with the same tokens', () => {
    const unpriced = cost({
      costUsd: null,
      costEur: null,
      rateId: null,
      modelLabel: 'gpt-x',
    });
    const priced = cost({
      costUsd: 2,
      costEur: 1.84,
      rateId: 'r-new',
      modelLabel: 'GPT X',
    });
    const m = merge(unpriced, priced);
    expect(m).toMatchObject({
      costUsd: 2,
      costEur: 1.84,
      rateId: 'r-new',
      modelLabel: 'GPT X',
    });
    // A priced copy is never replaced by an unpriced one.
    expect(merge(priced, unpriced).costEur).toBe(1.84);
  });
});

describe('brain attribution', () => {
  const c = conn('c1', 'https://dev.azure.com/acme', 'Acme');
  const brains = [
    {
      id: 'b1',
      organization: c.organizationUrl,
      project: 'Acme',
      path: '/brains/acme',
    },
  ];
  it('attributes a brain record to the brain', () => {
    const ctx = attributionContext([], [], [c], () => [], brains);
    expect(attribute(rec({ taskId: 'brain:b1' }), ctx)).toEqual({
      level: 'brain',
      brainId: 'b1',
      organization: c.organizationUrl,
      project: 'Acme',
    });
  });
  it('attributes a transcript record by cwd inside the brain folder', () => {
    const ctx = attributionContext([], [], [c], () => [], brains);
    expect(attribute(rec({ cwd: '/brains/acme/wiki' }), ctx)).toMatchObject({
      level: 'brain',
      brainId: 'b1',
    });
    expect(attribute(rec({ cwd: '/brains/other' }), ctx)).toEqual({
      level: 'none',
    });
  });
  it('attributes an OpenCode record with a cwd inside the brain folder to the brain, never billable', () => {
    const ctx = attributionContext([], [], [c], () => [], brains);
    const r = rec({
      id: 'oc:msg_1',
      tool: 'opencode',
      sessionId: 'ses_1',
      model: 'big-pickle',
      provider: 'opencode',
      cwd: '/brains/acme/wiki',
    });
    expect(attribute(r, ctx)).toEqual({
      level: 'brain',
      brainId: 'b1',
      organization: c.organizationUrl,
      project: 'Acme',
    });
    expect(isBrainRecord(r, ctx)).toBe(true);
  });
  it('a task inside a brain folder keeps its usage (by session or task id); a brain: id still wins', () => {
    const t = task({
      id: 't1',
      connectionId: 'c1',
      worktreePath: '/brains/acme/work/t1',
      terminals: [{ id: 'a', kind: 'claude', label: 'C', sessionId: 'S1' }],
    });
    const ctx = attributionContext([t], [], [c], () => [], brains);
    const bySession = rec({ sessionId: 'S1', cwd: '/brains/acme/work/t1' });
    expect(attribute(bySession, ctx)).toMatchObject({
      level: 'task',
      taskId: 't1',
    });
    expect(isBrainRecord(bySession, ctx)).toBe(false);
    const byTaskId = rec({ taskId: 't1', cwd: '/brains/acme/work/t1' });
    expect(attribute(byTaskId, ctx)).toMatchObject({ level: 'task' });
    expect(isBrainRecord(byTaskId, ctx)).toBe(false);
    // An unknown session in the brain folder is the brain's.
    const other = rec({ sessionId: 'X', cwd: '/brains/acme/work/t1' });
    expect(attribute(other, ctx)).toMatchObject({ level: 'brain' });
    expect(isBrainRecord(other, ctx)).toBe(true);
    const brainRun = rec({ taskId: 'brain:b1', sessionId: 'S1' });
    expect(attribute(brainRun, ctx)).toMatchObject({
      level: 'brain',
      brainId: 'b1',
    });
    expect(isBrainRecord(brainRun, ctx)).toBe(true);
  });
  it('an unknown brain id falls back to none', () => {
    const ctx = attributionContext([], [], [c], () => [], brains);
    expect(attribute(rec({ taskId: 'brain:zzz' }), ctx)).toEqual({
      level: 'none',
    });
  });
  it('brain level is frozen like task', () => {
    const b = {
      level: 'brain' as const,
      brainId: 'b1',
      organization: 'o',
      project: 'p',
    };
    expect(raises(b, { level: 'none' })).toBe(false);
    expect(
      raises(b, { level: 'repo', organization: 'o', project: 'p', repo: 'r' }),
    ).toBe(false);
    expect(raises({ level: 'none' }, b)).toBe(true);
    expect(
      raises(
        { level: 'repo', organization: null, project: null, repo: 'r' },
        b,
      ),
    ).toBe(true);
  });
});

describe('dream records', () => {
  const dreamsDir = '/data/dreams';
  const ctx = (extra: Task[] = []) =>
    attributionContext(
      extra,
      [repos[0]!, repo('r3', 'in-dreams', '/data/dreams/r1/d1/wt', 'c1')],
      connections,
      () => [],
      [],
      dreamsDir,
    );
  it('a record inside the dreams folder is a dream, with the repo name from the repo id', () => {
    const r = rec({
      tool: 'opencode',
      cwd: '/data/dreams/r1/2026-11-20-1/wt/src',
    });
    expect(attribute(r, ctx())).toEqual({
      level: 'dream',
      repo: 'web',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      dreamId: '2026-11-20-1',
    });
  });
  it('a dream of a repo without a connection has no project', () => {
    const c = attributionContext(
      [],
      [repo('r9', 'loose', '/src/loose', null)],
      connections,
      () => [],
      [],
      dreamsDir,
    );
    expect(
      attribute(
        rec({ tool: 'opencode', cwd: '/data/dreams/r9/2026-12-10-2/wt' }),
        c,
      ),
    ).toEqual({ level: 'dream', repo: 'loose', dreamId: '2026-12-10-2' });
  });
  it('a dream level is frozen', () => {
    expect(
      raises(
        { level: 'dream', repo: 'web' },
        { level: 'dream', repo: 'web', dreamId: 'd' },
      ),
    ).toBe(false);
  });
  it('wins over a repo rule that matches the same path, and over a task and a brain: id', () => {
    const t = task({
      id: 't1',
      connectionId: 'c1',
      worktreePath: '/data/dreams/r1/d1/wt',
    });
    const r = rec({
      tool: 'opencode',
      taskId: 't1',
      cwd: '/data/dreams/r3/d1/wt',
    });
    expect(attribute(r, ctx([t]))).toEqual({
      level: 'dream',
      repo: 'in-dreams',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      dreamId: 'd1',
    });
    const onRepoPath = rec({ tool: 'opencode', cwd: '/data/dreams/r1/d1/wt' });
    expect(attribute(onRepoPath, ctx())).toEqual({
      level: 'dream',
      repo: 'web',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      dreamId: 'd1',
    });
  });
  it('an unknown repo id gives an empty repo; a sibling folder is not a dream', () => {
    expect(
      attribute(rec({ tool: 'opencode', cwd: '/data/dreams/zz/d/wt' }), ctx()),
    ).toEqual({ level: 'dream', repo: '', dreamId: 'd' });
    expect(
      attribute(
        rec({ tool: 'opencode', cwd: '/data/dreams-old/r1/d/wt' }),
        ctx(),
      ),
    ).toEqual({ level: 'none' });
  });
  it('a task record outside the dreams folder is unchanged', () => {
    const t = task({ id: 't1', connectionId: 'c1' });
    expect(
      attribute(rec({ taskId: 't1', cwd: '/wt/t1' }), ctx([t])),
    ).toMatchObject({ level: 'task', taskId: 't1' });
  });
  it('without a dreams folder nothing is a dream', () => {
    const c = attributionContext([], repos, connections);
    expect(
      attribute(rec({ tool: 'opencode', cwd: '/data/dreams/r1/d/wt' }), c),
    ).toEqual({ level: 'none' });
  });
  it('the setup test call, under the dreams folder, is a dream record', () => {
    expect(
      attribute(
        rec({ tool: 'opencode', cwd: '/data/dreams/.test-abc123/wt' }),
        ctx(),
      ),
    ).toEqual({ level: 'dream', repo: '' });
  });
  it.each([0, 1])(
    'a folder that two brains reach is of the one that was given it, in either order: %i',
    (turn) => {
      const base = realpathSync.native(
        mkdtempSync(path.join(tmpdir(), 'attribute-')),
      );
      const real = path.join(base, 'brain');
      mkdirSync(real);
      const link = path.join(base, 'link');
      symlinkSync(real, link, 'junction');
      const at = { organization: 'o', project: 'p' };
      const brains = [
        { ...at, id: 'linked', path: link },
        { ...at, id: 'given', path: real },
      ];
      if (turn) brains.reverse();
      const c = attributionContext([], [], connections, () => [], brains);
      expect(attribute(rec({ cwd: real }), c)).toMatchObject({
        level: 'brain',
        brainId: 'given',
      });
      rmSync(base, { recursive: true, force: true });
    },
  );
  it('a dream under a symlinked user data folder is a dream: OpenCode stores the real path', () => {
    const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'ledger-')));
    try {
      const real = path.join(base, 'real');
      mkdirSync(path.join(real, 'dreams'), { recursive: true });
      const link = path.join(base, 'link');
      symlinkSync(real, link);
      const c = attributionContext(
        [],
        repos,
        connections,
        () => [],
        [],
        path.join(link, 'dreams'),
      );
      expect(
        attribute(
          rec({
            tool: 'opencode',
            cwd: path.join(real, 'dreams', 'r1', '2026-11-20-1', 'wt'),
          }),
          c,
        ),
      ).toEqual({
        level: 'dream',
        repo: 'web',
        organization: 'https://dev.azure.com/acme',
        project: 'Shop',
        dreamId: '2026-11-20-1',
      });
      // Not made yet (the first ledger pass may run before the first dream): the real path of its parent counts.
      const later = attributionContext(
        [],
        repos,
        connections,
        () => [],
        [],
        path.join(link, 'not-yet'),
      );
      expect(
        attribute(
          rec({
            tool: 'opencode',
            cwd: path.join(real, 'not-yet', 'r1', 'd', 'wt'),
          }),
          later,
        ),
      ).toMatchObject({ level: 'dream', repo: 'web', dreamId: 'd' });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
  it('a dream record is frozen: it never moves to another level', () => {
    const dream = { level: 'dream', repo: 'web' } as const;
    expect(raises(dream, { level: 'none' })).toBe(false);
    expect(
      raises(
        { level: 'repo', organization: null, project: null, repo: 'web' },
        dream,
      ),
    ).toBe(true);
  });
});

describe('bot records', () => {
  const run = { bot: 'triage', itemId: 7, itemTitle: 'Export fails' };
  const ctx = (
    runOf: (connectionId: string, sessionId: string) => typeof run | null = (
      c,
      sid,
    ) => (c === 'c1' && sid === 'ses_bot' ? run : null),
  ) =>
    attributionContext(
      [task({ id: 't1', worktreePath: '/data/bots/c1/work/repos/web' })],
      [repos[0]!, repo('r9', 'inside', '/data/bots/c1/work/repos/web', 'c2')],
      connections,
      () => [],
      [],
      '/data/dreams',
      { dir: '/data/bots', runOf },
    );
  it("a record of a bot's session is the bot's, on its work item", () => {
    const r = rec({
      tool: 'opencode',
      sessionId: 'ses_bot',
      cwd: '/data/bots/c1/work',
    });
    expect(attribute(r, ctx())).toEqual({
      level: 'bot',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      bot: 'triage',
      workItemId: 7,
      workItemTitle: 'Export fails',
    });
  });
  it('a Codex record is the bot’s in the same way, by folder and session', () => {
    const r = rec({
      tool: 'codex',
      sessionId: 'ses_bot',
      cwd: '/data/bots/c1/work',
    });
    expect(attribute(r, ctx())).toMatchObject({ bot: 'triage', workItemId: 7 });
  });
  it('the bots folder wins over a task or repo that has a path inside it', () => {
    const r = rec({
      tool: 'opencode',
      sessionId: 'ses_bot',
      cwd: '/data/bots/c1/work/repos/web/src',
    });
    expect(attribute(r, ctx()).level).toBe('bot');
  });
  it('a run that is not known yet is still a bot record, without a work item', () => {
    const r = rec({
      tool: 'opencode',
      sessionId: 'x',
      cwd: '/data/bots/c1/work',
    });
    expect(attribute(r, ctx())).toEqual({
      level: 'bot',
      organization: 'https://dev.azure.com/acme',
      project: 'Shop',
      bot: '',
      workItemId: null,
      workItemTitle: null,
    });
    const gone = rec({ tool: 'opencode', cwd: '/data/bots/zz/work' });
    expect(attribute(gone, ctx())).toMatchObject({
      level: 'bot',
      organization: '',
      project: '',
    });
  });
  it('a sibling folder is not a bot, and without a bots folder nothing is', () => {
    expect(
      attribute(rec({ tool: 'opencode', cwd: '/data/bots-old/c1/work' }), ctx())
        .level,
    ).toBe('none');
    const plain = attributionContext([], repos, connections);
    expect(
      attribute(rec({ tool: 'opencode', cwd: '/data/bots/c1/work' }), plain)
        .level,
    ).toBe('none');
  });
  it('a bot record is never raised or re-attributed', () => {
    const b = attribute(
      rec({
        tool: 'opencode',
        sessionId: 'ses_bot',
        cwd: '/data/bots/c1/work',
      }),
      ctx(),
    );
    expect(
      raises(b, {
        level: 'task',
        taskId: 't1',
        organization: 'o',
        project: 'p',
        workItemId: 1,
        workItemTitle: null,
        workItemType: null,
        repo: 'web',
      }),
    ).toBe(false);
    expect(raises({ level: 'none' }, b)).toBe(true);
  });

  it('compares a folder with the repos, brains and worktrees once, however many records name it', () => {
    const t = task({ id: 't1', worktreePath: '/src/web.worktrees/t1' });
    const ctx = attributionContext(
      [t],
      repos,
      connections,
      () => [],
      [{ id: 'b1', organization: 'o', project: 'p', path: '/brains/b1' }],
      '/dreams',
    );
    const resolve = vi.spyOn(path, 'resolve');
    try {
      const all = (n: number) =>
        Array.from({ length: n }, (_, i) =>
          attribute(rec({ id: `cc:${i}`, cwd: '/src/web/app' }), ctx),
        );
      const [first] = all(1);
      expect(first).toMatchObject({ level: 'repo', repo: 'web' });
      const once = resolve.mock.calls.length;
      expect(once).toBeGreaterThan(0);
      expect(all(50)).toEqual(Array.from({ length: 50 }, () => first));
      expect(resolve.mock.calls.length).toBe(once);
    } finally {
      resolve.mockRestore();
    }
  });

  it('a remembered folder still goes by the time of each record', () => {
    const during = '2026-10-12T10:00:00.000Z';
    const after = '2026-10-20T10:00:00.000Z';
    const outer = task({
      id: 'outer',
      worktreePath: '/wt/a',
      openPeriods: [{ start: '2026-10-01T00:00:00.000Z', end: null }],
    });
    const inner = task({
      id: 'inner',
      worktreePath: '/wt/a/b',
      openPeriods: [
        { start: '2026-10-10T00:00:00.000Z', end: '2026-10-15T00:00:00.000Z' },
      ],
    });
    const ctx = attributionContext([outer, inner], repos, connections);
    const at = (when: string) =>
      attribute(rec({ tool: 'opencode', cwd: '/wt/a/b/src', at: when }), ctx);
    expect(at(during)).toMatchObject({ taskId: 'inner' });
    expect(at(after)).toMatchObject({ taskId: 'outer' });
    expect(at(during)).toMatchObject({ taskId: 'inner' });
    // Before either was open: no task, so the repo whose worktree it is.
    expect(at('2026-09-01T10:00:00.000Z')).toMatchObject({ level: 'repo' });
  });
});
