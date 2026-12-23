import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAK_IN_BRANCH, LEAK_UNCHECKED } from '../../shared/secrets';
import {
  type Connection,
  ConnectionSchema,
  type Repo,
  type Task,
} from '../../shared/types';
import { taskWorkspaces } from '../../shared/workspaces';
import { branchLeaks } from '../secrets/leakScan';
import { AdoClient } from '../services/AdoClient';
import { NoopTelemetry } from '../telemetry/AppInsightsClient';
import { testTask } from '../test-helpers/task';
import { azurePulls } from '../trackers/azure/pulls';
import type { GitHubClient } from '../trackers/github/GitHubClient';
import { githubPulls } from '../trackers/github/pulls';
import type { PullsPart } from '../trackers/Tracker';
import { setWorkspace } from './taskOps';
import { createTaskPulls, LeakError, type PullAsk } from './taskPulls';

vi.mock('../secrets/leakScan', () => ({ branchLeaks: vi.fn() }));
beforeEach(() => {
  vi.mocked(branchLeaks).mockReset().mockResolvedValue(null);
});

const ADO = ConnectionSchema.parse({
  id: 'c1',
  name: 'Shop',
  organizationUrl: 'https://dev.azure.com/contoso',
  project: 'P',
  user: null,
  status: 'ok',
  checkedAt: null,
});
const GITHUB: Connection = {
  ...ADO,
  organizationUrl: 'https://github.com/contoso',
  provider: 'github',
};

type PullInfo = Awaited<ReturnType<PullsPart['create']>>;
type Pulls = Pick<PullsPart, 'findOpen' | 'create' | 'updateDescription'>;

/** A task in repositories web (its home), api and docs, all of one connection. */
function make(
  o: { connection?: Connection; pulls?: Pulls; secret?: string } = {},
) {
  const connection = o.connection ?? ADO;
  const extra = (id: string, repoId: string) => ({
    id,
    repoId,
    branch: 'feature/1-x',
    worktreePath: `/w/${repoId}`,
    baseRef: 'origin/main',
    baseSha: null,
    source: 'detected' as const,
    summary: null,
    pullRequest: null,
    reopen: null,
    dropped: false,
  });
  const task: Task = testTask({
    repoId: 'web',
    worktreePath: '/w/web',
    extraWorkspaces: [extra('x1', 'api'), extra('x2', 'docs')],
  });
  let next = 1;
  const create = vi.fn(
    async (
      repo: { name: string },
      input: Parameters<PullsPart['create']>[1],
    ): Promise<PullInfo> => {
      const id = next++;
      return {
        id,
        url: `https://example.test/${repo.name}/${id}`,
        repositoryId: repo.name,
        status: 'active',
        isDraft: input.isDraft ?? true,
      };
    },
  );
  const findOpen = vi.fn(async (): Promise<PullInfo | null> => null);
  const updateDescription = vi.fn(async () => {});
  const push = vi.fn(async (_worktree: string) => {});
  const resolveBase = vi.fn(async (): Promise<string | null> => 'base');
  const event = vi.fn();
  const patchWorkspace = vi.fn(
    async (
      _task: string,
      id: string,
      patch: Parameters<typeof setWorkspace>[2],
    ) => setWorkspace(task, id, patch),
  );
  const host =
    connection.provider === 'github'
      ? 'https://github.com/contoso/'
      : 'https://dev.azure.com/contoso/P/_git/';
  const repo = (id: string) =>
    ({ id, name: id, path: `/r/${id}`, connectionId: connection.id }) as Repo;
  const pulls = createTaskPulls({
    ops: { taskById: () => task, patchWorkspace },
    git: {
      remotes: async () => ['origin'],
      remoteUrl: async (p) => host + p.slice('/r/'.length),
      remoteBranchExists: async () => true,
      resolveBase,
      push,
    },
    repos: {
      get: repo,
      list: () => ['web', 'api', 'docs'].map(repo),
      repoName: (id) => id,
    },
    connections: { get: () => connection, find: () => connection },
    trackers: {
      tracker: () => ({
        pulls: o.pulls ?? { findOpen, create, updateDescription },
      }),
    },
    secrets: {
      allValues: () =>
        o.secret ? [{ name: 'KEY', value: o.secret, env: 'production' }] : [],
    },
    telemetry: { ...NoopTelemetry, event },
    rememberSensitive: () => {},
  });
  /** What Finish and a bot ask for: every workspace as the task has it now. */
  const asks = (over: Partial<PullAsk> = {}): PullAsk[] =>
    taskWorkspaces(task).map((workspace) => ({
      workspace,
      action: 'pr',
      summary: null,
      text: null,
      confirmLeak: false,
      ...over,
    }));
  return {
    task,
    home: () => taskWorkspaces(task)[0],
    pulls,
    asks,
    create,
    findOpen,
    updateDescription,
    push,
    resolveBase,
    event,
    patchWorkspace,
  };
}

