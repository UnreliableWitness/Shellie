import {
  bothHaveRoom,
  claudeUsed,
  noneHasRoom,
} from './test-helpers/roomFixture';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../shared/usage';
import type { Repo } from '../shared/types';
import {
  startBlankTask,
  startRepoFor,
  startTaskFor,
  useStartTask,
} from './startTask';
import { useStore } from './store';
import { installFakeApi, noOverrides } from './test-helpers/fakeApi';

const config = {
  ...noOverrides,
  config: {
    base: 'main',
    branch: '{type}/{id}-{slug}',
    copy: [],
    setup: ['npm ci'],
    run: {},
    found: true,
  },
};

describe('startTaskFor', () => {
  it('opens the tabs chosen in Settings', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => ({
        ...defaultSettings(),
        defaultTerminals: {
          claude: false,
          copilot: false,
          opencode: true,
          codex: false,
          shell: false,
        },
      }),
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    await startTaskFor(
      'r1',
      {
        id: '5',
        type: 'Task',
        title: 'Store the address',
        url: null,
        project: null,
      },
      vi.fn(),
    );
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({
      startClaude: false,
      openShell: false,
      openCopilot: false,
      openOpencode: true,
    });
  });

  it('opens only the chosen agent, keeping the shell from Settings', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => ({
        ...defaultSettings(),
        defaultTerminals: {
          claude: true,
          copilot: true,
          opencode: false,
          codex: false,
          shell: true,
        },
      }),
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    await startTaskFor(
      'r1',
      {
        id: '5',
        type: 'Task',
        title: 'Store the address',
        url: null,
        project: null,
      },
      vi.fn(),
      'opencode',
    );
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({
      startClaude: false,
      openShell: true,
      openCopilot: false,
      openOpencode: true,
    });
  });

  it('uses the repo default environment, Development or Test', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'secrets:repoDefault': () => 'test',
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    await startTaskFor(
      'r1',
      {
        id: '5',
        type: 'Task',
        title: 'Store the address',
        url: null,
        project: null,
      },
      vi.fn(),
    );
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({ environment: 'test' });
  });

  it('never starts on UAT or Production, even when a repo default says so', async () => {
    for (const env of ['uat', 'production'] as const) {
      const { calls } = installFakeApi({
        'repos:config': () => config,
        'secrets:repoDefault': () => env,
        'tasks:create': () => ({ id: 't1' }) as never,
      });
      await startTaskFor(
        'r1',
        {
          id: '5',
          type: 'Task',
          title: 'Store the address',
          url: null,
          project: null,
        },
        vi.fn(),
      );
      const input = calls.find((c) => c.channel === 'tasks:create')
        ?.args[0] as Record<string, unknown>;
      expect(input.environment).toBe('development');
      expect(input.environmentConfirmed).toBeUndefined();
    }
  });

  it('refuses with the error when .shellie.yml is broken', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => ({
        ...config,
        fileError: '/r/.shellie.yml: not valid YAML: bad',
      }),
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    const notify = vi.fn();
    const task = await startTaskFor(
      'r1',
      {
        id: '5',
        type: 'Task',
        title: 'Store the address',
        url: null,
        project: null,
      },
      notify,
    );
    expect(task).toBeUndefined();
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      'error',
      '/r/.shellie.yml: not valid YAML: bad',
    );
  });
});

