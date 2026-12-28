import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoInspection } from '../../shared/repoInspection';
import type { Connection } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { projectView } from '../test-helpers/projectViewFixture';
import { AddRepoScreen } from './AddRepoScreen';

const PROPOSAL =
  'base: develop\nbranch: "{type}/{id}-{slug}"\nsetup:\n  - npm ci\n';
const inspection: RepoInspection = {
  folder: '/src/webshop',
  remote: {
    url: 'https://dev.azure.com/org/Shellie/_git/webshop',
    provider: 'azure-devops',
    connectionId: 'c1',
    project: 'Shellie',
  },
  baseBranch: 'develop',
  facts: {
    lockfile: 'npm',
    dotnet: [],
    devScript: 'dev',
    apm: true,
    envFiles: ['.env', '.env.local'],
    existing: null,
  },
  proposal: PROPOSAL,
};

function open(from: 'settings' | 'get-started', folder = '/src/webshop') {
  useStore.setState({
    screen: { kind: 'add-repo', from, folder },
    previous: null,
    notices: [],
    settings: null,
    tasks: [],
  });
}
const addCall = (calls: { channel: string; args: unknown[] }[]) =>
  calls.find((c) => c.channel === 'repos:add');

beforeEach(() => open('settings'));

describe('AddRepoScreen', () => {
  it('inspects the folder and shows what Shellie found and the proposal', async () => {
    const { calls } = installFakeApi({ 'repos:inspect': () => inspection });
    render(<AddRepoScreen folder="/src/webshop" />);
    expect(await screen.findByText('Linked to project Shellie')).toBeTruthy();
    expect(calls.find((c) => c.channel === 'repos:inspect')?.args).toEqual([
      '/src/webshop',
    ]);
    expect(screen.getByText('develop')).toBeTruthy();
    expect(screen.getByText('Scripts')).toBeTruthy();
    expect(screen.getByText('Agent packages')).toBeTruthy();
    expect(screen.getByText('Env files')).toBeTruthy();
    expect(screen.getByText(/package-lock\.json/)).toBeTruthy();
    expect(document.querySelector('pre')?.textContent).toBe(PROPOSAL);
    expect(screen.queryByText('Get started')).toBeNull();
  });

  it('hides the .shellie.yml choice when the settings come from the project, and writes none', async () => {
    const { calls } = installFakeApi({
      'repos:inspect': () => inspection,
      'repos:pageState': () => ({ state: 'settings', base: null }),
      'repos:add': () => ({ id: 'r9' }) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    expect(
      await screen.findByText('The settings come from the project.'),
    ).toBeTruthy();
    expect(calls.find((c) => c.channel === 'repos:pageState')?.args).toEqual([
      '/src/webshop',
      'c1',
    ]);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Proposed .shellie.yml')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    expect(addCall(calls)?.args[1]).toEqual({
      baseBranch: 'develop',
      connectionId: 'c1',
    });
  });

  it('says why when the settings in the project cannot be read, and offers no file', async () => {
    installFakeApi({
      'repos:inspect': () => inspection,
      'repos:pageState': () => ({ state: 'unreadable', reason: 'It broke.' }),
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    expect(await screen.findByText('It broke.')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('says how many secrets it found and adds, then opens the Import page', async () => {
    const { calls } = installFakeApi({
      'repos:inspect': () => ({ ...inspection, secretsFound: 3 }),
      'repos:add': () => ({ id: 'r9' }) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    expect(await screen.findByText('3 secrets found')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add and import them' }),
    );
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'secrets-import',
        repoId: 'r9',
      }),
    );
  });

  it('shows no secrets line when none were found', async () => {
    installFakeApi({
      'repos:inspect': () => ({ ...inspection, secretsFound: 0 }),
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    expect(screen.queryByText(/secrets? found/)).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add and import them' }),
    ).toBeNull();
  });

  it('writes the edited proposal and the base branch by default', async () => {
    const { calls } = installFakeApi({
      'repos:inspect': () => inspection,
      'repos:add': () => ({ id: 'r2', name: 'api' }) as never,
    });
    // With another repo already registered, Settings opens on the one just added.
    useStore.setState({ repos: [{ id: 'r1', name: 'webshop' } as never] });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'Proposed .shellie.yml' });
    fireEvent.change(box, {
      target: { value: 'base: develop\ncopy: [.env]\n' },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    expect(addCall(calls)?.args).toEqual([
      '/src/webshop',
      {
        writeConfig: 'base: develop\ncopy: [.env]\n',
        baseBranch: 'develop',
        connectionId: 'c1',
      },
    ]);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'settings',
        repoId: 'r2',
      }),
    );
  });

  it('shows an error under an invalid edit and disables Add', async () => {
    installFakeApi({ 'repos:inspect': () => inspection });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Proposed .shellie.yml' }),
      {
        target: { value: 'nonsense: [' },
      },
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Add repository',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Proposed .shellie.yml' }),
      {
        target: { value: 'base: develop\n' },
      },
    );
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Proposed .shellie.yml' }),
      {
        target: { value: 'bogus: 1\n' },
      },
    );
    expect(screen.getByRole('alert').textContent).toMatch(/bogus/);
  });

  it('ignores an inspect that resolves after a later one', async () => {
    let first!: (v: RepoInspection) => void;
    const second = { ...inspection, folder: '/src/two', baseBranch: 'two' };
    let n = 0;
    installFakeApi({
      'repos:pickFolder': () => '/src/pick',
      'repos:inspect': () =>
        ++n === 1
          ? new Promise<RepoInspection>((r) => (first = r))
          : Promise.resolve(second),
    });
    render(<AddRepoScreen folder="/src/one" />);
    await userEvent.click(screen.getByRole('button', { name: /Browse/ }));
    expect(await screen.findByText('two')).toBeTruthy();
    first({ ...inspection, folder: '/src/one', baseBranch: 'one' });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByText('two')).toBeTruthy();
    expect(screen.queryByText('one')).toBeNull();
  });

  it('disables Add as soon as the typed folder differs from the inspected one', async () => {
    installFakeApi({ 'repos:inspect': () => inspection });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.type(screen.getByLabelText('Folder'), 'x');
    expect(
      (
        screen.getByRole('button', {
          name: 'Add repository',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('closes the editor when keeping the defaults in Shellie only', async () => {
    installFakeApi({ 'repos:inspect': () => inspection });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await userEvent.click(screen.getByRole('radio', { name: /Keep these/ }));
    expect(
      screen.queryByRole('textbox', { name: 'Proposed .shellie.yml' }),
    ).toBeNull();
    expect(
      screen.getByText(
        'Shellie then uses its built-in defaults (npm ci when there is a package-lock.json); the proposal above is not kept.',
      ),
    ).toBeTruthy();
  });

  it('keeps the defaults in Shellie only without writeConfig', async () => {
    const { calls } = installFakeApi({
      'repos:inspect': () => inspection,
      'repos:add': () => ({}) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(
      screen.getByRole('radio', {
        name: /Keep these defaults in Shellie only/,
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    expect(addCall(calls)?.args).toEqual([
      '/src/webshop',
      { baseBranch: 'develop', connectionId: 'c1' },
    ]);
  });

  it('shows an existing .shellie.yml and no radios', async () => {
    installFakeApi({
      'repos:inspect': () => ({
        ...inspection,
        proposal: null,
        facts: { ...inspection.facts, existing: 'base: trunk\n' },
      }),
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(document.querySelector('pre')?.textContent).toBe('base: trunk\n');
    expect(screen.getByText(/already has a \.shellie\.yml/)).toBeTruthy();
  });

  it('adds an existing-config repo without writeConfig', async () => {
    const { calls } = installFakeApi({
      'repos:inspect': () => ({
        ...inspection,
        proposal: null,
        facts: { ...inspection.facts, existing: 'base: trunk\n' },
      }),
      'repos:add': () => ({}) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    expect(addCall(calls)?.args[1]).toEqual({
      baseBranch: 'develop',
      connectionId: 'c1',
    });
  });

  describe('a GitHub remote', () => {
    afterEach(() => useStore.setState({ connections: [] }));
    const ghConn = (id: string, project: string) =>
      ({
        id,
        name: 'acme',
        organizationUrl: 'https://github.com/acme',
        project,
        provider: 'github',
      }) as Connection;
    const ghInspection = (
      connectionId: string | null,
      candidates: string[] = [],
    ) => ({
      ...inspection,
      remote: {
        url: 'https://github.com/acme/web',
        provider: 'github' as const,
        connectionId,
        project: null,
        candidates,
      },
    });

    it('with one matching project: linked to it, and added with its id', async () => {
      useStore.setState({ connections: [ghConn('g1', 'Shellie Test')] });
      const { calls } = installFakeApi({
        'repos:inspect': () => ghInspection('g1'),
        'repos:add': () => ({}) as never,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      expect(
        await screen.findByText('Linked to project Shellie Test'),
      ).toBeTruthy();
      expect(screen.queryByText(/once GitHub support lands/)).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Add repository' }),
      );
      await waitFor(() =>
        expect(addCall(calls)?.args[1]).toMatchObject({ connectionId: 'g1' }),
      );
    });

    it('with several: asks which project, and adds with the chosen one', async () => {
      useStore.setState({
        connections: [ghConn('g1', 'Roadmap'), ghConn('g2', 'Support')],
      });
      const { calls } = installFakeApi({
        'repos:inspect': () => ghInspection(null, ['g1', 'g2']),
        'repos:add': () => ({}) as never,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      const which = await screen.findByLabelText(
        'Which project is this repository for?',
      );
      await userEvent.selectOptions(which, 'Support');
      await userEvent.click(
        screen.getByRole('button', { name: 'Add repository' }),
      );
      await waitFor(() =>
        expect(addCall(calls)?.args[1]).toMatchObject({ connectionId: 'g2' }),
      );
    });

    it('with none, opened from an Azure DevOps project: linked to that project (Azure Boards, code on GitHub)', async () => {
      useStore.setState({
        connections: [
          {
            id: 'c1',
            name: 'org',
            organizationUrl: 'https://dev.azure.com/org',
            project: 'Shellie',
            provider: 'azure-devops',
          } as Connection,
        ],
        screen: {
          kind: 'add-repo',
          from: 'settings',
          folder: '/src/webshop',
          connectionId: 'c1',
        },
      });
      const { calls } = installFakeApi({
        'repos:inspect': () => ghInspection(null),
        'repos:add': () => ({}) as never,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      expect(await screen.findByText('Linked to project Shellie')).toBeTruthy();
      expect(screen.queryByText(/^Not linked/)).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Add repository' }),
      );
      await waitFor(() =>
        expect(addCall(calls)?.args[1]).toMatchObject({ connectionId: 'c1' }),
      );
    });

    it('with none and no project it was opened from: not linked, says what to do', async () => {
      useStore.setState({ connections: [] });
      const { calls } = installFakeApi({
        'repos:inspect': () => ghInspection(null),
        'repos:add': () => ({}) as never,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      expect(
        await screen.findByText(
          'Not linked. Connect its GitHub project in Settings to get issues and pull requests.',
        ),
      ).toBeTruthy();
      await userEvent.click(
        screen.getByRole('button', { name: 'Add repository' }),
      );
      await waitFor(() =>
        expect(addCall(calls)?.args[1]).toMatchObject({ connectionId: null }),
      );
    });
  });

  it('shows the error for a folder that is not a git repository', async () => {
    installFakeApi({
      'repos:inspect': () => {
        throw new Error('Not a git repository');
      },
    });
    render(<AddRepoScreen folder="/tmp/x" />);
    expect(await screen.findByText('Not a git repository')).toBeTruthy();
    // The error names no folder (it reaches telemetry); the page shows the folder itself.
    expect(screen.getByDisplayValue('/tmp/x')).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Add repository',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('browses for a folder and inspects it', async () => {
    const { calls } = installFakeApi({
      'repos:pickFolder': () => '/src/other',
      'repos:inspect': () => inspection,
    });
    render(<AddRepoScreen />);
    await userEvent.click(screen.getByRole('button', { name: /Browse/ }));
    await screen.findByText('Linked to project Shellie');
    expect(calls.find((c) => c.channel === 'repos:inspect')?.args).toEqual([
      '/src/other',
    ]);
  });

  it('from Settings: no step strip, Back goes to Settings', async () => {
    installFakeApi({ 'repos:inspect': () => inspection });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    expect(screen.queryByLabelText('Setup steps')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'repo',
    });
  });

  it('from get started: strip with Repositories current, Add goes on to Connect while it is still to do', async () => {
    open('get-started');
    const s = defaultSettings();
    useStore.setState({
      connections: [],
      settings: {
        ...s,
        onboarding: { ...s.onboarding, agentsCheckedAt: 'x', tracker: null },
      },
    });
    installFakeApi({
      'repos:inspect': () => inspection,
      'repos:add': () => ({}) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    const strip = screen.getByLabelText('Setup steps');
    expect(strip.querySelector('[aria-current="step"]')?.textContent).toContain(
      'Repositories',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'connect',
        from: 'get-started',
      }),
    );
  });

  it.each([
    [0, { kind: 'first-task', connectionId: 'c1' }],
    [1, { kind: 'home' }],
  ])(
    'from get started with the other steps done and %i tasks, Add goes on',
    async (n, to) => {
      open('get-started');
      const s = defaultSettings();
      useStore.setState({
        tasks: Array(n).fill({ id: 't1' }),
        settings: {
          ...s,
          onboarding: {
            ...s.onboarding,
            agentsCheckedAt: 'x',
            tracker: 'none',
          },
        },
      });
      installFakeApi({
        'repos:inspect': () => inspection,
        'repos:add': () => ({}) as never,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      await screen.findByText('Linked to project Shellie');
      await userEvent.click(
        screen.getByRole('button', { name: 'Add repository' }),
      );
      await waitFor(() => expect(useStore.getState().screen).toEqual(to));
    },
  );

  it('links a GitHub repository to the Azure DevOps project setup is about', async () => {
    useStore.setState({
      screen: {
        kind: 'add-repo',
        from: 'get-started',
        folder: '/src/webshop',
        connectionId: 'c1',
      },
      connections: [{ id: 'c1', project: 'Shellie' } as Connection],
    });
    const { calls } = installFakeApi({
      'repos:inspect': () => ({
        ...inspection,
        remote: {
          url: 'https://github.com/acme/webshop.git',
          provider: 'github',
          connectionId: null,
          project: null,
          candidates: [],
        },
      }),
      'repos:add': () => ({ id: 'r9' }) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    const add = await screen.findByRole('button', { name: 'Add repository' });
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.click(add);
    await waitFor(() => expect(addCall(calls)).toBeTruthy());
    expect(addCall(calls)?.args[1]).toMatchObject({ connectionId: 'c1' });
  });

  it('with returnTo, Add goes back to the screen it came from', async () => {
    const returnTo = { kind: 'sprint' } as const;
    useStore.setState({
      screen: {
        kind: 'add-repo',
        from: 'settings',
        folder: '/src/webshop',
        returnTo,
      },
    });
    installFakeApi({
      'repos:inspect': () => inspection,
      'repos:add': () => ({ id: 'r9' }) as never,
    });
    render(<AddRepoScreen folder="/src/webshop" />);
    await screen.findByText('Linked to project Shellie');
    await userEvent.click(
      screen.getByRole('button', { name: 'Add repository' }),
    );
    await waitFor(() => expect(useStore.getState().screen).toEqual(returnTo));
  });

  it('with returnTo, Back goes to the screen it came from', async () => {
    const returnTo = { kind: 'sprint' } as const;
    useStore.setState({
      screen: { kind: 'add-repo', from: 'settings', returnTo },
    });
    installFakeApi({});
    render(<AddRepoScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual(returnTo);
  });

  describe('in a project with a brain', () => {
    const facts = {
      address: 'https://dev.azure.com/org/Shellie/_git/webshop',
      role: 'work' as const,
      defaultBranch: 'develop',
      needs: [],
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      settings: null,
    };
    const start = (over: FakeHandlers = {}, found = inspection) => {
      useStore.setState({
        connections: [
          { id: 'c1', name: 'org', project: 'Shellie', provider: 'ado' },
        ] as never,
      });
      const fake = installFakeApi({
        'repos:inspect': () => found,
        'repos:add': () => ({ id: 'r9', name: 'webshop' }) as never,
        'brain:list': () => [
          brainView({
            id: 'b1',
            connectionId: 'c1',
            project: 'Shellie',
            templatesVersion: 999,
          }),
        ],
        'brain:project:get': () =>
          projectView({
            repositories: [
              {
                name: 'webshop',
                path: 'wiki/shellie-repo-webshop.md',
                state: 'proposed',
                facts,
                identity: 'x',
                summary: '',
                here: 'added',
                repoId: 'r9',
                problems: [],
              },
            ],
          }),
        'brain:project:save': () => ({ saved: [], note: null }),
        'project:saveSettings': () => ({ ok: true }),
        'project:moveSettings': () => ({ ok: true }),
        ...over,
      });
      render(<AddRepoScreen folder="/src/webshop" />);
      return (c: string) =>
        fake.calls.filter((x) => x.channel === c).map((x) => x.args);
    };
    const tick = () =>
      screen.findByRole('checkbox', {
        name: /Add it to the project, for everyone/,
      });
    const addIt = () =>
      userEvent.click(screen.getByRole('button', { name: 'Add repository' }));

    it('puts it in the project with what the team does with it and the settings shown, and writes no file', async () => {
      const calls = start();
      expect(await tick()).toBeChecked();
      expect(screen.getByText('Proposed settings')).toBeTruthy();
      expect(screen.queryByText(/Write .shellie.yml/)).toBeNull();
      await userEvent.selectOptions(
        screen.getByLabelText(/What do you do with it/),
        'reference',
      );
      await addIt();
      await waitFor(() =>
        expect(calls('project:saveSettings')).toEqual([
          [
            'c1',
            'r9',
            null,
            {
              baseBranch: 'develop',
              branchName: '{type}/{id}-{slug}',
              setupCommands: ['npm ci'],
            },
          ],
        ]),
      );
      expect(calls('repos:add')[0][1]).not.toHaveProperty('writeConfig');
      expect(calls('brain:project:save')).toMatchObject([
        [
          'b1',
          {
            repositories: [
              {
                path: 'wiki/shellie-repo-webshop.md',
                facts: { role: 'reference' },
                base: null,
              },
            ],
          },
        ],
      ]);
      expect(useStore.getState().notices).toEqual([]);
    });

    it('moves the settings of a file that is there already', async () => {
      const calls = start(
        {},
        {
          ...inspection,
          proposal: null,
          facts: { ...inspection.facts, existing: 'setup: make\n' },
        },
      );
      await tick();
      expect(
        screen.getByText(/These settings move into the project/),
      ).toBeTruthy();
      await addIt();
      await waitFor(() =>
        expect(calls('project:moveSettings')).toEqual([['c1', 'r9']]),
      );
    });

    it('unticked, only this computer knows it: nothing goes to the brain or a file', async () => {
      const calls = start();
      await userEvent.click(await tick());
      await addIt();
      await waitFor(() => expect(calls('repos:add')).toHaveLength(1));
      await waitFor(() =>
        expect(useStore.getState().screen.kind).toBe('settings'),
      );
      expect(calls('repos:add')[0][1]).not.toHaveProperty('writeConfig');
      expect(calls('brain:project:save')).toEqual([]);
    });

    it('says why when the project could not take it; the repository is added here all the same', async () => {
      start({
        'brain:project:save': () => {
          throw new Error('The brain is locked.');
        },
      });
      await tick();
      await addIt();
      await waitFor(() =>
        expect(useStore.getState().notices[0]?.message).toMatch(
          /webshop is on this computer, but not all of it is in the project\. .*The brain is locked\./,
        ),
      );
      expect(useStore.getState().screen.kind).toBe('settings');
    });
  });
});