const plain = { text: null, confirmLeak: false };

/** What each tracker sends to create a pull request, as its own client writes it. */
function azure() {
  const sent: { isDraft?: boolean }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ pullRequestId: 7, status: 'active' });
    }
    return Response.json(
      String(url).includes('/pullrequests') ? { value: [] } : { id: 'repo-1' },
    );
  }) as typeof fetch;
  const client = new AdoClient(ADO.organizationUrl, async () => 't', fetchImpl);
  return { sent, pulls: azurePulls(client, ADO.organizationUrl) };
}
function github() {
  const sent: { draft?: boolean }[] = [];
  const rest = async (method: string, _path: string, body?: unknown) => {
    if (method !== 'POST') return [];
    sent.push(body as { draft?: boolean });
    return { number: 7, state: 'open', html_url: 'https://example.test/7' };
  };
  const pulls = githubPulls(
    { rest } as unknown as GitHubClient,
    {
      owner: 'contoso',
      ownerKind: 'organization',
      board: null,
      repos: async () => [],
    },
    async () => 'me',
  );
  return { sent, pulls };
}

describe('open', () => {
  it('asks the tracker for nothing about drafts when it is left out', async () => {
    const t = make();
    await t.pulls.open(t.task, t.home(), null, plain);
    expect(t.create).toHaveBeenCalledTimes(1);
    expect(t.create.mock.calls[0][1]).toEqual({
      source: 'feature/1-x',
      target: 'main',
      title: expect.any(String),
      description: expect.any(String),
      item: null,
    });
    expect(t.create.mock.calls[0][1]).not.toHaveProperty('isDraft');
  });

  it('makes a draft on Azure DevOps, and a published one for draft: false', async () => {
    const { sent, pulls } = azure();
    const t = make({ pulls });
    await t.pulls.open(t.task, t.home(), null, plain);
    await t.pulls.open(t.task, t.home(), null, { ...plain, draft: false });
    expect(sent.map((b) => b.isDraft)).toEqual([true, false]);
  });

  it('makes a draft on GitHub, and a published one for draft: false', async () => {
    const { sent, pulls } = github();
    const t = make({ connection: GITHUB, pulls });
    await t.pulls.open(t.task, t.home(), null, plain);
    await t.pulls.open(t.task, t.home(), null, { ...plain, draft: false });
    expect(sent.map((b) => b.draft)).toEqual([true, false]);
  });

  it('pushes nothing when the branch adds a stored value', async () => {
    vi.mocked(branchLeaks).mockResolvedValue('production');
    const t = make({ secret: 'a-stored-value-9f2c' });
    const e = await t.pulls
      .open(t.task, t.home(), null, plain)
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LeakError);
    expect(e).toMatchObject({
      kind: 'found',
      message: `${LEAK_IN_BRANCH}; not pushed`,
    });
    expect(t.push).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
    await t.pulls.open(t.task, t.home(), null, { ...plain, confirmLeak: true });
    expect(t.push).toHaveBeenCalledTimes(1);
  });

  it('pushes nothing when the branch could not be checked', async () => {
    const t = make({ secret: 'a-stored-value-9f2c' });
    const unchecked = {
      name: 'LeakError',
      kind: 'unchecked',
      message: `${LEAK_UNCHECKED}; not pushed`,
    };
    t.resolveBase.mockResolvedValueOnce(null);
    await expect(
      t.pulls.open(t.task, t.home(), null, plain),
    ).rejects.toMatchObject(unchecked);
    vi.mocked(branchLeaks).mockRejectedValue(new Error('git failed'));
    await expect(
      t.pulls.open(t.task, t.home(), null, plain),
    ).rejects.toMatchObject(unchecked);
    expect(t.push).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
  });
});

