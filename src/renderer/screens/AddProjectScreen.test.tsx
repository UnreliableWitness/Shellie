import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FetchState } from '../../shared/projectFetch';
import { useStore, type Screen } from '../store';
import { answer, project, repository } from '../test-helpers/addProjectFixture';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { AddProjectScreen } from './AddProjectScreen';

const KWITO = 'github.com/acme/kwito';
const saved = project({
  id: 'new',
  project: 'kwito',
  github: {
    owner: 'acme',
    ownerKind: 'organization',
    board: null,
    repository: 'kwito',
  },
});

function open(
  over: FakeHandlers = {},
  to: Partial<Extract<Screen, { kind: 'add-project' }>> = { step: 'choose' },
  connections = [project()],
) {
  useStore.setState({
    screen: { kind: 'add-project', ...to },
    previous: null,
    connections,
    repos: [],
    notices: [],
    settings: null,
    connectionId: null,
  });
  const fake = installFakeApi({
    'addProject:sources': () =>
      connections.length
        ? [{ connectionId: 'c1', login: 'anna', host: 'github' as const }]
        : [],
    'addProject:repositories': () => answer([repository('kwito')]),
    'addProject:brains': () => ({ brains: [], unread: 0 }),
    'addProject:states': (_o, names) =>
      names.map(() => ({ projectId: null, here: null })),
    'addProject:add': () => ({
      connection: saved,
      repositories: [
        { identity: KWITO, name: 'kwito', state: 'downloading' as const },
      ],
    }),
    'connections:list': () => [...connections, saved],
    'brain:create': () => brainView({ id: 'b1', connectionId: 'new' }),
    'github:connect:boards': () => ({ boards: [], note: null }),
    'github:connect:cancel': () => undefined,
    ...over,
  });
  render(<AddProjectScreen />);
  return fake;
}
const press = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));

const LINK = 'shellie://join?url=https%3A%2F%2Fgithub.com%2Facme%2Fx-brain';

