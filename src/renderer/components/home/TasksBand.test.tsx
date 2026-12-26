import { claudeUsed } from '../../test-helpers/roomFixture';
import { defaultSettings } from '../../../shared/usage';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HomeSnapshot } from '../../../shared/home';
import type { Repo, TaskView } from '../../../shared/types';
import { useStore } from '../../store';
import { installFakeApi, noOverrides } from '../../test-helpers/fakeApi';
import { TasksBand, UpNextBand } from './TasksBand';

const repo = {
  id: 'r1',
  name: 'web',
  connectionId: 'c1',
  discovered: false,
  overrides: {},
} as Repo;
const task = (over: Partial<TaskView>): TaskView =>
  ({
    id: 't1',
    repoId: 'r1',
    connectionId: 'c1',
    name: '',
    status: 'ready',
    worktreeMissing: false,
    workItem: { id: '42', type: 'Issue', title: 'Login loop', url: null },
    createdAt: '2026-10-17T08:00:00Z',
    terminals: [],
    ...over,
  }) as TaskView;
const snapshot: HomeSnapshot = {
  version: 1,
  builtAt: '',
  connections: [
    {
      connectionId: 'c1',
      name: 'uw',
      project: 'Shellie',
      provider: 'azure-devops',
      status: 'ok',
      error: null,
      fetchedAt: '',
      sprints: [
        {
          iterationId: 'i',
          name: 'S1',
          path: 'Shellie\\S1',
          startDate: null,
          finishDate: null,
          items: [
            {
              id: '7',
              type: 'Issue',
              title: 'Reset mail',
              state: 'To Do',
              areaPath: 'Shellie',
              iterationPath: 'Shellie\\S1',
              assignedTo: 'Me',
              url: 'u',
              project: null,
              tags: [],
              remainingWork: null,
              originalEstimate: null,
              completedWork: null,
            },
          ],
        },
      ],
      sprintsError: null,
      reviews: [],
      teamReviews: [],
      myPrs: [],
      prsError: null,
    },
  ],
};

beforeEach(() =>
  useStore.setState({
    repos: [repo],
    tasks: [],
    connections: [
      {
        id: 'c1',
        name: 'uw',
        project: 'Shellie',
        provider: 'azure-devops',
      } as never,
    ],
    screen: { kind: 'home' },
  }),
);