describe('openAll', () => {
  it('asks right before each push whether it may, and goes on with the others', async () => {
    const t = make();
    const mayPush = vi.fn(async (w: { repoId: string }) => {
      const before = w.repoId === 'web' ? 0 : 1;
      expect(t.push).toHaveBeenCalledTimes(before);
      if (w.repoId === 'api') throw new Error('Not there.');
    });
    const rows = await t.pulls.openAll(t.task.id, t.asks(), { mayPush });
    expect(rows.map((r) => r.result)).toMatchObject([
      { ok: true },
      { ok: false, error: 'Not there.', pushed: false },
      { ok: true },
    ]);
    expect(mayPush).toHaveBeenCalledTimes(3);
    expect(t.push).toHaveBeenCalledTimes(2);
  });

  it('stores each pull request, goes on past a failed row and links the new ones', async () => {
    const t = make();
    t.push.mockImplementation(async (worktree) => {
      if (worktree === '/w/api') throw new Error('rejected');
    });
    const opened = vi.fn();
    const rows = await t.pulls.openAll('t1', t.asks(), { opened });
    expect(rows.map((r) => [r.result.ok, r.result.error])).toEqual([
      [true, null],
      [false, 'rejected'],
      [true, null],
    ]);
    expect(t.task.pullRequest?.id).toBe(1);
    expect(t.task.extraWorkspaces.map((w) => w.pullRequest?.id)).toEqual([
      undefined,
      2,
    ]);
    expect(opened.mock.calls.map(([ref]) => ref.id)).toEqual([1, 2]);
    expect(t.updateDescription.mock.calls).toEqual([
      [
        { place: 'P', name: 'web' },
        1,
        expect.stringContaining('https://example.test/docs/2'),
      ],
      [
        { place: 'P', name: 'docs' },
        2,
        expect.stringContaining('https://example.test/web/1'),
      ],
    ]);
    expect(t.event).toHaveBeenCalledWith('pr.failed', { kind: 'git' });
  });

  it('opens only the failed row when told to keep the others', async () => {
    const t = make();
    t.push.mockImplementation(async (worktree) => {
      if (worktree === '/w/api') throw new Error('rejected');
    });
    const first = await t.pulls.openAll('t1', t.asks());
    t.push.mockImplementation(async () => {});
    t.create.mockClear();
    t.findOpen.mockClear();
    const keep = new Map(
      first.flatMap(({ result: r }) =>
        r.pullRequest ? [[r.workspaceId, r.pullRequest.id]] : [],
      ),
    );
    const rows = await t.pulls.openAll('t1', t.asks(), { keep });
    expect(t.create.mock.calls.map(([repo]) => repo.name)).toEqual(['api']);
    expect(t.findOpen).toHaveBeenCalledTimes(1);
    expect(rows.map((r) => r.result.pullRequest)).toEqual([
      { id: 1, url: 'https://example.test/web/1', linked: true },
      { id: 3, url: 'https://example.test/api/3', linked: false },
      { id: 2, url: 'https://example.test/docs/2', linked: true },
    ]);
  });

  it('looks at what is open now without keep, and never gives back a closed one', async () => {
    const t = make();
    await t.pulls.openAll('t1', t.asks());
    // The home's pull request is still open; the others were closed since.
    const open = { ...t.task.pullRequest! };
    t.findOpen.mockResolvedValueOnce(open);
    t.create.mockClear();
    const rows = await t.pulls.openAll('t1', t.asks());
    expect(t.findOpen).toHaveBeenCalledTimes(6);
    expect(t.create.mock.calls.map(([repo]) => repo.name)).toEqual([
      'api',
      'docs',
    ]);
    expect(rows.map((r) => r.result.pullRequest)).toMatchObject([
      { id: 1, linked: true },
      { id: 4, linked: false },
      { id: 5, linked: false },
    ]);
  });

  it('only pushes a row that asks for no pull request, and says what a leak was', async () => {
    const t = make({ secret: 'a-stored-value-9f2c' });
    vi.mocked(branchLeaks).mockResolvedValueOnce('production');
    const rows = await t.pulls.openAll('t1', t.asks({ action: 'push' }));
    expect(rows.map((r) => r.result.leak)).toEqual([
      'found',
      undefined,
      undefined,
    ]);
    expect(rows.map((r) => r.result.pushed)).toEqual([false, true, true]);
    expect(t.create).not.toHaveBeenCalled();
    expect(t.event).not.toHaveBeenCalledWith('pr.failed', expect.anything());
  });

  it('gives a failed link of the descriptions as a warning, not a failure', async () => {
    const t = make();
    t.updateDescription.mockRejectedValueOnce(new Error('offline'));
    const rows = await t.pulls.openAll('t1', t.asks());
    expect(rows.map((r) => [r.result.ok, r.linkError])).toEqual([
      [true, 'offline'],
      [true, null],
      [true, null],
    ]);
  });
});
