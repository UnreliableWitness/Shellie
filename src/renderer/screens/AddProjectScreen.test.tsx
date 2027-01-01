import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FetchState } from '../../shared/projectFetch';
import type { Repo } from '../../shared/types';
import { useStore, type Screen } from '../store';
import { answer, project, repository } from '../test-helpers/addProjectFixture';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { AddProjectScreen } from './AddProjectScreen';

const KWITO = 'github.com/acme/kwito';
const saved = project({ id: 'new', project: 'kwito' });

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
  it('goes from a tick to the project', async () => {
    const { calls, emit } = open();
    await add();
    expect(await screen.findByText('Project added')).toBeVisible();
    expect(await screen.findByText('Brain made')).toBeVisible();
    expect(count(calls, 'addProject:add')).toBe(1);
    expect(count(calls, 'brain:create')).toBe(1);
    await goes(emit, { state: 'fetching', step: 'receiving', percent: 40 });
    expect(screen.getByText('Downloading kwito… 40%')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeEnabled();
    expect(useStore.getState().screen.kind).toBe('add-project');
    await goes(emit, { state: 'done', repoId: 'r9' });
    await waitFor(() =>
      expect(useStore.getState()).toMatchObject({
        connectionId: 'new',
        screen: { kind: 'project' },
      }),
    );
  });

  it('asks about the brain of the team before it makes one', async () => {
    const { calls } = open({
      'brain:discover': () => [
        { name: 'Kwito brain', joinLink: 'shellie://join/x' } as never,
      ],
    });
    await add();
    expect(
      await screen.findByText('Your team has a brain for kwito.'),
    ).toBeVisible();
    expect(count(calls, 'brain:create')).toBe(0);
    expect(screen.getByRole('button', { name: 'Join' })).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Make a new one' }),
    );
    expect(await screen.findByText('Brain made')).toBeVisible();
  });

  it('a brain that failed can be tried again, and the project opened', async () => {
    let n = 0;
    open({
      'brain:create': () => {
        if (n++ === 0) throw new Error('The disk is full.');
        return brainView({ id: 'b1', connectionId: 'new' });
      },
    });
    await add();
    expect(await screen.findByText('The disk is full.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Brain made')).toBeVisible();
  });

  it('a download that failed can be tried again', async () => {
    const { emit, calls } = open();
    await add();
    await screen.findByText('Brain made');
    await goes(emit, {
      state: 'failed',
      reason: 'empty',
      message: 'kwito is empty. Push a first commit, then try again.',
    });
    expect(
      screen.getByText('kwito is empty. Push a first commit, then try again.'),
    ).toBeVisible();
    expect(useStore.getState().screen.kind).toBe('add-project');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(calls.find((c) => c.channel === 'project:fetch')?.args).toEqual([
      'new',
      [KWITO],
    ]);
  });
});

describe('the commands of a new repository', () => {
  const waiting: FakeHandlers = {
    'project:commands': () => ({
      name: 'kwito',
      state: 'never',
      old: null,
      next: { setup: ['npm ci'], run: null, apm: null },
    }),
    'repos:inspect': (folder) => ({
      folder,
      remote: null,
      baseBranch: 'main',
      facts: {
        lockfile: 'npm',
        dotnet: [],
        devScript: null,
        apm: false,
        envFiles: [],
        existing: null,
      },
      proposal: 'base: "main"\nsetup:\n  - npm ci\n',
    }),
    'brain:project:get': () =>
      ({
        repositories: [{ repoId: 'r9', state: 'page', name: 'kwito' }],
        notProposed: [],
      }) as never,
    'project:saveSettings': () => ({ ok: true }) as never,
  };
  const downloaded = async (over: FakeHandlers = {}) => {
    const fake = open({ ...waiting, ...over });
    await add();
    await screen.findByText('Brain made');
    act(() =>
      useStore.setState({
        repos: [
          { id: 'r9', name: 'kwito', path: '/k', connectionId: 'new' } as Repo,
        ],
      }),
    );
    await goes(fake.emit, { state: 'done', repoId: 'r9' });
    return fake;
  };

  it('waits for a yes, then accepts and writes them to the brain', async () => {
    const { calls } = await downloaded();
    expect(
      await screen.findByText('Each task in kwito starts with:'),
    ).toBeVisible();
    expect(screen.getByText('npm ci')).toBeVisible();
    expect(
      screen.getByText('because there is a package-lock.json'),
    ).toBeVisible();
    expect(useStore.getState().screen.kind).toBe('add-project');
    await userEvent.click(screen.getByRole('button', { name: 'Use this' }));
    await waitFor(() =>
      expect(useStore.getState().screen.kind).toBe('project'),
    );
    expect(
      calls.find((c) => c.channel === 'project:acceptCommands')?.args,
    ).toEqual(['r9', { setup: ['npm ci'], run: null, apm: null }, undefined]);
    expect(
      calls.find((c) => c.channel === 'project:saveSettings')?.args[3],
    ).toMatchObject({ setupCommands: ['npm ci'] });
  });

  it('writes nothing when the yes is refused', async () => {
    const { calls } = await downloaded({
      'project:acceptCommands': () => ({
        ok: false,
        reason: "The project's commands changed again. Look again.",
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use this' }),
    );
    expect(await screen.findByText(/changed again/)).toBeVisible();
    expect(count(calls, 'project:saveSettings')).toBe(0);
    expect(useStore.getState().screen.kind).toBe('add-project');
  });

  it('Change… opens the settings of the repository', async () => {
    await downloaded();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Change…' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      scope: 'repo',
      repoId: 'r9',
    });
  });
});
