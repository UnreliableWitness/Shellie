import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Channels } from '../../../../shared/ipc';
import type { ConfigSource } from '../../../../shared/repoConfig';
import type { Repo, ShellieConfig } from '../../../../shared/types';
import { useStore } from '../../../store';
import { NO_WORK } from '../../../../shared/workAtRisk';
import { installFakeApi, noOverrides } from '../../../test-helpers/fakeApi';
import { brainView } from '../../../test-helpers/brainFixture';
import { useWorkItemTypes } from '../../../workItemTypes';
import { RepoScope } from '../RepoScope';

const webshop: Repo = {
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

const conn = {
  id: 'c1',
  name: 'unreliablewitness',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project: 'Shellie',
  user: null,
  status: 'ok' as const,
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};

const baseConfig: ShellieConfig = {
  base: 'main',
  branch: '{type}/{id}-{slug}',
  copy: [],
  setup: ['npm ci'],
  run: { dev: 'npm run dev' },
  found: true,
};

type ConfigResult = Channels['repos:config']['result'];

function configResult(
  over: Partial<Omit<ConfigResult, 'config'>> & {
    config?: Partial<ShellieConfig>;
    sourceOf?: Partial<Record<string, ConfigSource>>;
  } = {},
): ConfigResult {
  const { sourceOf, config, ...rest } = over;
  return {
    worktreeRoot: '/src/webshop.worktrees',
    ...noOverrides,
    sources: { ...noOverrides.sources, ...sourceOf },
    ...rest,
    config: { ...baseConfig, ...config },
  };
}

beforeEach(() => {
  useWorkItemTypes.getState().reset();
  useStore.setState({
    repos: [webshop],
    tasks: [],
    connections: [],
    notices: [],
    screen: { kind: 'settings' },
  });
});

describe('RepoScope categories', () => {
  it('editing setup commands sends repos:setOverride setup', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    const item = await screen.findByLabelText('Setup commands item 1');
    await userEvent.clear(item);
    await userEvent.type(item, 'npm install{Enter}');
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'setup', ['npm install']]),
    );
  });

  it('Reset sends null', async () => {
    const { calls } = installFakeApi({
      'repos:config': () =>
        configResult({
          config: { setup: ['npm install'] },
          sourceOf: { setup: 'override' },
        }),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    await screen.findByText('This computer only');
    await userEvent.click(
      screen.getByLabelText('More actions for Setup commands'),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reset' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'setup', null]),
    );
  });

  it('source label from .shellie.yml', async () => {
    installFakeApi({
      'repos:config': () =>
        configResult({
          config: { base: 'develop' },
          sourceOf: { base: 'file' },
        }),
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByLabelText('Base branch')).toHaveValue('develop');
    const row = document.getElementById('repo-general-base');
    expect(row).toHaveAttribute('data-modified', 'true');
    expect(row).toHaveTextContent('From .shellie.yml');
    // Not your override, so nothing to reset.
    await userEvent.click(
      screen.getByLabelText('More actions for Base branch'),
    );
    expect(screen.getByRole('menuitem', { name: 'Reset' })).toBeDisabled();
  });

  it('Base branch saves once on Enter then leaving the field', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    const input = await screen.findByLabelText('Base branch');
    await userEvent.clear(input);
    await userEvent.type(input, 'develop{Enter}');
    await userEvent.tab();
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'repos:setOverride'),
      ).toHaveLength(1),
    );
    expect(calls.filter((c) => c.channel === 'repos:setOverride')).toHaveLength(
      1,
    );
  });

  it('branch preview renders', async () => {
    installFakeApi({ 'repos:config': () => configResult() });
    render(<RepoScope repo={webshop} active />);
    expect(
      await screen.findByText('feature/1234-add-login-page'),
    ).toBeInTheDocument();
    const input = screen.getByLabelText('Branch name pattern');
    await userEvent.clear(input);
    await userEvent.type(input, 'users/me/{{id}');
    expect(screen.getByText('users/me/1234')).toBeInTheDocument();
  });

  it('work item types shown without a fold', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'workItems:types': () => [
        {
          name: 'Task',
          color: null,
          icon: null,
          states: [
            { name: 'To Do', color: null, category: 'todo' },
            { name: 'Doing', color: null, category: 'doing' },
          ],
        },
      ],
    });
    const linked = { ...webshop, connectionId: 'c1' };
    useStore.setState({ repos: [linked], connections: [conn] });
    render(<RepoScope repo={linked} active />);
    const select = await screen.findByLabelText('In Progress state for Task');
    expect(screen.queryByText('Override per type')).toBeNull();
    await userEvent.selectOptions(select, 'Doing');
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setWorkItemOnStart')?.args,
      ).toEqual([
        'r1',
        {
          moveToInProgress: true,
          assignToMe: true,
          stateOverrides: { Task: 'Doing' },
        },
      ]),
    );
  });

  it('no connection disables work item rows', async () => {
    const { calls } = installFakeApi({ 'repos:config': () => configResult() });
    render(<RepoScope repo={webshop} active />);
    expect(
      screen.getByRole('checkbox', {
        name: 'Move the work item to In Progress on start',
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: 'Assign it to me if unassigned' }),
    ).toBeDisabled();
    expect(
      screen.getAllByText('Link a project in General first').length,
    ).toBeGreaterThan(0);
    expect(document.getElementById('repo-workitems-source')).toBeNull();
    await screen.findByLabelText('Base branch');
    expect(calls.some((c) => c.channel === 'workItems:types')).toBe(false);
  });

  it('inherited repo shows the project name and Override copies the value', async () => {
    const projectValue = {
      moveToInProgress: false,
      assignToMe: true,
      stateOverrides: { Task: 'Doing' },
    };
    const { calls } = installFakeApi({ 'repos:config': () => configResult() });
    const inherited: Repo = {
      ...webshop,
      connectionId: 'c1',
      workItemOnStart: undefined,
    };
    useStore.setState({
      repos: [inherited],
      connections: [{ ...conn, workItemOnStart: projectValue }],
    });
    render(<RepoScope repo={inherited} active />);
    const source = document.getElementById('repo-workitems-source');
    expect(source).toHaveTextContent('Inherited from Shellie');
    expect(
      screen.queryByRole('checkbox', {
        name: 'Move the work item to In Progress on start',
      }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Override' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setWorkItemOnStart')?.args,
      ).toEqual(['r1', projectValue]),
    );
  });

  it('Reset to project default calls repos:clearWorkItemOnStart', async () => {
    const { calls } = installFakeApi({ 'repos:config': () => configResult() });
    const overriding: Repo = { ...webshop, connectionId: 'c1' };
    useStore.setState({ repos: [overriding], connections: [conn] });
    render(<RepoScope repo={overriding} active />);
    expect(document.getElementById('repo-workitems-source')).toHaveTextContent(
      'Overridden here',
    );
    expect(
      screen.getByRole('checkbox', {
        name: 'Move the work item to In Progress on start',
      }),
    ).toBeEnabled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Reset to project default' }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:clearWorkItemOnStart')?.args,
      ).toEqual(['r1']),
    );
  });

  it("General names the repo's project", async () => {
    installFakeApi({ 'repos:config': () => configResult() });
    useStore.setState({ connections: [conn] });
    render(<RepoScope repo={webshop} active />);
    const select = screen.getByLabelText('Project for webshop');
    expect(
      Array.from((select as HTMLSelectElement).options).map((o) => o.text)[0],
    ).toBe('No project');
    expect(
      document.getElementById('repo-general-connection'),
    ).toHaveTextContent('Project');
    expect(
      document.getElementById('repo-general-connection'),
    ).toHaveTextContent("The Azure DevOps project this repo's work items");
  });

  it('General says issues for a repo on a GitHub project', async () => {
    installFakeApi({ 'repos:config': () => configResult() });
    const linked: Repo = { ...webshop, connectionId: 'g1' };
    useStore.setState({
      repos: [linked],
      connections: [{ ...conn, id: 'g1', provider: 'github' as const }],
    });
    render(<RepoScope repo={linked} active />);
    const row = document.getElementById('repo-general-connection');
    expect(row).toHaveTextContent(
      "The GitHub project this repo's issues come from.",
    );
    expect(row).not.toHaveTextContent('Azure DevOps');
  });

  it('Create .shellie.yml shown only without a file', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult({ config: { found: false } }),
      'repos:createConfigFile': () => ({ ...webshop, configFound: true }),
    });
    const bare = { ...webshop, configFound: false };
    const { unmount } = render(<RepoScope repo={bare} active />);
    const create = await screen.findByRole('button', {
      name: 'Create .shellie.yml',
    });
    expect(
      screen.queryByRole('button', { name: 'Open .shellie.yml' }),
    ).toBeNull();
    await userEvent.click(create);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'repos:createConfigFile')).toBe(
        true,
      ),
    );
    unmount();

    installFakeApi({ 'repos:config': () => configResult() });
    render(<RepoScope repo={webshop} active />);
    expect(
      await screen.findByRole('button', { name: 'Open .shellie.yml' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create .shellie.yml' }),
    ).toBeNull();
  });

  it('settings in the project that cannot be read: the reason, and no file to create', async () => {
    installFakeApi({
      'repos:config': () =>
        configResult({
          config: { found: false },
          fileError: 'It broke.',
          pageUnread: true,
        }),
    });
    render(<RepoScope repo={webshop} active />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('It broke. Settings below');
    expect(alert).not.toHaveTextContent('.shellie.yml');
    expect(screen.getByText('Settings could not be read')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create .shellie.yml' }),
    ).toBeNull();
  });

  it('broken file shows the banner and still renders rows', async () => {
    installFakeApi({
      'repos:config': () =>
        configResult({
          config: { found: false },
          fileError: 'setup must be a list',
        }),
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'setup must be a list',
    );
    expect(screen.getByLabelText('Setup commands item 1')).toHaveValue(
      'npm ci',
    );
    expect(
      screen.getByRole('button', { name: 'Open .shellie.yml' }),
    ).toBeInTheDocument();
  });

  it('Remove asks to confirm', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'repos:remove': () => undefined,
    });
    render(<RepoScope repo={webshop} active />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove repository' }),
    );
    expect(calls.some((c) => c.channel === 'repos:remove')).toBe(false);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'repos:remove')?.args).toEqual([
        'r1',
      ]),
    );
  });

  it('Remove of Shellie’s copy names the work that is lost and deletes it only on confirm', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'repos:remove': () => undefined,
      'repos:removeCheck': () => ({
        deletesFolder: true,
        refusal: null,
        work: {
          ...NO_WORK,
          uncommitted: 1,
          unpushed: ['fix', 'feature/y'],
          stashes: 2,
          detached: 1,
          worktrees: [{ name: 'fix-login', uncommitted: 3 }],
        },
        localFiles: ['.env', 'a', 'b', 'c', 'd', 'e', 'f'],
        seen: 'seen-3',
      }),
    });
    render(<RepoScope repo={{ ...webshop, managed: true }} active />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove repository' }),
    );
    const bar = await screen.findByRole('alertdialog');
    expect(bar).toHaveTextContent(
      'Remove webshop and delete Shellie’s copy of it?',
    );
    expect(bar).toHaveTextContent('Your work that is not pushed is lost.');
    await waitFor(() =>
      expect(bar).toHaveTextContent(
        '1 file has changes that are not committed.',
      ),
    );
    expect(bar).toHaveTextContent(
      'Branches fix, feature/y have commits that are not pushed.',
    );
    expect(bar).toHaveTextContent('2 stashes are kept in it.');
    expect(bar).toHaveTextContent(
      'The local files Shellie keeps for it are deleted too: .env, a, b, c, d and 2 more.',
    );
    expect(bar).toHaveTextContent('1 commit is on no branch and not pushed.');
    expect(bar).toHaveTextContent(
      'The finished task folder fix-login has 3 files with changes that are not committed.',
    );
    expect(calls.some((c) => c.channel === 'repos:remove')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'repos:remove')?.args).toEqual([
        'r1',
        { deleteFolder: true, seen: 'seen-3' },
      ]),
    );
  });

  it('Remove says in place why it is refused, and asks nothing', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'repos:removeCheck': () => ({
        deletesFolder: true,
        refusal: 'A terminal is open in the folder of webshop. Close it first.',
        work: null,
        seen: 's',
      }),
    });
    render(<RepoScope repo={{ ...webshop, managed: true }} active />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove repository' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A terminal is open in the folder of webshop. Close it first.',
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.some((c) => c.channel === 'repos:remove')).toBe(false);
  });

  it('reloads when repos:changed is broadcast', async () => {
    let base = 'main';
    const { emit } = installFakeApi({
      'repos:config': () => configResult({ config: { base } }),
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByLabelText('Base branch')).toHaveValue('main');
    base = 'develop';
    emit('repos:changed', [webshop]);
    await waitFor(() =>
      expect(screen.getByLabelText('Base branch')).toHaveValue('develop'),
    );
  });

  it('sets the apm list from the checkboxes', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult({ config: { apm: ['claude'] } }),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByLabelText('Agent packages')).toHaveValue(
      'choose',
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'opencode' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'apm', ['claude', 'opencode']]),
    );
  });

  it('unticking the last apm box stores Off, not an empty list', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => configResult({ config: { apm: ['claude'] } }),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByLabelText('Agent packages')).toHaveValue(
      'choose',
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'claude' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'apm', false]),
    );
  });

  it('saves this repo’s editor', async () => {
    let current = {} as Channels['settings:get']['result'];
    const { calls } = installFakeApi({
      'repos:config': () => configResult(),
      'editor:installed': () => [
        { id: 'vscode', label: 'VS Code' },
        { id: 'visualstudio', label: 'Visual Studio' },
      ],
      'settings:save': (s) => (current = s),
    });
    render(<RepoScope repo={webshop} active />);
    await userEvent.selectOptions(
      await screen.findByLabelText('Editor for webshop'),
      'vscode',
    );
    await waitFor(() =>
      expect(current.editor?.repos).toEqual({
        r1: { editor: 'vscode', solution: null },
      }),
    );
    expect(calls.some((c) => c.channel === 'editor:installed')).toBe(true);
  });
});

