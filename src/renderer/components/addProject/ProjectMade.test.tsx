import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { defaultTerminals } from '../../../shared/terminals';
import type { Connection, Repo, WorkItemSummary } from '../../../shared/types';
import { useStore } from '../../store';
import { project } from '../../test-helpers/addProjectFixture';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { ProjectMade } from './ProjectMade';

type Role = 'work' | 'reference';
const orders = (
  over: Partial<Connection> = {},
  roles: [string, Role][] = [
    ['orders-api', 'work'],
    ['orders-app', 'work'],
  ],
) =>
  project({
    id: 'new',
    project: 'Orders',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      repository: roles[0][0],
      startsWith: roles.map(([name, role]) => ({ name, role })),
    },
    ...over,
  });
const issue = (
  id: string,
  title: string,
  tags: string[] = [],
  repo = 'orders-app',
): WorkItemSummary => ({
  id,
  type: 'Issue',
  title,
  state: 'Open',
  areaPath: '',
  iterationPath: '',
  assignedTo: null,
  url: `https://github.com/acme/${repo}/issues/${id}`,
  project: repo,
  tags,
});

function open(
  issues: WorkItemSummary[] | (() => WorkItemSummary[]),
  connection = orders(),
  over: FakeHandlers = {},
  agents: Partial<ReturnType<typeof defaultTerminals>> = { claude: true },
) {
  const none = Object.fromEntries(
    Object.keys(defaultTerminals()).map((k) => [k, k === 'shell']),
  ) as ReturnType<typeof defaultTerminals>;
  const settings = {
    defaultTerminals: { ...none, ...agents },
    onboarding: {},
  };
  useStore.setState({
    screen: { kind: 'add-project', step: 'ready', project: 'new' },
    connections: [connection],
    repos: ['orders-api', 'orders-app'].map(
      (name) =>
        ({ id: name, name, path: `/${name}`, connectionId: 'new' }) as Repo,
    ),
    settings: settings as never,
    notices: [],
  });
  const fake = installFakeApi({
    'workItems:search': () =>
      typeof issues === 'function' ? issues() : issues,
    'repos:githubNames': () =>
      ['orders-api', 'orders-app'].map((name) => ({ name, repoId: name })),
    'addProject:states': (_o, names) =>
      names.map((name) => ({
        projectId: 'new',
        here: { repoId: name, folder: `/${name}` },
      })),
    'brain:list': () => [brainView({ id: 'b1', connectionId: 'new' })],
    'repos:config': () =>
      ({
        config: { base: 'main', branch: 'feature/{id}-{slug}', setup: [] },
        fileError: null,
      }) as never,
    'settings:get': () => settings as never,
    'secrets:repoDefault': () => 'development',
    'agents:room': () => null as never,
    'tasks:create': () => ({ id: 't1' }) as never,
    ...over,
  });
  render(<ProjectMade connection={connection} />);
  const made = () =>
    fake.calls
      .filter((c) => c.channel === 'tasks:create')
      .map((c) => c.args[0]);
  return { ...fake, made };
}

it('offers three open issues, the small ones first, and only the first is primary', async () => {
  const { made } = open([
    issue('1', 'Rewrite everything', ['size-l']),
    issue('2', 'Log failed payments', [], 'orders-api'),
    issue('3', 'Show the date', ['size-m']),
    issue('4', 'Typo', ['good first issue']),
    issue('5', 'Not on this computer', ['size-s'], 'elsewhere'),
  ]);
  const list = await screen.findByRole('list', { name: 'Open issues' });
  const rows = within(list).getAllByRole('listitem');
  expect(rows.map((r) => r.textContent)).toEqual([
    expect.stringContaining('Typo'),
    expect.stringContaining('Show the date'),
    expect.stringContaining('Log failed payments'),
  ]);
  expect(rows[0]).toHaveTextContent('orders-app #4');
  const buttons = within(list).getAllByRole('button');
  expect(buttons.map((b) => b.classList.contains('btn-primary'))).toEqual([
    true,
    false,
    false,
  ]);
  await userEvent.click(buttons[2]);
  await waitFor(() => expect(made()).toHaveLength(1));
  expect(made()[0]).toMatchObject({
    repoId: 'orders-api',
    workItem: { id: '2' },
  });
});