describe('useStartTask', () => {
  const item = { id: '5', type: 'Task', title: 'Store the address', url: null };
  const workItem = { ...item, project: null };
  const stubStore = () => {
    const go = vi.fn();
    const select = vi.fn();
    useStore.setState({ go, select, notify: vi.fn() });
    return { go, select };
  };

  it('opens New task to pick the repo when several share the project', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    const { go } = stubStore();
    const { result } = renderHook(() => useStartTask('r1', item, true));
    await act(() => result.current.start());
    expect(go).toHaveBeenCalledWith({
      kind: 'new-task',
      workItem,
      repoId: 'r1',
    });
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(false);
  });

  it('creates the task with the picked agent, then opens its setup', async () => {
    let release = () => {};
    const created = new Promise<void>((resolve) => (release = resolve));
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': async () => {
        await created;
        return { id: 't1' } as never;
      },
    });
    const { go, select } = stubStore();
    const { result } = renderHook(() => useStartTask('r1', item, false));
    let done: Promise<boolean> | undefined;
    act(() => {
      done = result.current.start('opencode');
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:create')).toBe(true),
    );
    expect(result.current.starting).toBe(true);
    await act(async () => {
      release();
      await done;
    });
    expect(result.current.starting).toBe(false);
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({ repoId: 'r1', workItem, openOpencode: true });
    expect(select).toHaveBeenCalledWith('t1');
    expect(go).toHaveBeenCalledWith({ kind: 'setup', taskId: 't1' });
  });

  it('does nothing without a repo', async () => {
    const { calls } = installFakeApi({
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    const { go, select } = stubStore();
    const { result } = renderHook(() => useStartTask(null, item, false));
    await act(() => result.current.start());
    expect(go).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });
});

describe('startRepoFor', () => {
  const repo = (
    id: string,
    connectionId: string | null,
    discovered = false,
  ): Repo => ({
    id,
    name: id,
    path: `/src/${id}`,
    baseBranch: 'main',
    connectionId,
    configFound: true,
    discovered,
    managed: false,
    overrides: {},
  });
  const repos = [
    repo('loose', null),
    repo('found', 'c1', true),
    repo('api', 'c1'),
    repo('web', 'c1'),
    repo('other', 'c2'),
  ];

  it("is the project's first added repo without a default", () => {
    expect(startRepoFor(repos, [{ id: 'c1' }], 'c1')?.id).toBe('api');
    expect(startRepoFor(repos, [], 'c1')?.id).toBe('api');
  });

  it("is the project's default repository", () => {
    expect(
      startRepoFor(repos, [{ id: 'c1', defaultRepoId: 'web' }], 'c1')?.id,
    ).toBe('web');
  });

  it('ignores a default that is gone, discovered or in another project', () => {
    for (const defaultRepoId of ['ghost', 'found', 'other', 'loose'])
      expect(startRepoFor(repos, [{ id: 'c1', defaultRepoId }], 'c1')?.id).toBe(
        'api',
      );
  });

  it("is the project's last used repository without a default, given the tasks", () => {
    const tasks = [
      { repoId: 'api', createdAt: '2026-12-01T09:00:00.000Z' },
      { repoId: 'web', createdAt: '2026-12-20T09:00:00.000Z' },
      { repoId: 'other', createdAt: '2026-12-21T09:00:00.000Z' },
      { repoId: null, createdAt: '2026-12-21T10:00:00.000Z' },
    ];
    expect(startRepoFor(repos, [{ id: 'c1' }], 'c1', tasks)?.id).toBe('web');
    // The project's default still wins.
    expect(
      startRepoFor(repos, [{ id: 'c1', defaultRepoId: 'api' }], 'c1', tasks)
        ?.id,
    ).toBe('api');
    expect(startRepoFor(repos, [{ id: 'c1' }], 'c1', [])?.id).toBe('api');
  });

  it('is null for a project without repos', () => {
    expect(startRepoFor(repos, [{ id: 'c3' }], 'c3')).toBeNull();
  });
});