describe('RepoScope: settings from the project', () => {
  /** On this computer only the accepted (old) commands may run; the page says something else. */
  const fromPage = (waits: ('setup' | 'run' | 'apm')[]) =>
    configResult({
      config: { base: 'develop', setup: ['old'], run: {} },
      sourceOf: { base: 'page', setup: 'page', run: 'override' },
      page: {
        settings: {
          baseBranch: 'develop',
          setupCommands: ['new'],
          runCommands: { dev: 'theirs' },
        },
        commands: { setup: ['new'], run: { dev: 'theirs' }, apm: null },
        defaults: { setup: ['npm ci'], run: {}, apm: null },
        waits,
      },
    });
  const row = (id: string) => document.getElementById(id)!;

  it('shows the page’s own values read-only, never the ones that may run here', async () => {
    installFakeApi({ 'repos:config': () => fromPage(['setup']) });
    render(<RepoScope repo={webshop} active />);
    await screen.findByText('new');
    const setup = row('repo-setup-commands');
    expect(setup).toHaveTextContent('From the project');
    expect(setup).not.toHaveTextContent('old');
    expect(setup).toHaveTextContent('Review them in the brain.');
    expect(screen.queryByLabelText('Setup commands item 1')).toBeNull();
    expect(row('repo-general-base')).toHaveTextContent('develop');
    expect(screen.queryByLabelText('Base branch')).toBeNull();
    // This computer's own value is edited as ever.
    expect(row('repo-run-commands')).toHaveTextContent('This computer only');
    expect(row('repo-run-commands')).toHaveTextContent(
      /The project says.*theirs/,
    );
  });

  it('a command field the page no longer sets shows Shellie’s default, not the old accepted one', async () => {
    installFakeApi({
      'repos:config': () =>
        configResult({
          // What runs here until the removal is accepted.
          config: { setup: ['old'], run: { dev: 'old run' }, apm: ['claude'] },
          sourceOf: { base: 'page' },
          page: {
            settings: { baseBranch: 'main' },
            commands: { setup: null, run: null, apm: null },
            defaults: { setup: ['npm ci'], run: {}, apm: null },
            waits: ['setup'],
          },
        }),
    });
    render(<RepoScope repo={webshop} active />);
    expect(await screen.findByLabelText('Setup commands item 1')).toHaveValue(
      'npm ci',
    );
    expect(row('repo-setup-commands')).toHaveTextContent('Default');
    expect(row('repo-setup-commands')).toHaveTextContent(
      'Review them in the brain.',
    );
    expect(screen.queryByDisplayValue(/^old/)).toBeNull();
    expect(screen.getByLabelText('Agent packages')).toHaveValue('auto');
    expect(row('repo-run-commands')).not.toHaveTextContent('Review them');
  });

  it('does not offer to create a .shellie.yml', async () => {
    installFakeApi({ 'repos:config': () => fromPage([]) });
    render(<RepoScope repo={{ ...webshop, configFound: false }} active />);
    await screen.findByText('Settings from the project');
    expect(
      screen.queryByRole('button', { name: 'Create .shellie.yml' }),
    ).toBeNull();
    expect(screen.queryByText(/wait for someone to accept/)).toBeNull();
  });

  it('Change on this computer edits the page’s value into an override', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => fromPage([]),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    await screen.findByText('new');
    await userEvent.click(
      within(row('repo-setup-commands')).getByRole('button', {
        name: 'Change on this computer',
      }),
    );
    expect(calls.some((c) => c.channel === 'repos:setOverride')).toBe(false);
    const item = screen.getByLabelText('Setup commands item 1');
    expect(item).toHaveValue('new');
    await userEvent.clear(item);
    await userEvent.type(item, 'mine{Enter}');
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'setup', ['mine']]),
    );
  });

  it('Change for everyone opens the repository’s card', async () => {
    const go = vi.fn();
    const repo = { ...webshop, connectionId: 'c1' };
    useStore.setState({ repos: [repo], connections: [conn], go });
    installFakeApi({
      'repos:config': () => fromPage([]),
      'brain:list': () => [
        brainView({ id: 'b1', connectionId: 'c1', project: 'Shellie' }),
      ],
    });
    render(<RepoScope repo={repo} active />);
    const setup = await screen
      .findByText('new')
      .then(() => row('repo-setup-commands'));
    await userEvent.click(
      await within(setup).findByRole('button', {
        name: 'Change for everyone',
      }),
    );
    expect(go).toHaveBeenCalledWith({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
      repoId: 'r1',
    });
  });

  it('Use the project’s takes this computer’s own value away', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => fromPage([]),
      'repos:setOverride': () => webshop,
    });
    render(<RepoScope repo={webshop} active />);
    await screen.findByText('new');
    await userEvent.click(
      within(row('repo-run-commands')).getByRole('button', {
        name: 'Use the project’s',
      }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'repos:setOverride')?.args,
      ).toEqual(['r1', 'run', null]),
    );
  });

  it('a project with a brain asks where to change a value that is still in .shellie.yml', async () => {
    const repo = { ...webshop, connectionId: 'c1', configFound: false };
    useStore.setState({ repos: [repo], connections: [conn] });
    installFakeApi({
      'repos:config': () =>
        configResult({
          config: { setup: ['make'] },
          sourceOf: { setup: 'file' },
        }),
      'brain:list': () => [
        brainView({ id: 'b1', connectionId: 'c1', project: 'Shellie' }),
      ],
    });
    render(<RepoScope repo={repo} active />);
    await screen.findByText('make');
    const setup = row('repo-setup-commands');
    await within(setup).findByRole('button', { name: 'Change for everyone' });
    expect(screen.queryByLabelText('Setup commands item 1')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Create .shellie.yml' }),
    ).toBeNull();
    await userEvent.click(
      within(setup).getByRole('button', { name: 'Change on this computer' }),
    );
    expect(screen.getByLabelText('Setup commands item 1')).toHaveValue('make');
  });
});
