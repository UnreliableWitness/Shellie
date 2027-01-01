import { act, render, screen, waitFor } from '@testing-library/react';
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
    'addProject:state': () => ({ projectId: null, here: null }),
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
      await screen.findByText('Which repositories are part of it?'),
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
