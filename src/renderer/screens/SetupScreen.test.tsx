import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SetupState, TaskView } from '../../shared/types';
import { useStore } from '../store';
import { listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi, noOverrides } from '../test-helpers/fakeApi';
import { readingBrain, readingRead } from '../test-helpers/readingFixture';
import { SetupScreen } from './SetupScreen';

const task: TaskView = {
  id: 't1',
  repoId: 'r1',
  name: '',
  workItem: {
    id: '48231',
    type: 'User Story',
    title: 'Show estimated delivery date',
    url: null,
    project: null,
  },
  slug: '48231-show',
  branch: 'feature/48231-show',
  worktreePath: '/src/webshop.worktrees/48231-show',
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'setting-up',
  setup: {
    copy: true,
    commands: ['npm ci'],
    startClaude: true,
    openShell: true,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: 'now',
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: null,
  mainCheckoutEdits: [],
  environment: 'development',
  environmentUntil: null,
  pendingCleanup: [],
  worktreeMissing: false,
};
const state: SetupState = {
  steps: [
    {
      def: { kind: 'fetch', label: 'Fetch base', detail: 'origin/main' },
      status: 'done',
      ms: 400,
    },
    {
      def: {
        kind: 'worktree',
        label: 'Create branch and worktree',
        detail: 'feature/48231-show',
      },
      status: 'running',
    },
    {
      def: {
        kind: 'apm',
        label: 'npm ci',
        detail: 'in worktree',
      },
      status: 'todo',
    },
  ],
  log: ['$ git fetch origin/main'],
  finished: false,
  ok: null,
  failedStep: null,
};

beforeEach(() =>
  useStore.setState({
    repos: [
      {
        id: 'r1',
        name: 'webshop',
        path: '/src/webshop',
        baseBranch: 'main',
        connectionId: null,
        configFound: true,
        discovered: false,
        managed: false,
        overrides: {},
        workItemOnStart: {
          moveToInProgress: true,
          assignToMe: true,
          stateOverrides: {},
        },
      },
    ],
    tasks: [task],
    reading: [],
    connections: [],
    notices: [],
    screen: { kind: 'setup', taskId: 't1' },
  }),
);

/** Opens the fold with the steps and the log. */
const showOutput = async () =>
  userEvent.click(
    await screen.findByRole('button', { name: 'Show what happens' }),
  );
const card = (name: string) => screen.getByRole('listitem', { name });

describe('SetupScreen', () => {
  it('a task that is gone says so on a page, with the way Home', async () => {
    installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="gone" />);
    expect(screen.getByText('This task no longer exists.')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to My work' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });

  it('steps that cannot be read say so, not an empty list, with Try again', async () => {
    let fail = true;
    const a = installFakeApi({
      'tasks:setupState': () => (fail ? Promise.reject(new Error('x')) : state),
    });
    render(<SetupScreen taskId="t1" />);
    expect(
      await screen.findByText('The setup steps could not be read.'),
    ).toBeInTheDocument();
    expect(useStore.getState().notices).toEqual([]);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(
        a.calls.filter((c) => c.channel === 'tasks:setupState').length,
      ).toBe(2),
    );
  });

  it('the way back says where it goes', async () => {
    installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    expect(
      await screen.findByRole('button', { name: 'Back to My work' }),
    ).toBeInTheDocument();
  });

  it('says what to read before starting, when a long read bears on the work item', async () => {
    installFakeApi({
      'tasks:setupState': () => state,
      'brain:forTask': () => listedBrain({ connectionId: 'c1' }),
    });
    useStore.setState({
      reading: [
        readingBrain({
          reads: [
            readingRead({
              work: [{ id: 48231, title: 'Show estimated delivery date' }],
            }),
          ],
        }),
      ],
    });
    render(<SetupScreen taskId="t1" />);
    const before = await screen.findByRole('region', {
      name: 'Before you start',
    });
    expect(
      within(before).getByRole('button', {
        name: /How a return becomes a credit/,
      }),
    ).toBeInTheDocument();
  });

  it('shows the steps and log from the current state, then applies live events', async () => {
    const { emit } = installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    await showOutput();
    expect(
      await screen.findByRole('listitem', {
        name: 'Create branch and worktree',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('$ git fetch origin/main')).toBeInTheDocument();
    expect(screen.getByText('0.4s')).toBeInTheDocument();
    act(() => {
      emit('setup', { taskId: 't1', type: 'log', line: 'Preparing worktree' });
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 1,
        status: 'done',
        ms: 2100,
      });
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 2,
        status: 'running',
      });
    });
    expect(screen.getByText('Preparing worktree')).toBeInTheDocument();
    expect(screen.getByText('2.1s')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: /npm ci/ })).toHaveAttribute(
      'data-status',
      'running',
    );
  });

  it('ignores events for other tasks', async () => {
    const { emit } = installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    await showOutput();
    await screen.findByText('Fetch base');
    act(() =>
      emit('setup', { taskId: 'other', type: 'log', line: 'not mine' }),
    );
    expect(screen.queryByText('not mine')).not.toBeInTheDocument();
  });

  it('offers retry and cancel after a failure', async () => {
    const failed: SetupState = {
      ...state,
      steps: state.steps.map((s, i) => ({
        ...s,
        status: i === 2 ? 'failed' : 'done',
        detail: i === 2 ? 'npm ci exited with code 1' : s.detail,
      })),
      finished: true,
      ok: false,
      failedStep: 2,
    };
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    const { calls } = installFakeApi({
      'tasks:setupState': () => failed,
      'tasks:retrySetup': () => undefined,
      'tasks:cancelSetup': () => undefined,
    });
    render(<SetupScreen taskId="t1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'npm ci failednpm ci exited with code 1',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Retry from npm ci' }),
    );
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.channel === 'tasks:retrySetup' && c.args[0] === 't1',
        ),
      ).toBe(true),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel and remove' }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:cancelSetup')).toBe(true),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });

  const authFailed = (connectionId: string | null): SetupState => ({
    ...state,
    steps: state.steps.map((s, i) => ({
      ...s,
      status: i === 0 ? 'failed' : 'todo',
      detail:
        i === 0
          ? "git fetch --quiet origin main failed (128): fatal: could not read Password for 'https://o@dev.azure.com/o/p/_git/r': terminal prompts disabled"
          : s.detail,
      auth:
        i === 0
          ? { host: 'dev.azure.com', connectionId, path: '/src/webshop' }
          : undefined,
    })),
    finished: true,
    ok: false,
    failedStep: 0,
  });

  it('after a sign-in failure, says to update the token and opens Settings at the connection', async () => {
    useStore.setState({
      tasks: [{ ...task, status: 'setup-failed' }],
      connections: [
        {
          id: 'c1',
          name: 'o',
          organizationUrl: 'https://dev.azure.com/o',
          project: 'p',
          user: null,
          status: 'ok',
          checkedAt: null,
          userUniqueName: null,
          provider: 'azure-devops' as const,
          workItemOnStart: {
            moveToInProgress: true,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    });
    installFakeApi({ 'tasks:setupState': () => authFailed('c1') });
    render(<SetupScreen taskId="t1" />);
    expect(
      await screen.findByText(
        'Git could not sign in to dev.azure.com with your Azure DevOps token. Update the token, then Retry.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Retry from Fetch base' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Update token' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'conn-c1',
    });
  });

  it('after a sign-in failure without a token, says to sign in from a terminal', async () => {
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    installFakeApi({ 'tasks:setupState': () => authFailed(null) });
    render(<SetupScreen taskId="t1" />);
    expect(
      await screen.findByText(
        'Git could not sign in to dev.azure.com. Sign in once from a terminal (run `git fetch` in /src/webshop), then Retry.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Update token' }),
    ).not.toBeInTheDocument();
  });

  it('drops the sign-in hint once the step runs again', async () => {
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    const { emit } = installFakeApi({
      'tasks:setupState': () => authFailed(null),
    });
    render(<SetupScreen taskId="t1" />);
    await screen.findByText(/Git could not sign in/);
    act(() =>
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 0,
        status: 'running',
      }),
    );
    expect(screen.queryByText(/Git could not sign in/)).not.toBeInTheDocument();
  });

  it('for a failed reopen, cancelling puts the task back on its Done page', async () => {
    useStore.setState({
      tasks: [{ ...task, status: 'setup-failed', reopen: { from: null } }],
    });
    const { calls } = installFakeApi({
      'tasks:setupState': () => ({ ...state, finished: true, ok: false }),
      'tasks:cancelSetup': () => undefined,
    });
    render(<SetupScreen taskId="t1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Reopening failed.*goes back to Done/,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel reopen' }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:cancelSetup')).toBe(true),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
    expect(useStore.getState().selectedTaskId).toBe('t1');
  });

  it('jumps to the task page when setup finishes successfully', async () => {
    const { emit } = installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    await screen.findByText('Getting the code');
    act(() => emit('setup', { taskId: 't1', type: 'finished', ok: true }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'task' }),
    );
    expect(useStore.getState().selectedTaskId).toBe('t1');
  });

  it('replays events that arrive before the snapshot, without duplicating log lines', async () => {
    let resolve!: (s: SetupState) => void;
    const deferred = new Promise<SetupState>((r) => (resolve = r));
    const { emit } = installFakeApi({ 'tasks:setupState': () => deferred });
    render(<SetupScreen taskId="t1" />);
    act(() => {
      emit('setup', { taskId: 't1', type: 'log', line: 'early line' });
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 2,
        status: 'running',
      });
    });
    await act(async () =>
      resolve({ ...state, log: [...state.log, 'early line'] }),
    );
    await showOutput();
    expect(screen.getAllByText('early line')).toHaveLength(1);
    expect(screen.getByRole('listitem', { name: /npm ci/ })).toHaveAttribute(
      'data-status',
      'running',
    );
  });

  it('navigates to the task page on mount when setup already finished', async () => {
    installFakeApi({
      'tasks:setupState': () => ({ ...state, finished: true, ok: true }),
    });
    render(<SetupScreen taskId="t1" />);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'task' }),
    );
    expect(useStore.getState().selectedTaskId).toBe('t1');
  });

  it('clears the failure state once the failed step runs again', async () => {
    const failed: SetupState = {
      ...state,
      steps: state.steps.map((s, i) => ({
        ...s,
        status: i === 2 ? 'failed' : 'done',
        detail: i === 2 ? 'npm ci exited with code 1' : s.detail,
      })),
      finished: true,
      ok: false,
      failedStep: 2,
    };
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    const { emit } = installFakeApi({
      'tasks:setupState': () => failed,
      'tasks:retrySetup': () => undefined,
    });
    render(<SetupScreen taskId="t1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Retry from npm ci' }),
    );
    act(() => {
      // main broadcasts tasks:changed (status setting-up) before the step events
      useStore.setState({ tasks: [{ ...task, status: 'setting-up' }] });
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 2,
        status: 'running',
      });
    });
    expect(screen.queryByText(/Setup failed/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Retry from/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('npm ci exited with code 1'),
    ).not.toBeInTheDocument();
  });

  it('offers a plain Retry for a setup-failed task with no setup state (after a relaunch)', async () => {
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    const { calls } = installFakeApi({
      'tasks:setupState': () => null,
      'tasks:retrySetup': () => undefined,
    });
    render(<SetupScreen taskId="t1" />);
    expect(screen.getByText(/Setup failed/)).toBeInTheDocument();
    expect(screen.queryByText(/Setting up your task/)).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.channel === 'tasks:retrySetup' && c.args[0] === 't1',
        ),
      ).toBe(true),
    );
  });

  const recorded = {
    branch: 'feature/48231-show',
    base: 'origin/main',
    copy: ['.env'],
    commands: ['npm ci'],
    apm: null,
    tabs: ['Claude Code', 'zsh'],
    run: [],
    workItem: { move: 'Active', assign: true },
    editor: null,
    brain: null,
  };

  it('shows what the task gets from its own record, not the current settings', async () => {
    useStore.setState({
      tasks: [{ ...task, setup: { ...task.setup, summary: recorded } }],
    });
    installFakeApi({
      'tasks:setupState': () => state,
      'repos:config': () => ({
        config: {
          base: 'main',
          branch: '{type}/{id}-{slug}',
          copy: ['.env.local'],
          setup: ['pnpm install'],
          run: {},
          found: true,
        },
        ...noOverrides,
      }),
    });
    render(<SetupScreen taskId="t1" />);
    expect(await screen.findByText('Getting the code')).toBeInTheDocument();
    expect(card('Code')).toHaveTextContent('Busy');
    expect(card('Code')).toHaveTextContent('.env');
    expect(card('Code')).not.toHaveTextContent('.env.local');
    expect(card('Work item')).toHaveTextContent('Moves to Active');
    expect(card('Brain')).toHaveTextContent('None for this project');
    expect(card('Agents')).toHaveTextContent('npm ci');
    expect(screen.queryByText('pnpm install')).not.toBeInTheDocument();
  });

  it('keeps the steps and the log behind a fold, and nothing to cancel, while it is busy', async () => {
    installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    await screen.findByText('Getting the code');
    expect(screen.queryByText('$ git fetch origin/main')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /Cancel|Retry/ })).toBeNull();
    await showOutput();
    expect(screen.getByText('$ git fetch origin/main')).toBeInTheDocument();
  });

  it('opens the fold on a failure, also when the person closed it before', async () => {
    const { emit } = installFakeApi({ 'tasks:setupState': () => state });
    render(<SetupScreen taskId="t1" />);
    await showOutput();
    await userEvent.click(
      screen.getByRole('button', { name: 'Show what happens' }),
    );
    expect(screen.queryByText('$ git fetch origin/main')).toBeNull();
    act(() => {
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 1,
        status: 'failed',
        detail: 'the folder is there already',
      });
      useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    });
    expect(screen.getByText('$ git fetch origin/main')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The branch and its folder could not be made' +
        'the folder is there already',
    );
    expect(card('Code')).toHaveTextContent('Failed');
  });

  const failAt = (index: number, detail: string) => ({
    ...state,
    steps: state.steps.map((s, i) => ({
      ...s,
      status:
        i < index
          ? ('done' as const)
          : i === index
            ? ('failed' as const)
            : ('todo' as const),
      detail: i === index ? detail : undefined,
    })),
    finished: true,
    ok: false,
    failedStep: index,
  });

  it('opens the fold again when it fails a second time', async () => {
    useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] });
    installFakeApi({ 'tasks:setupState': () => failAt(0, 'no network') });
    render(<SetupScreen taskId="t1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'What happened' }),
    );
    expect(screen.queryByText('$ git fetch origin/main')).toBeNull();
    act(() =>
      useStore.setState({ tasks: [{ ...task, status: 'setting-up' }] }),
    );
    act(() =>
      useStore.setState({ tasks: [{ ...task, status: 'setup-failed' }] }),
    );
    expect(screen.getByText('$ git fetch origin/main')).toBeInTheDocument();
  });

  it('a retry that still makes its plan shows no failure', async () => {
    installFakeApi({ 'tasks:setupState': () => failAt(0, 'no network') });
    render(<SetupScreen taskId="t1" />);
    expect(await screen.findByText('Getting the code')).toBeInTheDocument();
    expect(card('Code')).not.toHaveTextContent('Failed');
    expect(screen.queryByText('no network')).toBeNull();
  });

  it('reads the steps again when the page was open before there were any', async () => {
    let now: SetupState | null = null;
    const { emit } = installFakeApi({ 'tasks:setupState': () => now });
    render(<SetupScreen taskId="t1" />);
    expect(
      await screen.findByText('Getting your task ready'),
    ).toBeInTheDocument();
    now = state;
    act(() =>
      emit('setup', {
        taskId: 't1',
        type: 'step',
        index: 1,
        status: 'running',
      }),
    );
    expect(await screen.findByText('Getting the code')).toBeInTheDocument();
    expect(card('Code')).toHaveTextContent('Busy');
  });

  it('keeps a warning when a retry passes its step as done', async () => {
    const warned: SetupState = {
      ...state,
      steps: [{ ...state.steps[0], status: 'warn', detail: 'not now' }],
    };
    const { emit } = installFakeApi({ 'tasks:setupState': () => warned });
    render(<SetupScreen taskId="t1" />);
    expect(await screen.findByText('not now')).toBeInTheDocument();
    act(() =>
      emit('setup', { taskId: 't1', type: 'step', index: 0, status: 'done' }),
    );
    expect(card('Code')).toHaveTextContent('Look at this');
  });
});
