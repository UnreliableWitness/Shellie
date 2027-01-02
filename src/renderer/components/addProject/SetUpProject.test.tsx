import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { FetchState } from '../../../shared/projectFetch';
import type { Repo } from '../../../shared/types';
import { useStore } from '../../store';
import { project } from '../../test-helpers/addProjectFixture';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { SetUpProject } from './SetUpProject';

const ORDERS = project({
  id: 'new',
  project: 'Orders',
  github: {
    owner: 'acme',
    ownerKind: 'organization',
    board: null,
    repository: 'orders-api',
    startsWith: [
      { name: 'orders-api', role: 'work' },
      { name: 'orders-app', role: 'work' },
    ],
  },
});
const API = 'github.com/acme/orders-api';
const APP = 'github.com/acme/orders-app';

function open(
  states: Record<string, FetchState>,
  over: FakeHandlers = {},
  brains = [brainView({ id: 'b1', connectionId: 'new' })],
) {
  useStore.setState({
    screen: { kind: 'add-project', step: 'set-up', project: 'new' },
    connections: [ORDERS],
    repos: ['orders-api', 'orders-app'].map(
      (name) =>
        ({ id: name, name, path: `/${name}`, connectionId: 'new' }) as Repo,
    ),
    notices: [],
    connectionId: null,
  });
  const fake = installFakeApi({
    'project:fetchStates': () => states,
    'addProject:states': (_o, names) =>
      names.map(() => ({ projectId: 'new', here: null })),
    'brain:list': () => brains,
    'brain:create': () => brainView({ id: 'b1', connectionId: 'new' }),
    'project:commands': () => null,
    'project:fetch': () => undefined,
    'project:fetchCancel': () => undefined,
    ...over,
  });
  const view = render(<SetUpProject connection={ORDERS} />);
  const goes = (next: Record<string, FetchState>) =>
    act(async () =>
      fake.emit('project:fetchChanged', { connectionId: 'new', states: next }),
    );
  const sent = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { ...fake, ...view, goes, sent };
}
const done = (repoId: string): FetchState => ({ state: 'done', repoId });
const half: FetchState = {
  state: 'fetching',
  step: 'receiving',
  percent: 40,
  megabytes: 34,
};
const row = (name: string) =>
  screen.getByText(new RegExp(name), { selector: 'strong' }).closest('li')!;
const button = (name: string) => screen.queryByRole('button', { name });

it('has a line per download, with how far it is and Stop', async () => {
  const { sent } = open({ [API]: half, [APP]: { state: 'waiting' } });
  expect(await screen.findByText('Downloading orders-api')).toBeVisible();
  expect(row('orders-api')).toHaveTextContent('40% · 34 MB');
  expect(row('orders-app')).toHaveTextContent('waits for its turn');
  expect(screen.getAllByRole('progressbar')).toHaveLength(1);
  await userEvent.click(
    within(row('orders-api')).getByRole('button', { name: /Stop/ }),
  );
  expect(sent('project:fetchCancel')).toEqual([['new', API]]);
});

it('lets the person start once one repository is here, not before', async () => {
  const { goes } = open({ [API]: half, [APP]: half });
  await screen.findByText('Project and brain made');
  expect(button('Go to your first task')).toBeNull();
  expect(button('Look around first')).toBeEnabled();
  await goes({ [API]: done('orders-api'), [APP]: half });
  const start = await screen.findByRole('button', {
    name: 'Go to your first task',
  });
  expect(start).toHaveClass('btn-primary');
  expect(
    screen.getByText('You can start. The rest goes on by itself.'),
  ).toBeVisible();
  await userEvent.click(start);
  expect(useStore.getState().screen).toMatchObject({
    kind: 'add-project',
    step: 'ready',
    project: 'new',
  });
});