it('signs in once for a pasted link, then opens the join', async () => {
  const { emit } = open({}, { step: 'join', link: LINK }, []);
  expect(
    screen.getByRole('heading', { name: 'Sign in to open the project' }),
  ).toBeVisible();
  expect(screen.getByText(/The link leads to a project of/)).toHaveTextContent(
    'The link leads to a project of acme on GitHub.',
  );
  expect(screen.getByText('Shellie gets everything')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Azure DevOps' })).toBeNull();
  act(() =>
    emit('github:connect:state', {
      state: 'signed-in',
      login: 'anna',
      message: null,
    }),
  );
  expect(useStore.getState().screen).toEqual({
    kind: 'brain-join',
    link: LINK,
  });
});

it('leaves a token for a pasted link to the join, which asks for it', async () => {
  open({}, { step: 'join', link: LINK }, []);
  await press('Can’t sign in this way? Use a token, with steps');
  expect(useStore.getState().screen).toMatchObject({ kind: 'brain-join' });
});

it('keeps the sign-in just made when it goes on to a join, and drops it anywhere else', async () => {
  const { calls } = open();
  await screen.findByText('kwito');
  act(() => useStore.setState({ screen: { kind: 'brain-join', link: 'x' } }));
  cleanup();
  expect(count(calls, 'github:connect:cancel')).toBe(0);
  // My work asks the first question again: pressing Back is no reason to sign in twice.
  const back = open();
  act(() => useStore.setState({ screen: { kind: 'home' } }));
  cleanup();
  expect(count(back.calls, 'github:connect:cancel')).toBe(0);
  const other = open();
  act(() => useStore.setState({ screen: { kind: 'settings' } }));
  cleanup();
  expect(count(other.calls, 'github:connect:cancel')).toBe(1);
});

const count = (calls: { channel: string }[], channel: string) =>
  calls.filter((c) => c.channel === channel).length;

async function add() {
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /^kwito/ }),
  );
  const button = screen.getByRole('button', { name: 'Add project' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
}
const goes = (
  emit: ReturnType<typeof installFakeApi>['emit'],
  state: FetchState,
) =>
  act(async () =>
    emit('project:fetchChanged', {
      connectionId: 'new',
      states: { [KWITO]: state },
    }),
  );

beforeEach(() => localStorage.clear());

describe('where to start', () => {
  it('asks one question, and goes back to where it was opened', async () => {
    open({}, { returnTo: { kind: 'week' } });
    expect(
      screen.getByText('Is your team already using Shellie for it?'),
    ).toBeVisible();
    expect(screen.queryByText('see how a task goes')).toBeNull();
    await press('Choose repositories');
    expect(
      await screen.findByText('Which repositories are part of the project?'),
    ).toBeVisible();
    await press('Back');
    expect(screen.getByText('Add a project')).toBeVisible();
    await press('Cancel');
    expect(useStore.getState().screen).toEqual({ kind: 'week' });
  });

  it('shows how a task goes to who has no project yet', async () => {
    open({}, {}, []);
    await press('see how a task goes');
    expect(
      screen.getByRole('heading', { name: 'How a task goes in Shellie' }),
    ).toBeVisible();
    await press('Add your project');
    expect(screen.getByText('Add a project')).toBeVisible();
  });
});

describe('adding', () => {
  it('goes from a tick to setting up, and on to the first task', async () => {
    const { calls, emit } = open({ 'workItems:search': () => [] });
    await add();
    expect(
      await screen.findByRole('heading', { name: 'Setting up kwito' }),
    ).toBeVisible();
    expect(await screen.findByText('Project and brain made')).toBeVisible();
    expect(count(calls, 'addProject:add')).toBe(1);
    expect(count(calls, 'brain:create')).toBe(1);
    await goes(emit, { state: 'fetching', step: 'receiving', percent: 40 });
    expect(screen.getByText('40%', { selector: '.muted' })).toBeVisible();
    await goes(emit, { state: 'done', repoId: 'r9' });
    await press('Go to your first task');
    expect(
      await screen.findByRole('heading', { name: 'kwito is ready' }),
    ).toBeVisible();
    await press('Go to the project’s Home');
    expect(useStore.getState()).toMatchObject({
      connectionId: 'new',
      screen: { kind: 'project' },
    });
  });

  it('a project that is gone asks where to start', async () => {
    open({}, { step: 'set-up', project: 'gone' });
    expect(await screen.findByText('Add a project')).toBeVisible();
  });
});

describe('for a project that is there', () => {
  const shop = project({
    id: 'c2',
    project: 'Webshop',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      repository: 'web',
    },
  });
  const add = (over: FakeHandlers = {}, to: { returnTo?: Screen } = {}) => {
    const fake = open(
      {
        'addProject:repositories': () =>
          answer([
            repository('web'),
            repository('docs'),
            repository('notes', { owner: 'anna', ownerKind: 'user' }),
          ]),
        'addProject:into': () => ({ repositories: [], note: null }),
        ...over,
      },
      { step: 'choose', into: 'c2', ...to },
      [project(), shop],
    );
    return (channel: string) =>
      fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  };
  const docs = () => screen.findByRole('checkbox', { name: /^docs\b/ });

  it('lists the repositories of its owner only', async () => {
    add();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Add to Webshop' }),
    ).toBeVisible();
    await docs();
    expect(screen.queryByText('notes')).toBeNull();
    expect(
      screen.getByText('web', { selector: 'strong' }).closest('li'),
    ).toHaveTextContent(/^web ?in it already$/);
    expect(screen.queryByLabelText(/Is this part of a project/)).toBeNull();
    expect(screen.queryByLabelText('Project name')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
  });

  it('adds for everyone, and goes back to where it was asked', async () => {
    const sent = add({}, { returnTo: { kind: 'sprint' } });
    await userEvent.click(await docs());
    await press('Add to Webshop');
    await waitFor(() =>
      expect(sent('addProject:into')[0]?.[0]).toMatchObject({
        connectionId: 'c2',
        repositories: [{ name: 'docs', role: 'work', folder: null }],
        everyone: true,
      }),
    );
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'sprint' }),
    );
  });

  it('adds on this computer only when that is ticked', async () => {
    const sent = add();
    await userEvent.click(await docs());
    await userEvent.click(screen.getByText('More choices'));
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Only on this computer' }),
    );
    expect(
      screen.getByText(/The brain of Webshop does not get it/),
    ).toBeVisible();
    await press('Add to Webshop');
    await waitFor(() =>
      expect(sent('addProject:into')[0]?.[0]).toMatchObject({
        everyone: false,
      }),
    );
  });

  it('a folder the person has opens the page for that', async () => {
    add();
    await docs();
    await press('Use a folder I already have');
    expect(useStore.getState().screen).toEqual({
      kind: 'add-repo',
      from: 'settings',
      connectionId: 'c2',
      returnTo: { kind: 'project' },
    });
  });

  it('a link to a repository of another owner says why not', async () => {
    add({
      'addProject:find': (_a: unknown, owner: string, name: string) =>
        repository(name, { owner }),
    } as FakeHandlers);
    await docs();
    await userEvent.click(screen.getByLabelText('Search, or paste a link'));
    await userEvent.paste('https://github.com/globex/tool');
    expect(
      await screen.findByText(
        'tool is of globex. The repositories of Webshop are all of acme.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /^tool\b/ })).toBeNull();
  });
});
