import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskView } from '../shared/types';
import { useStore } from './store';
import { installFakeApi, noOverrides } from './test-helpers/fakeApi';
import { App, Shell } from './App';
import './test-helpers/pagesFirst';
import { loadPages } from './pagesLoader';

vi.mock('./components/TerminalView', () => ({ TerminalView: () => null }));

const task: TaskView = {
  id: 'a',
  repoId: 'r1',
  name: '',
  workItem: {
    id: '48213',
    type: 'Bug',
    title: 'Broken checkout',
    url: null,
    project: null,
  },
  slug: 'a',
  branch: 'bugfix/48213-broken-checkout',
  worktreePath: '/w/a',
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'ready',
  setup: {
    copy: false,
    commands: [],
    startClaude: false,
    openShell: false,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: 'now',
  finishedAt: null,
  worktreeMissing: false,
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
};
const repo = {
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
};

// The pages come just after the launch; these tests are about the app once they are there.
beforeAll(loadPages);

beforeEach(() =>
  useStore.setState({
    repos: [],
    tasks: [],
    connections: [],
    notices: [],
    selectedTaskId: null,
    previous: null,
    screen: { kind: 'sprint' },
  }),
);

/** A full-page screen renders in the content area next to the nav, never on top of it. */
function expectFullPage() {
  expect(document.querySelector('.overlay, .dialog')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  const content = screen.getByRole('main');
  expect(content).toHaveClass('content');
  expect(screen.getByRole('navigation', { name: 'Tasks' }).parentElement).toBe(
    content.parentElement,
  );
  return content;
}

describe('App', () => {
  it('loads repos and tasks on start and shows notices pushed from main', async () => {
    const { calls, emit } = installFakeApi();
    render(<App />);
    expect(
      screen.getByRole('navigation', { name: 'Tasks' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.map((c) => c.channel).sort()).toEqual([
        'activity:working',
        'app:whatsNew',
        'attention:get',
        'attention:view',
        'bot:onItems',
        'bot:work',
        'brain:list',
        'brain:pendingJoin',
        'brainAsk:load',
        'budget:today',
        'budget:unattended',
        'connections:list',
        'home:get',
        'pulse:get',
        'pulse:get',
        'reading:get',
        'repos:list',
        'runs:pending',
        'settings:get',
        'setup:cached',
        'tasks:list',
        'time:focus',
        'update:needsMove',
        'update:status',
        'usage:receiverStatus',
      ]),
    );
    emit('notice', { level: 'warn', message: 'state.json was unreadable' });
    expect(
      await screen.findByText('state.json was unreadable'),
    ).toBeInTheDocument();
  });

  it('gives a notice from main the button to where it points', async () => {
    const { emit } = installFakeApi();
    render(<App />);
    await screen.findAllByRole('status');
    emit('notice', {
      level: 'error',
      message: 'Setup stopped at npm ci.',
      go: { kind: 'setup', taskId: 't1' },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open setup' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'setup', taskId: 't1' });
    emit('notice', {
      level: 'warn',
      message: 'AI usage capture is off.',
      go: { kind: 'settings', section: 'cost' },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Settings' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'cost',
    });
  });

  it('marks a notice from main that leads somewhere as one that leaves by itself', async () => {
    const { emit } = installFakeApi();
    render(<App />);
    await screen.findAllByRole('status');
    emit('notice', {
      level: 'error',
      message: 'Setup stopped at npm ci.',
      go: { kind: 'setup', taskId: 't1' },
    });
    emit('notice', {
      level: 'warn',
      message: 'The time could not be written.',
      go: { kind: 'task', taskId: 't1' },
    });
    await screen.findByText('The time could not be written.');
    expect(useStore.getState().notices.map((n) => n.action?.fades)).toEqual([
      true,
      true,
    ]);
  });

  it('opens the join screen for a join link, live or from a cold start', async () => {
    const { emit } = installFakeApi({
      'brain:pendingJoin': () => 'shellie://join?cold',
      'brain:previewJoin': () => ({
        name: 'Acme',
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'Shellie',
        connectionId: 'c1',
        needsToken: false,
        alreadyHave: false,
      }),
    });
    render(<App />);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'brain-join',
        link: 'shellie://join?cold',
      }),
    );
    act(() => emit('brain:openJoin', { link: 'shellie://join?live' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'shellie://join?live',
    });
  });

  it('tells main which task is on screen for time tracking', async () => {
    const { calls } = installFakeApi({
      'repos:list': () => [repo],
      'tasks:list': () => [task],
    });
    render(<App />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:list')).toBe(true),
    );
    const focus = () =>
      calls.filter((c) => c.channel === 'time:focus').map((c) => c.args);
    act(() => {
      useStore.getState().select('a');
      useStore.getState().go({ kind: 'task' });
    });
    // Once on mount (Sprint: no task), then on each change.
    await waitFor(() => expect(focus()).toEqual([[null], ['a']]));
    act(() => useStore.getState().go({ kind: 'sprint' }));
    await waitFor(() => expect(focus()).toEqual([[null], ['a'], [null]]));
  });

  it('lands on Sprint at startup without selecting a task', async () => {
    const { calls } = installFakeApi({
      'repos:list': () => [repo],
      'tasks:list': () => [task],
    });
    render(<App />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:list')).toBe(true),
    );
    expect(
      await screen.findByRole('button', { name: /Broken checkout/ }),
    ).not.toHaveAttribute('aria-current');
    expect(useStore.getState().selectedTaskId).toBeNull();
    expect(
      within(screen.getByRole('main')).getByRole('heading', {
        name: 'Sprint',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Connect Azure DevOps in Settings/),
    ).toBeInTheDocument();
  });
});

describe('without a header bar', () => {
  it('has no banner and no breadcrumb; a page gets an empty title strip and a task its tab row', () => {
    installFakeApi();
    useStore.setState({
      screen: { kind: 'home' },
      tasks: [],
      selectedTaskId: null,
    });
    const { container, unmount } = render(<Shell />);
    expect(container.querySelector('header.headerbar')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
    expect(container.querySelector('.titlestrip')).not.toBeNull();
    unmount();
    useStore.setState({
      screen: { kind: 'task' },
      tasks: [{ ...task, status: 'ready' }],
      selectedTaskId: task.id,
    });
    const shown = render(<Shell />);
    expect(shown.container.querySelector('.taskbar')).not.toBeNull();
    expect(shown.container.querySelector('.titlestrip')).toBeNull();
    useStore.setState({
      screen: { kind: 'home' },
      tasks: [],
      selectedTaskId: null,
    });
  });
});

describe('first page', () => {
  const fresh = {
    dismissedAt: null,
    agentsCheckedAt: null,
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
  };
  const withOnboarding = (onboarding: typeof fresh) => async () => {
    const { defaultSettings } = await import('../shared/usage');
    return { ...defaultSettings(), onboarding };
  };
  beforeEach(() =>
    useStore.setState({ screen: { kind: 'home' }, settings: null }),
  );

  it('a fresh install opens on Get started', async () => {
    installFakeApi({ 'settings:get': withOnboarding(fresh) });
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Welcome to Shellie' }),
    ).toBeInTheDocument();
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });

  it('with a repository it opens on Home', async () => {
    const { calls } = installFakeApi({
      'settings:get': withOnboarding(fresh),
      'repos:list': () => [repo],
    });
    render(<App />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'settings:get')).toBe(true),
    );
    await waitFor(() => expect(useStore.getState().settings).not.toBeNull());
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });

  it('a connection without a repository still opens Get started, with Connect done and Agents to do', async () => {
    installFakeApi({
      'settings:get': withOnboarding(fresh),
      'connections:list': () => [
        {
          id: 'c1',
          name: 'uw',
          organizationUrl: 'https://dev.azure.com/uw',
          project: 'Shellie',
          user: 'D',
          status: 'ok',
          checkedAt: null,
          userUniqueName: null,
          provider: 'azure-devops',
          workItemOnStart: {
            moveToInProgress: true,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    });
    render(<App />);
    const connect = await screen.findByRole('region', {
      name: 'Connect your project',
    });
    expect(within(connect).getByLabelText('Done')).toBeInTheDocument();
    const agents = screen.getByRole('region', { name: 'This computer' });
    expect(within(agents).queryByLabelText('Done')).toBeNull();
    expect(within(agents).getByRole('button', { name: 'Open' })).toHaveClass(
      'btn-primary',
    );
  });
});

describe('full pages', () => {
  it('renders New task as a page and Escape returns to the previous page', async () => {
    installFakeApi({
      'repos:config': () => ({
        worktreeRoot: '/src/webshop.worktrees',
        ...noOverrides,
        config: {
          base: 'main',
          branch: '{type}/{id}-{slug}',
          copy: [],
          setup: [],
          run: {},
          found: true,
        },
      }),
    });
    useStore.setState({ repos: [repo] });
    useStore.getState().go({ kind: 'settings' });
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'New task' }));
    const content = expectFullPage();
    expect(
      within(content).getByRole('heading', { name: 'New task' }),
    ).toBeInTheDocument();
    expect(
      within(content).getByRole('tab', { name: 'Enter by hand' }),
    ).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(useStore.getState().screen).toEqual({ kind: 'settings' });
  });

  it('New task ignores Escape during an IME composition and inside a select', async () => {
    installFakeApi({
      'repos:config': () => ({
        worktreeRoot: '/src/webshop.worktrees',
        ...noOverrides,
        config: {
          base: 'main',
          branch: '{type}/{id}-{slug}',
          copy: [],
          setup: [],
          run: {},
          found: true,
        },
      }),
    });
    useStore.setState({ repos: [repo] });
    useStore.getState().go({ kind: 'new-task' });
    render(<Shell />);
    const content = expectFullPage();
    const input = within(content).getAllByRole('textbox')[0];
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(useStore.getState().screen.kind).toBe('new-task');
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 });
    expect(useStore.getState().screen.kind).toBe('new-task');
    const select = within(content).getAllByRole('combobox')[0];
    fireEvent.keyDown(select, { key: 'Escape' });
    expect(useStore.getState().screen.kind).toBe('new-task');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useStore.getState().screen.kind).not.toBe('new-task');
  });

  it('renders Finish as a page and Back to task returns to the task', async () => {
    installFakeApi({
      'tasks:finishChecks': () => ({
        uncommitted: [],
        unpushed: 0,
        runningTerminals: 0,
        workspaces: [],
      }),
    });
    useStore.setState({ repos: [repo], tasks: [task] });
    useStore.getState().openTask('a');
    useStore.getState().go({ kind: 'finish', taskId: 'a' });
    render(<Shell />);
    const content = expectFullPage();
    expect(
      within(content).getByRole('heading', { name: 'Finish task' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to task' }));
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });
});