it('asks about the commands first, and Not now lets the person go on', async () => {
  open(
    { [API]: done('orders-api'), [APP]: half },
    {
      'project:commands': () => ({
        name: 'orders-api',
        state: 'never',
        old: null,
        next: { setup: ['npm ci'], run: null, apm: null },
      }),
    },
  );
  const ask = await screen.findByText(
    'May every task start with these commands?',
  );
  expect(screen.getByText('One thing needs you.')).toBeVisible();
  expect(button('Go to your first task')).toBeNull();
  expect(
    ask.compareDocumentPosition(screen.getByText('Project and brain made')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(
    await screen.findByRole('button', { name: 'Go to your first task' }),
  ).toBeVisible();
});

it('a failed one says what happened and has two ways on; the other is usable', async () => {
  const { sent } = open(
    {
      [API]: done('orders-api'),
      [APP]: {
        state: 'failed',
        reason: 'unreachable',
        message: 'The connection was lost.',
      },
    },
    {
      'repos:pickFolder': () => '/mine/app',
      'addProject:into': () => ({ repositories: [], note: null }),
    },
  );
  expect(await screen.findByText('orders-app is not here')).toBeVisible();
  expect(row('orders-app')).toHaveTextContent(
    'The connection was lost. Trying again starts from the beginning.',
  );
  expect(
    await screen.findByRole('button', { name: 'Go to your first task' }),
  ).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(sent('project:fetch')).toEqual([['new', [APP]]]);
  await userEvent.click(
    screen.getByRole('button', { name: 'Use a folder I have' }),
  );
  await waitFor(() =>
    expect(sent('addProject:into')[0][0]).toMatchObject({
      connectionId: 'new',
      repositories: [{ name: 'orders-app', role: 'work', folder: '/mine/app' }],
      everyone: false,
    }),
  );
});

it('makes the brain once, and can try again', async () => {
  let n = 0;
  const { sent } = open(
    { [API]: half, [APP]: half },
    {
      'brain:create': () => {
        if (n++ === 0) throw new Error('The disk is full.');
        return brainView({ id: 'b1', connectionId: 'new' });
      },
    },
    [],
  );
  expect(await screen.findByText(/The disk is full\./)).toBeVisible();
  expect(button('Look around first')).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Project and brain made')).toBeVisible();
  expect(sent('brain:create')).toHaveLength(2);
  expect(sent('brain:create')[0][0]).toMatchObject({
    name: 'Orders brain',
    connectionId: 'new',
  });
  // Never the team's brain here: that was asked before the project was made.
  expect(sent('brain:discover')).toEqual([]);
});

it('coming back while the brain is made does not make a second one', async () => {
  let made: (b: ReturnType<typeof brainView>) => void = () => undefined;
  const here: ReturnType<typeof brainView>[] = [];
  const first = open(
    { [API]: half, [APP]: half },
    { 'brain:create': () => new Promise((r) => (made = r)) },
    here,
  );
  await waitFor(() => expect(first.sent('brain:create')).toHaveLength(1));
  first.unmount();
  render(<SetUpProject connection={ORDERS} />);
  await screen.findByText('Making the project’s brain…');
  await act(async () => {
    here.push(brainView({ id: 'b1', connectionId: 'new' }));
    made(here[0]);
  });
  expect(await screen.findByText('Project and brain made')).toBeVisible();
  expect(first.sent('brain:create')).toHaveLength(1);
});

it('one that is used where it is, is here without a download', async () => {
  open(
    { [APP]: half },
    {
      'addProject:states': (_o, names) =>
        names.map((name) => ({
          projectId: 'new',
          here:
            name === 'orders-api'
              ? { repoId: 'orders-api', folder: '/code/orders-api' }
              : null,
        })),
    },
  );
  expect(await screen.findByText('orders-api is here')).toBeVisible();
});

it('asks once where all the repositories it began with are', async () => {
  const { sent } = open({ [API]: half, [APP]: half });
  await screen.findByText('Project and brain made');
  await waitFor(() =>
    expect(sent('addProject:states')).toEqual([
      ['acme', ['orders-api', 'orders-app']],
    ]),
  );
});

type Saved = { settingUp?: string; setUpLeft?: string[] };
const savedIn = (sent: (c: string) => unknown[][]) =>
  sent('settings:save').map((a) => (a[0] as { onboarding: Saved }).onboarding);

it('left half way it is kept as unfinished, and left when all is there it is done', async () => {
  const a = open({ [API]: half, [APP]: half });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Look around first' }),
  );
  await waitFor(() =>
    expect(savedIn(a.sent).map((s) => s.setUpLeft)).toContainEqual(['new']),
  );
  a.unmount();
  const b = open({ [API]: done('orders-api'), [APP]: done('orders-app') });
  await screen.findByRole('button', { name: 'Go to your first task' });
  await userEvent.click(screen.getByText('Look around first'));
  await waitFor(() => expect(savedIn(b.sent).length).toBeGreaterThan(1));
  expect(savedIn(b.sent).some((s) => s.setUpLeft)).toBe(false);
});

it('opened again once Git is here, it gets what stopped for want of Git by itself', async () => {
  const { sent } = open({
    [API]: { state: 'failed', reason: 'no-git', message: 'Git is missing' },
    [APP]: { state: 'failed', reason: 'no-room', message: 'The disk is full' },
  });
  await waitFor(() => expect(sent('project:fetch')).toEqual([['new', [API]]]));
});

it('remembers that it is not finished until it is left on purpose', async () => {
  const { sent } = open({ [API]: half, [APP]: half });
  const saved = () =>
    sent('settings:save').map(
      (a) => (a[0] as { onboarding: { settingUp?: string } }).onboarding,
    );
  await waitFor(() => expect(saved().at(-1)?.settingUp).toBe('new'));
  await userEvent.click(
    await screen.findByRole('button', { name: 'Look around first' }),
  );
  await waitFor(() => expect(saved().at(-1)?.settingUp).toBeUndefined());
  expect(useStore.getState()).toMatchObject({
    connectionId: 'new',
    screen: { kind: 'project' },
  });
});

const EMPTY: FetchState = {
  state: 'failed',
  reason: 'empty',
  message: 'Nobody has made a commit in it yet.',
};

it('an empty repository: Shellie makes the first commit on the click, and the other ways stay', async () => {
  const { sent, goes } = open(
    { [API]: EMPTY, [APP]: half },
    { 'project:firstCommit': () => undefined },
  );
  expect(await screen.findByText('orders-api is still empty')).toBeVisible();
  expect(row('orders-api')).not.toHaveTextContent('from the beginning');
  expect(row('orders-api')).toHaveTextContent(
    'Nobody has made a commit in it yet. Shellie can make the first one: a README with the project’s name.',
  );
  expect(button('Try again')).not.toHaveClass('btn-primary');
  expect(button('Use a folder I have')).toBeVisible();
  expect(sent('project:firstCommit')).toEqual([]);
  const make = button('Make the first commit')!;
  expect(make).toHaveClass('btn-primary');
  await userEvent.click(make);
  expect(sent('project:firstCommit')).toEqual([['new', API]]);
  await goes({
    [API]: { state: 'fetching', step: 'first-commit', percent: null },
    [APP]: half,
  });
  expect(
    screen.getByText('Making the first commit in orders-api'),
  ).toBeVisible();
});

it('a first commit the server did not take: what to do, and Try again first', async () => {
  open({
    [API]: done('orders-api'),
    [APP]: {
      state: 'failed',
      reason: 'no-first-commit',
      message: 'Your sign-in may not write to orders-app. Do this.',
    },
  });
  expect(await screen.findByText('orders-app is still empty')).toBeVisible();
  expect(row('orders-app')).toHaveTextContent(
    'may not write to orders-app. Do',
  );
  expect(row('orders-app')).not.toHaveTextContent('Shellie can make');
  expect(button('Try again')).toHaveClass('btn-primary');
  expect(button('Make the first commit')).not.toHaveClass('btn-primary');
  expect(
    await screen.findByText(
      'One repository is still empty. You can start with the other.',
    ),
  ).toBeVisible();
});