it('says what Start does: the agent, the issue and the board only when they apply', async () => {
  const board = { id: 'b', number: 1, title: 'B', url: '', statusFieldId: 's' };
  open(
    [issue('1', 'Typo')],
    orders({
      github: { ...orders().github!, board: board as never },
    }),
  );
  expect(
    await screen.findByText(
      'Start gives the issue to you, moves it to In progress on the board and opens Claude Code on a copy of the code. Your own folder stays as it is.',
    ),
  ).toBeVisible();
});

it('promises no agent when none is there, and no issue taken when that is off', async () => {
  open(
    [issue('1', 'Typo')],
    orders({
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: false,
        stateOverrides: {},
      },
    }),
    {},
    {},
  );
  expect(
    await screen.findByText(
      'Start makes a copy of the code to work on. Your own folder stays as it is.',
    ),
  ).toBeVisible();
});

it('without issues a task of your own starts in the chosen repository', async () => {
  const { made } = open([]);
  expect(
    await screen.findByText(
      'There are no open issues, so start with a task of your own.',
    ),
  ).toBeVisible();
  const start = screen.getByRole('button', { name: 'Start task' });
  expect(start).toBeDisabled();
  await userEvent.type(
    screen.getByLabelText('What should be done first?'),
    'Explain how to start the app',
  );
  await userEvent.selectOptions(
    screen.getByLabelText('Repository'),
    'orders-app',
  );
  await userEvent.click(start);
  await waitFor(() => expect(made()).toHaveLength(1));
  expect(made()[0]).toMatchObject({
    repoId: 'orders-app',
    workItem: null,
    name: 'Explain how to start the app',
    branch: 'feature/explain-how-to-start-the-app',
  });
  expect(useStore.getState().screen).toMatchObject({
    kind: 'setup',
    taskId: 't1',
  });
});

it('issues that could not be read say so, and a task of your own is there too', async () => {
  let fails = true;
  open(() => {
    if (fails) throw new Error('offline');
    return [issue('1', 'Typo')];
  });
  expect(
    await screen.findByText('Shellie could not read the issues.'),
  ).toBeVisible();
  expect(screen.getByLabelText('What should be done first?')).toBeVisible();
  fails = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Typo')).toBeVisible();
});

it('opens the Share guide, and shares nothing before it', async () => {
  const { calls } = open([issue('1', 'Typo')]);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Share with your team' }),
  );
  expect(useStore.getState().screen).toMatchObject({
    kind: 'brain',
    brainId: 'b1',
    share: true,
  });
  expect(calls.some((c) => c.channel === 'brain:share')).toBe(false);
});

it('a project with only repositories to read offers no task', async () => {
  open([issue('1', 'Typo')], orders({}, [['orders-api', 'reference']]));
  expect(
    await screen.findByText(/only has repositories to read/),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull();
  expect(screen.queryByText('Typo')).toBeNull();
});

it('an own task is a press away when there are issues, and setting up is over', async () => {
  const { calls } = open([issue('1', 'Typo')]);
  await userEvent.click(
    await screen.findByRole('button', {
      name: 'Another issue, or a task of your own',
    }),
  );
  expect(screen.getByLabelText('What should be done first?')).toHaveFocus();
  expect(screen.getByRole('button', { name: 'All issues' })).toBeVisible();
  await waitFor(() =>
    expect(
      calls.filter((c) => c.channel === 'settings:save').at(-1)?.args[0],
    ).toMatchObject({ onboarding: {} }),
  );
});

it('does not promise an agent this computer does not have', async () => {
  open([issue('1', 'Typo')], orders(), {
    'setup:cached': () => ({
      checkedAt: '2027-01-01T10:00:00.000Z',
      checks: [{ id: 'claude', state: 'missing', detail: null, needed: true }],
    }),
  });
  expect(await screen.findByText(/^Start gives .* makes a copy/)).toBeVisible();
  expect(screen.queryByText(/opens Claude Code/)).toBeNull();
});

it('a joined project shows every repository that is here, not only the one it began with', async () => {
  const joined = project({ id: 'new', project: 'Orders' });
  useStore.setState({
    screen: { kind: 'first-task' },
    connections: [joined],
    repos: ['orders-api', 'orders-app'].map(
      (name) =>
        ({ id: name, name, path: `/${name}`, connectionId: 'new' }) as Repo,
    ),
    notices: [],
  });
  installFakeApi({ 'workItems:search': () => [], 'brain:list': () => [] });
  render(<ProjectMade connection={joined} joined />);
  const which = await screen.findByLabelText('Repository');
  expect(which).toHaveTextContent('orders-apiorders-app');
  expect(screen.getByText('Sign in')).toBeVisible();
});