describe('which agent a task starts on', () => {
  const item = {
    id: '5',
    type: 'Task',
    title: 'Store the address',
    url: null,
    project: null,
  };
  const begin = async (
    room: () => typeof claudeUsed,
    agent?: 'claude',
    create: () => never = () => ({ id: 't1' }) as never,
  ) => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => defaultSettings(),
      'agents:room': room,
      'tasks:create': create,
    });
    const notify = vi.fn();
    await startTaskFor('r1', item, notify, agent);
    return {
      input: calls.find((c) => c.channel === 'tasks:create')?.args[0],
      notify,
    };
  };

  it('starts on the agent with room, tells it, and keeps why on the task', async () => {
    const { input, notify } = await begin(() => claudeUsed);
    expect(input).toMatchObject({
      startClaude: false,
      openCodex: true,
      openShell: true,
      agentMoved: {
        from: 'claude',
        to: 'codex',
        vendor: 'claude',
        why: 'used',
      },
    });
    expect(notify.mock.calls).toEqual([
      ['info', 'Started on Codex: Claude has used today’s share.'],
    ]);
  });
  it('changes nothing and says nothing while the own agent has room', async () => {
    const { input, notify } = await begin(() => bothHaveRoom);
    expect(input).toMatchObject({ startClaude: true, openCodex: false });
    expect(input).not.toHaveProperty('agentMoved');
    expect(notify).not.toHaveBeenCalled();
  });
  it('never changes an agent that was picked', async () => {
    const { input, notify } = await begin(() => claudeUsed, 'claude');
    expect(input).toMatchObject({ startClaude: true, openCodex: false });
    expect(notify).not.toHaveBeenCalled();
  });
  it('warns and still starts when none has room', async () => {
    const { input, notify } = await begin(() => noneHasRoom);
    expect(input).toMatchObject({ startClaude: true });
    expect(notify.mock.calls[0]).toEqual([
      'warn',
      expect.stringContaining('Claude has nothing left today'),
    ]);
  });
  it('starts as before when the budgets cannot be read', async () => {
    const { input, notify } = await begin(() => {
      throw new Error('Budget is not available');
    });
    expect(input).toMatchObject({ startClaude: true });
    expect(notify).not.toHaveBeenCalled();
  });
  it('does not say that a task started when it did not', async () => {
    const { notify } = await begin(
      () => claudeUsed,
      undefined,
      () => {
        throw new Error('No branch');
      },
    );
    expect(notify.mock.calls.map((c) => c[0])).toEqual(['error']);
  });
});

describe('startBlankTask', () => {
  const repo = (id: string) => ({ id, name: id, connectionId: 'c1' }) as Repo;
  const project = (defaultRepoId?: string) =>
    ({ id: 'c1', name: 'uw', project: 'Shellie', defaultRepoId }) as never;
  const given = (repos: Repo[], connections: never[]) => {
    useStore.setState({
      // The tests above put stand-ins for its actions in the store.
      ...useStore.getInitialState(),
      repos,
      connections,
      connectionId: 'c1',
      tasks: [],
      screen: { kind: 'home' },
    });
    return installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
  };

  it.each([
    ['one repository', [repo('r1')], [project()], 'r1'],
    ['a default one', [repo('r1'), repo('r2')], [project('r2')], 'r2'],
  ])('makes the task at once with %s', async (_w, repos, connections, id) => {
    const { calls } = given(repos, connections);
    await startBlankTask();
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({
      repoId: id,
      name: 'heisenbug',
      branch: 'feature/heisenbug',
      workItem: null,
      proposed: { branch: true },
    });
    expect(useStore.getState().screen).toEqual({ kind: 'setup', taskId: 't1' });
  });

  it.each([
    ['several and no default', [repo('r1'), repo('r2')]],
    ['none', []],
  ])('opens New task on Blank with %s', async (_w, repos) => {
    const { calls } = given(repos, [project()]);
    await startBlankTask();
    expect(useStore.getState().screen).toMatchObject({
      kind: 'new-task',
      blank: true,
    });
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(false);
  });

  it('makes it at once in the only repository when there is no project', async () => {
    const { calls } = given([{ ...repo('r1'), connectionId: null }], []);
    await startBlankTask();
    expect(
      calls.find((c) => c.channel === 'tasks:create')?.args[0],
    ).toMatchObject({ repoId: 'r1', name: 'heisenbug' });
  });

  it('makes one task when it is asked twice', async () => {
    const { calls } = given([repo('r1')], [project()]);
    await Promise.all([startBlankTask(), startBlankTask()]);
    expect(calls.filter((c) => c.channel === 'tasks:create')).toHaveLength(1);
    await startBlankTask();
    expect(calls.filter((c) => c.channel === 'tasks:create')).toHaveLength(2);
  });
});