describe('TasksBand', () => {
  it('shows open tasks, not done ones, and opens a task on click', async () => {
    installFakeApi();
    useStore.setState({
      tasks: [task({}), task({ id: 't2', status: 'done' })],
    });
    render(<TasksBand />);
    const card = await screen.findByRole('button', {
      name: /Issue 42 Login loop/,
    });
    expect(screen.queryAllByRole('button', { name: /Issue 42/ })).toHaveLength(
      1,
    );
    await userEvent.click(card);
    expect(useStore.getState().screen.kind).toBe('task');
    expect(useStore.getState().selectedTaskId).toBe('t1');
  });

  it('shows each task as a row: its tag, title, state, time today and cost', async () => {
    installFakeApi();
    useStore.setState({ tasks: [task({})] });
    render(
      <TasksBand
        today={{
          period: 'today',
          from: '',
          to: '',
          costEur: 0,
          costByTool: {
            'claude-code': 0,
            'copilot-cli': 0,
            opencode: 0,
            codex: 0,
          },
          costByConnection: [],
          activeSeconds: 6000,
          activeByTask: { t1: 6000 },
          agentSeconds: 0,
          accuracy: null,
          accuracyTasks: 0,
          tasksFinished: 0,
          prsOpened: 0,
        }}
      />,
    );
    const row = await screen.findByRole('button', {
      name: /Issue 42 Login loop/,
    });
    expect(row).toHaveTextContent('42');
    expect(row).toHaveTextContent('Login loop');
    expect(await screen.findByText('1h 40m')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Up next' })).toBeNull();
    // No cost yet: a dash, as for time.
    expect(row.querySelectorAll('.home-row-num')[1]).toHaveTextContent('–');
  });

  it('marks a failed setup and lands on Setup', async () => {
    installFakeApi();
    useStore.setState({ tasks: [task({ status: 'setup-failed' })] });
    render(<TasksBand />);
    const card = await screen.findByRole('button', {
      name: /Setup failed/,
    });
    await userEvent.click(card);
    expect(useStore.getState().screen).toEqual({
      kind: 'setup',
      taskId: 't1',
    });
  });

  it('Up next starts a task with the repo defaults', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => ({
        worktreeRoot: '/w',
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
      'tasks:create': (input) => ({ id: 'new', ...input }) as never,
    });
    render(<UpNextBand snapshot={snapshot} />);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Start a task for Issue 7 Reset mail',
      }),
    );
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(true);
    expect(useStore.getState().screen).toEqual({
      kind: 'setup',
      taskId: 'new',
    });
  });

  it('Up next says before the click which agent it starts on, and why', async () => {
    installFakeApi({ 'agents:room': () => claudeUsed });
    useStore.setState({ settings: defaultSettings() });
    render(<UpNextBand snapshot={snapshot} />);
    const start = await screen.findByRole('button', {
      name: 'Start a task for Issue 7 Reset mail',
    });
    await waitFor(() => expect(start).toHaveTextContent('Start on Codex'));
    expect(start).toHaveAttribute('title', 'Claude has used today’s share');
  });

  it('Up next starts with the agent chosen in its menu', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => ({
        worktreeRoot: '/w',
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
      'agents:detect': () => ({
        checkedAt: '2026-10-22T10:00:00.000Z',
        agents: {
          claude: { found: true, version: null, path: '/bin/claude' },
          copilot: { found: true, version: null, path: '/bin/copilot' },
          opencode: { found: false, version: null, path: null },
          codex: { found: false, version: null, path: null },
        },
        shell: { label: 'zsh' },
      }),
      'tasks:create': (input) => ({ id: 'new', ...input }) as never,
    });
    render(<UpNextBand snapshot={snapshot} />);
    // Plain buttons: a list of what could be next has no single primary action.
    for (const name of [
      'Start a task for Issue 7 Reset mail',
      'Choose the agent for Issue 7 Reset mail',
    ])
      expect(await screen.findByRole('button', { name })).not.toHaveClass(
        'btn-primary',
      );
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Choose the agent for Issue 7 Reset mail',
      }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'GitHub Copilot CLI' }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({ startClaude: false, openCopilot: true }),
    );
  });

  it('Up next asks once per project which bots can be started, not once per row', async () => {
    const { calls } = installFakeApi({
      'bot:startable': () => [
        {
          botId: 'triage',
          name: 'Triage',
          kind: 'triage',
          practising: false,
          why: null,
        },
      ],
    });
    const [c] = snapshot.connections;
    const [sprint] = c.sprints;
    const items = [7, 70, 71].map((id) => ({
      ...sprint.items.find((i) => i.id === '7')!,
      id: String(id),
    }));
    render(
      <UpNextBand
        snapshot={{
          ...snapshot,
          connections: [{ ...c, sprints: [{ ...sprint, items }] }],
        }}
      />,
    );
    expect(
      await screen.findAllByRole('button', {
        name: /^Choose the agent or bot for/,
      }),
    ).toHaveLength(3);
    expect(
      calls.filter((x) => x.channel === 'bot:startable').map((x) => x.args),
    ).toEqual([['c1']]);
  });

  it('Up next opens New task to choose the repo when several repos share the project', async () => {
    const { calls } = installFakeApi();
    useStore.setState({ repos: [repo, { ...repo, id: 'r2', name: 'api' }] });
    render(<UpNextBand snapshot={snapshot} />);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Start a task for Issue 7 Reset mail',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'new-task',
      workItem: {
        id: '7',
        type: 'Issue',
        title: 'Reset mail',
        url: 'u',
        project: null,
      },
      repoId: 'r1',
    });
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(false);
  });

  it('Up next without a linked repo explains why it cannot start', async () => {
    installFakeApi();
    useStore.setState({ repos: [] });
    render(<UpNextBand snapshot={snapshot} />);
    const start = await screen.findByRole('button', {
      name: 'Start a task for Issue 7 Reset mail',
    });
    expect(start.getAttribute('aria-disabled')).toBe('true');
  });

  it('empty state, with the way to a new task', async () => {
    installFakeApi();
    render(<TasksBand />);
    expect(await screen.findByText('No open tasks.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(useStore.getState().screen).toEqual({ kind: 'new-task' });
  });

  it('says what a task waits for in the nav’s words', async () => {
    installFakeApi();
    useStore.setState({ tasks: [task({ worktreeMissing: true })] });
    render(<TasksBand />);
    expect(
      await screen.findByText('Worktree folder missing'),
    ).toBeInTheDocument();
  });
});
