import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RepositoryChoice } from '../../shared/addProject';
import type { FetchState } from '../../shared/projectFetch';
import type { Connection, Repo } from '../../shared/types';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { AddProjectScreen } from './AddProjectScreen';

const START = {
  moveToInProgress: true,
  assignToMe: true,
  stateOverrides: {},
};
const project = (over: Partial<Connection> = {}): Connection => ({
  id: 'c1',
  name: 'anna',
  provider: 'github',
  organizationUrl: 'https://github.com/anna',
  project: 'shop',
  user: 'Anna',
  userUniqueName: 'anna',
  status: 'ok',
  checkedAt: null,
  github: {
    owner: 'anna',
    ownerKind: 'user',
    board: null,
    repository: 'shop',
  },
  workItemOnStart: START,
  ...over,
});
const repository = (
  name: string,
  over: Partial<RepositoryChoice> = {},
): RepositoryChoice => ({
  owner: 'anna',
  ownerKind: 'user',
  name,
  private: true,
  address: `https://github.com/${over.owner ?? 'anna'}/${name}.git`,
  defaultBranch: 'main',
  issues: true,
  mayPush: true,
  pushedAt: null,
  brain: false,
  ...over,
});
const answer = (repositories: RepositoryChoice[], more = false) => ({
  login: 'anna',
  missingScopes: [],
  repositories,
  more,
});
const KWITO = 'github.com/anna/kwito';
const saved = project({
  id: 'new',
  project: 'kwito',
  github: {
    owner: 'anna',
    ownerKind: 'user',
    board: null,
    repository: 'kwito',
  },
});

function open(over: FakeHandlers = {}, connections = [project()]) {
  useStore.setState({
    screen: { kind: 'add-project' },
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
    'addProject:repositories': () =>
      answer([
        repository('kwito'),
        repository('shop'),
        repository('site', { owner: 'acme', private: false }),
      ]),
    'addProject:state': () => ({ projectId: null, here: null }),
    'addProject:add': () => ({
      connection: saved,
      repositories: [
        {
          identity: 'github.com/anna/kwito',
          name: 'kwito',
          state: 'downloading' as const,
        },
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
const box = () => screen.getByLabelText('Search or paste a link');
const pick = (name: RegExp) => screen.findByRole('button', { name });
const addButton = () => screen.findByRole('button', { name: 'Add project' });
const count = (calls: { channel: string }[], channel: string) =>
  calls.filter((c) => c.channel === channel).length;

async function add() {
  await userEvent.click(await pick(/^kwito/));
  await userEvent.click(await addButton());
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

describe('the list', () => {
  it('shows the repositories of an account, and which are a project already', async () => {
    open();
    expect(await pick(/^kwito/)).toHaveTextContent('private');
    expect(await pick(/^acme\/site/)).toHaveTextContent('public');
    expect(screen.queryByRole('button', { name: /^shop/ })).toBeNull();
    const row = screen.getByText('shop').closest('li')!;
    expect(row).toHaveTextContent('already a project');
    await userEvent.click(within(row).getByRole('button', { name: /Open/ }));
    expect(useStore.getState()).toMatchObject({
      connectionId: 'c1',
      screen: { kind: 'project' },
    });
  });

  it('narrows by name and by owner', async () => {
    open();
    await pick(/^kwito/);
    await userEvent.type(box(), 'acme');
    expect(await pick(/site/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /^kwito/ })).toBeNull();
    await userEvent.clear(box());
    await userEvent.type(box(), 'zzz');
    expect(screen.getByText(/Nothing here is called/)).toBeVisible();
  });

  it('shows one account while another still answers, and says why one failed', async () => {
    const two = [
      project(),
      project({ id: 'c2', userUniqueName: 'work', status: 'unauthorized' }),
      project({ id: 'c3', userUniqueName: 'slow' }),
    ];
    open(
      {
        'addProject:sources': () => [
          { connectionId: 'c1', login: 'anna', host: 'github' },
          { connectionId: 'c2', login: 'work', host: 'github' },
          { connectionId: 'c3', login: 'slow', host: 'github' },
        ],
        'addProject:repositories': (auth) => {
          const id = 'connectionId' in auth ? auth.connectionId : '';
          if (id === 'c2')
            throw new Error('GitHub rejected the token. Sign in again.');
          if (id === 'c3') return new Promise<never>(() => undefined);
          return answer([repository('kwito')]);
        },
      },
      two,
    );
    expect(await pick(/^kwito/)).toBeVisible();
    const work = screen.getByRole('region', { name: 'GitHub · work' });
    expect(work).toHaveTextContent('GitHub rejected the token.');
    expect(
      within(work).getByRole('button', { name: 'Fix sign-in' }),
    ).toBeVisible();
    expect(
      screen.getByRole('region', { name: 'GitHub · slow' }),
    ).toHaveTextContent('Reading');
  });

  it('has one GitHub sign-in open at a time', async () => {
    open(
      {
        'addProject:repositories': () => {
          throw new Error('GitHub rejected the token. Sign in again.');
        },
      },
      [project({ status: 'unauthorized' })],
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Fix sign-in' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in to GitHub' }),
    );
    expect(
      screen.getAllByRole('button', { name: 'Sign in with GitHub' }),
    ).toHaveLength(1);
  });

  it('drops the rows of a sign-in that main let go of', async () => {
    const { emit } = open({}, []);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in to GitHub' }),
    );
    act(() => emit('github:connect:state', { state: 'signed-in' } as never));
    await pick(/^kwito/);
    act(() => emit('github:connect:state', { state: 'waiting' } as never));
    expect(screen.queryByRole('button', { name: /^kwito/ })).toBeNull();
  });

  it('tries an account again that could not be reached', async () => {
    let n = 0;
    open({
      'addProject:repositories': () => {
        if (n++ === 0) throw new Error('Could not reach GitHub.');
        return answer([repository('kwito')]);
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    expect(await pick(/^kwito/)).toBeVisible();
  });

  it('says when there are more than it shows', async () => {
    open({
      'addProject:repositories': () => answer([repository('kwito')], true),
    });
    expect(
      await screen.findByText(
        'Showing the 1000 last used. Paste a link for another.',
      ),
    ).toBeVisible();
  });

  it('without a sign-in offers both, and lists what the new one reaches', async () => {
    const { emit, calls } = open({}, []);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in to GitHub' }),
    );
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeVisible();
    act(() => emit('github:connect:state', { state: 'signed-in' } as never));
    expect(await pick(/^kwito/)).toBeVisible();
    expect(
      calls.find((c) => c.channel === 'addProject:repositories')?.args,
    ).toEqual([{ signIn: true }]);
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in to Azure DevOps' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'connect',
      provider: 'azure-devops',
    });
  });
});

describe('a pasted link', () => {
  it('picks the repository at once', async () => {
    open({
      'addProject:find': (_auth, owner, name) => repository(name, { owner }),
    });
    await pick(/^kwito/);
    await userEvent.click(box());
    await userEvent.paste('https://github.com/other/thing');
    expect(await screen.findByLabelText('Name')).toHaveValue('thing');
  });

  it('takes the account that may push, says which, and lets the person choose', async () => {
    const two = [project(), project({ id: 'c2', userUniqueName: 'work' })];
    const { calls } = open(
      {
        'addProject:sources': () => [
          { connectionId: 'c1', login: 'anna', host: 'github' },
          { connectionId: 'c2', login: 'work', host: 'github' },
        ],
        'addProject:repositories': (auth) => ({
          ...answer([]),
          login:
            'connectionId' in auth && auth.connectionId === 'c2'
              ? 'work'
              : 'anna',
        }),
        'addProject:find': (auth, owner, name) =>
          repository(name, {
            owner,
            mayPush: 'connectionId' in auth && auth.connectionId === 'c2',
          }),
      },
      two,
    );
    await userEvent.click(box());
    await userEvent.paste('https://github.com/acme/open');
    const account = await screen.findByLabelText('Account');
    expect(account).toHaveDisplayValue('work');
    await userEvent.click(await addButton());
    await screen.findByText('Project added');
    expect(
      calls.find((c) => c.channel === 'addProject:add')?.args[0],
    ).toMatchObject({ auth: { connectionId: 'c2' } });
  });

  it('says what Shellie works with', async () => {
    open();
    await userEvent.click(box());
    await userEvent.paste('https://gitlab.com/a/b');
    expect(
      await screen.findByText('Shellie works with GitHub and Azure DevOps.'),
    ).toBeVisible();
  });

  it('goes on to Azure DevOps with the organization filled in', async () => {
    open();
    await userEvent.click(box());
    await userEvent.paste('https://dev.azure.com/contoso/Webshop');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Go on with contoso' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'connect',
      organizationUrl: 'https://dev.azure.com/contoso',
    });
  });

  it('asks for a sign-in when none here reaches it', async () => {
    const { emit } = open({
      'addProject:find': (auth, owner, name) => {
        if (!('signIn' in auth)) throw new Error('Not found.');
        return repository(name, { owner });
      },
    });
    await pick(/^kwito/);
    await userEvent.click(box());
    await userEvent.paste('git@github.com:secret/plan.git');
    expect(
      await screen.findByText(/No sign-in here can open secret\/plan/),
    ).toBeVisible();
    act(() => emit('github:connect:state', { state: 'signed-in' } as never));
    expect(await screen.findByLabelText('Name')).toHaveValue('plan');
  });
});

describe('adding', () => {
  it('goes from one click to the project', async () => {
    const { calls, emit } = open();
    await userEvent.click(await pick(/^kwito/));
    expect(screen.getByLabelText('Name')).toHaveValue('kwito');
    const button = await addButton();
    await userEvent.dblClick(button);
    expect(await screen.findByText('Project added')).toBeVisible();
    expect(await screen.findByText('Brain made')).toBeVisible();
    expect(count(calls, 'addProject:add')).toBe(1);
    expect(count(calls, 'brain:create')).toBe(1);
    expect(
      calls.find((c) => c.channel === 'addProject:add')?.args[0],
    ).toMatchObject({
      auth: { connectionId: 'c1' },
      owner: 'anna',
      title: 'kwito',
      repositories: [{ name: 'kwito', role: 'work', folder: null }],
      board: null,
    });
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

  it('keeps what was filled in when the add is refused', async () => {
    open({
      'addProject:add': () => {
        throw new Error(
          'Another project of anna is called kwito. Give this one another name.',
        );
      },
    });
    await add();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Give this one another name.',
    );
    expect(screen.getByLabelText('Name')).toHaveValue('kwito');
    expect(await addButton()).toBeEnabled();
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

  it('says that one that is here is used where it is', async () => {
    open({
      'addProject:state': () => ({
        projectId: null,
        here: { repoId: 'r1', folder: '/code/kwito' },
      }),
    });
    await userEvent.click(await pick(/^kwito/));
    expect(
      await screen.findByText(/on this computer already, in \/code\/kwito/),
    ).toBeVisible();
  });

  it('names the other project a repository is in', async () => {
    open({
      'addProject:state': () => ({
        projectId: null,
        here: { repoId: 'r1', folder: '/code/kwito' },
      }),
    });
    act(() =>
      useStore.setState({
        repos: [{ id: 'r1', name: 'kwito', connectionId: 'c1' } as Repo],
      }),
    );
    await userEvent.click(await pick(/^kwito/));
    expect(
      await screen.findByText('kwito is in the project shop already.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add project' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open shop' }));
    expect(useStore.getState().connectionId).toBe('c1');
  });

  it('says that issues are off', async () => {
    open({
      'addProject:repositories': () =>
        answer([repository('kwito', { issues: false })]),
    });
    await userEvent.click(await pick(/^kwito/));
    expect(
      screen.getByText(
        'Issues are off for this repository on GitHub, so there are no work items yet.',
      ),
    ).toBeVisible();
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
