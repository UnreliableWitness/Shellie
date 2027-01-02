import { bothHaveRoom, claudeUsed } from '../test-helpers/roomFixture';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repo } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, noOverrides } from '../test-helpers/fakeApi';
import { NewTaskScreen } from './NewTaskScreen';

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
const config = {
  ...noOverrides,
  config: {
    base: 'main',
    branch: '{type}/{id}-{slug}',
    copy: ['.env', '.env.local'],
    setup: ['npm ci', 'npm run build'],
    run: {},
    found: true,
  },
};

beforeEach(() =>
  useStore.setState({
    repos: [webshop],
    tasks: [],
    connections: [],
    connectionId: null,
    notices: [],
    screen: { kind: 'new-task' },
  }),
);

describe('NewTaskScreen', () => {
  it('prefills branch and folder from the work item and the repo template', async () => {
    installFakeApi({
      'repos:config': () => config,
      'tasks:folderPreview': (_r, _c, slug) => `/src/webshop.worktrees/${slug}`,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(
      screen.getByLabelText('Title'),
      'Show estimated delivery date on product page',
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Branch')).toHaveValue(
        'feature/48231-show-estimated-delivery-date-on-product',
      ),
    );
    expect(
      screen.getByText(
        '/src/webshop.worktrees/48231-show-estimated-delivery-date-on-product',
      ),
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'Bug');
    expect(screen.getByLabelText('Branch')).toHaveValue(
      'bugfix/48231-show-estimated-delivery-date-on-product',
    );
  });

  it('shows a broken .shellie.yml and does not create a task', async () => {
    installFakeApi({
      'repos:config': () => ({
        ...config,
        fileError: '/src/webshop/.shellie.yml: not valid YAML: bad',
      }),
    });
    render(<NewTaskScreen />);
    expect(
      await screen.findByText('/src/webshop/.shellie.yml: not valid YAML: bad'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Broken');
    expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
  });

  it('keeps a branch the user edited by hand', async () => {
    installFakeApi({ 'repos:config': () => config });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Title'), 'One');
    await userEvent.clear(screen.getByLabelText('Branch'));
    await userEvent.type(screen.getByLabelText('Branch'), 'custom/x');
    await userEvent.type(screen.getByLabelText('Title'), ' two');
    expect(screen.getByLabelText('Branch')).toHaveValue('custom/x');
  });

  it('uses the task name for a blank task', async () => {
    installFakeApi({ 'repos:config': () => config });
    render(<NewTaskScreen />);
    await userEvent.click(screen.getByRole('tab', { name: 'Blank' }));
    await userEvent.type(
      screen.getByLabelText('Task name'),
      'Spike new search',
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Branch')).toHaveValue(
        'feature/spike-new-search',
      ),
    );
  });

  describe('a blank task without a name', () => {
    const open = async (answers: Parameters<typeof installFakeApi>[0] = {}) => {
      const a = installFakeApi({
        'repos:config': () => config,
        'tasks:create': () => ({ id: 't1' }) as never,
        ...answers,
      });
      render(<NewTaskScreen initial={{ blank: true }} />);
      const name = await screen.findByLabelText('Task name');
      const create = screen.getByRole('button', { name: 'Create task' });
      const sent = async () => {
        await waitFor(() => expect(create).toBeEnabled());
        await userEvent.click(create);
        await waitFor(() =>
          expect(a.calls.some((c) => c.channel === 'tasks:create')).toBe(true),
        );
        return a.calls.find((c) => c.channel === 'tasks:create')!.args[0];
      };
      return { ...a, name, create, sent };
    };

    it('shows the name Shellie gives, and is made with it', async () => {
      const { name, sent } = await open();
      await waitFor(() =>
        expect(name).toHaveAttribute('placeholder', 'heisenbug'),
      );
      expect(name).toHaveValue('');
      expect(
        screen.getByText('Leave it empty, or type your own.'),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByLabelText('Branch')).toHaveValue(
          'feature/heisenbug',
        ),
      );
      expect(await sent()).toMatchObject({
        name: 'heisenbug',
        branch: 'feature/heisenbug',
        proposed: { branch: true },
        workItem: null,
      });
    });

    it('keeps a branch typed by hand', async () => {
      const { sent } = await open();
      const branch = screen.getByLabelText('Branch');
      await waitFor(() => expect(branch).toHaveValue('feature/heisenbug'));
      await userEvent.clear(branch);
      await userEvent.type(branch, 'spike/mine');
      expect(await sent()).toMatchObject({
        name: 'heisenbug',
        branch: 'spike/mine',
        proposed: { branch: false },
      });
    });

    it('takes a typed name, and its own again when that is emptied', async () => {
      const { name, sent } = await open();
      await userEvent.type(name, 'Spike');
      await waitFor(() =>
        expect(screen.getByLabelText('Branch')).toHaveValue('feature/spike'),
      );
      await userEvent.clear(name);
      await waitFor(() =>
        expect(screen.getByLabelText('Branch')).toHaveValue(
          'feature/heisenbug',
        ),
      );
      await userEvent.type(name, 'Spike');
      expect(await sent()).not.toHaveProperty('proposed');
    });

    it('asks again for another repository, and works without one', async () => {
      const { name, sent } = await open({
        'tasks:proposeName': (repoId) => (repoId ? 'heisenbug' : 'yak-shave'),
      });
      await waitFor(() =>
        expect(name).toHaveAttribute('placeholder', 'heisenbug'),
      );
      await userEvent.selectOptions(screen.getByLabelText('Repo'), '');
      await waitFor(() =>
        expect(screen.getByLabelText('Task name')).toHaveAttribute(
          'placeholder',
          'yak-shave',
        ),
      );
      expect(await sent()).toMatchObject({
        repoId: null,
        name: 'yak-shave',
        proposed: { branch: true },
      });
    });

    it('stays on Blank when another repository of the project is chosen', async () => {
      useStore.setState({
        connections: [
          {
            id: 'c1',
            name: 'uw',
            project: 'Shellie',
            provider: 'azure-devops',
          },
        ] as never,
        connectionId: 'c1',
        repos: [
          { ...webshop, connectionId: 'c1' },
          { ...webshop, id: 'r2', name: 'api', connectionId: 'c1' },
        ],
      });
      const { sent } = await open();
      await userEvent.selectOptions(screen.getByLabelText('Repo'), 'r2');
      expect(screen.getByLabelText('Task name')).toBeInTheDocument();
      expect(await sent()).toMatchObject({ repoId: 'r2', workItem: null });
    });

    it('does not ask for a name while Shellie finds one', async () => {
      const { create } = await open({
        'tasks:proposeName': () => new Promise<string>(() => {}),
      });
      await waitFor(() =>
        expect(create).toHaveAccessibleDescription('Finding a name'),
      );
      expect(create).toBeDisabled();
    });

    it('needs a name when Shellie could not give one', async () => {
      const { name, create } = await open({
        'tasks:proposeName': () => Promise.reject(new Error('down')),
      });
      await waitFor(() =>
        expect(create).toHaveAccessibleDescription('Give the task a name'),
      );
      await userEvent.type(name, 'Spike');
      await waitFor(() => expect(create).toBeEnabled());
    });
  });

  it('creates the task with the chosen options and opens the setup screen', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    await waitFor(() =>
      expect(screen.getByLabelText('npm run build')).toBeChecked(),
    );
    await userEvent.click(screen.getByLabelText('npm run build'));
    await userEvent.click(screen.getByLabelText('Open a shell tab'));
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'setup',
        taskId: 't1',
      }),
    );
    const create = calls.find((c) => c.channel === 'tasks:create');
    expect(create?.args[0]).toEqual({
      repoId: 'r1',
      baseRef: 'origin/main',
      name: '',
      workItem: {
        id: '48231',
        type: 'User Story',
        title: 'Delivery date',
        url: null,
        project: null,
      },
      branch: 'feature/48231-delivery-date',
      copy: true,
      commands: ['npm ci'],
      startClaude: true,
      openShell: false,
      openCopilot: false,
      openOpencode: false,
      openCodex: false,
      environment: 'development',
    });
  });

  it('lists in the confirm only the names that reach a tab setup opens', async () => {
    const value = { mask: '••••', source: null, changedAt: 'x' };
    installFakeApi({
      'repos:config': () => config,
      'secrets:list': () => [
        {
          id: '1',
          scope: { repoId: 'r1' },
          name: 'SHELL_KEY',
          givenTo: ['shell'],
          values: { uat: value },
        },
        {
          id: '2',
          scope: { repoId: 'r1' },
          name: 'RUN_ONLY',
          givenTo: ['run'],
          values: { uat: value },
        },
        {
          id: '3',
          scope: 'all',
          name: 'DEV_ONLY',
          givenTo: ['shell'],
          values: { development: value },
        },
      ],
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    await waitFor(() => expect(screen.getByLabelText('npm ci')).toBeChecked());
    await userEvent.selectOptions(screen.getByLabelText('Environment'), 'uat');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    const confirm = screen.getByRole('alertdialog', {
      name: 'Start 48231 on UAT?',
    });
    await waitFor(() => expect(confirm).toHaveTextContent('SHELL_KEY'));
    expect(confirm).not.toHaveTextContent('RUN_ONLY');
    expect(confirm).not.toHaveTextContent('DEV_ONLY');
    expect(screen.getByRole('button', { name: 'Use UAT' })).toBeEnabled();
  });

  it('names in the confirm only the tabs a stored value goes into', async () => {
    const value = { mask: '••••', source: null, changedAt: 'x' };
    installFakeApi({
      'repos:config': () => config,
      'secrets:list': () => [
        {
          id: '2',
          scope: { repoId: 'r1' },
          name: 'RUN_ONLY',
          givenTo: ['run'],
          values: { uat: value },
        },
        {
          id: '3',
          scope: { repoId: 'r1' },
          name: 'SETUP_KEY',
          givenTo: ['setup'],
          values: { uat: value },
        },
      ],
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    await waitFor(() => expect(screen.getByLabelText('npm ci')).toBeChecked());
    await userEvent.selectOptions(screen.getByLabelText('Environment'), 'uat');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    const confirm = screen.getByRole('alertdialog', {
      name: 'Start 48231 on UAT?',
    });
    await waitFor(() => expect(confirm).toHaveTextContent('SETUP_KEY'));
    expect(confirm).toHaveTextContent('These go into Setup until');
    expect(confirm).not.toHaveTextContent('your shell');
  });

  it('offers the four environments with the repo default selected', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'secrets:repoDefault': () => 'test',
    });
    render(<NewTaskScreen />);
    const select = screen.getByLabelText('Environment');
    await waitFor(() => expect(select).toHaveValue('test'));
    expect(
      [...(select as HTMLSelectElement).options].map((o) => o.textContent),
    ).toEqual(['Development', 'Test', 'UAT', 'Production']);
    expect(calls).toContainEqual({
      channel: 'secrets:repoDefault',
      args: ['r1'],
    });
  });

  it('asks before creating a task on Production, and sends the confirm', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    await waitFor(() =>
      expect(screen.getByLabelText('Environment')).toHaveValue('development'),
    );
    await userEvent.selectOptions(
      screen.getByLabelText('Environment'),
      'production',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    const confirm = screen.getByRole('alertdialog', {
      name: 'Start 48231 on Production?',
    });
    expect(confirm).toHaveTextContent('60 minutes');
    expect(calls.some((c) => c.channel === 'tasks:create')).toBe(false);
    await userEvent.click(
      screen.getByRole('button', { name: 'Use Production for 60 min' }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'tasks:create')?.args[0]).toEqual(
        expect.objectContaining({
          environment: 'production',
          environmentConfirmed: true,
        }),
      ),
    );
  });

  it('opens Copilot CLI when ticked, and says that it does not get the task', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    const box = screen.getByLabelText(
      'Open Copilot CLI (counted, but it does not get the task)',
    );
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({ openCopilot: true }),
    );
  });

  it('pre-ticks the tabs chosen in Settings and can start OpenCode', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => ({
        ...defaultSettings(),
        defaultTerminals: {
          claude: false,
          copilot: false,
          opencode: true,
          codex: false,
          shell: true,
        },
      }),
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Delivery date');
    const opencode = screen.getByLabelText('Start OpenCode with the task');
    await waitFor(() => expect(opencode).toBeChecked());
    expect(
      screen.getByLabelText(/Open Claude Code with the task loaded/),
    ).not.toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({
        startClaude: false,
        openShell: true,
        openCopilot: false,
        openOpencode: true,
      }),
    );
  });

  it('shows the error and stays open when create fails', async () => {
    installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => {
        throw new Error('Branch feature/x already exists in webshop');
      },
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'x');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(useStore.getState().notices[0]?.message).toMatch(/already exists/),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'new-task' });
  });

  it('requires both id and title in work-item mode', async () => {
    installFakeApi({ 'repos:config': () => config });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Title'), 'Only a title');
    await waitFor(() =>
      expect(screen.getByLabelText('npm run build')).toBeChecked(),
    );
    expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled();
  });

  it('says next to a disabled Create what is missing', async () => {
    installFakeApi({ 'repos:config': () => config });
    render(<NewTaskScreen />);
    const create = screen.getByRole('button', { name: 'Create task' });
    await waitFor(() =>
      expect(screen.getByLabelText('npm run build')).toBeChecked(),
    );
    expect(create).toHaveAccessibleDescription('Enter the id and the title');
    await userEvent.type(screen.getByLabelText('Title'), 'Only a title');
    expect(create).toHaveAccessibleDescription('Enter the work item id');
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    expect(create).toBeEnabled();
    expect(create).toHaveAccessibleDescription('');
    await userEvent.clear(screen.getByLabelText('Branch'));
    expect(create).toBeDisabled();
    expect(create).toHaveAccessibleDescription('Give the branch a name');
    await userEvent.click(screen.getByRole('tab', { name: 'Blank' }));
    // Shellie has a name for it.
    expect(create).toHaveAccessibleDescription('');
  });

  it('names the tab in the panel heading until there is a work item', async () => {
    installFakeApi({ 'repos:config': () => config });
    render(<NewTaskScreen />);
    const panel = screen.getByRole('region', { name: 'Task preview' });
    expect(
      within(panel).getByText('Work item, entered by hand'),
    ).toBeInTheDocument();
    expect(within(panel).queryByText('Blank task')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    expect(within(panel).getByText('User Story 48231')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Blank' }));
    expect(within(panel).getByText('Blank task')).toBeInTheDocument();
    expect(within(panel).getByText('heisenbug')).toBeInTheDocument();
  });

  it("shows the folder main says the task will be made in: the task folder's home for a project", async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:folderPreview': (repoId, _connectionId, slug) =>
        `/data/workspaces/shop/tasks/${slug}/${repoId === 'r1' ? 'webshop' : '?'}`,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '7');
    await userEvent.type(screen.getByLabelText('Title'), 'Fix it');
    expect(
      await screen.findByText('/data/workspaces/shop/tasks/7-fix-it/webshop'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('/src/webshop.worktrees/7-fix-it'),
    ).not.toBeInTheDocument();
    expect(calls).toContainEqual({
      channel: 'tasks:folderPreview',
      args: ['r1', null, '7-fix-it'],
    });
  });

  it('keeps the last folder main gave while the next answer is on its way, never the old layout', async () => {
    let answer: (p: string) => void = () => {};
    installFakeApi({
      'repos:config': () => config,
      'tasks:folderPreview': (_r, _c, slug) =>
        slug === '7-fix'
          ? `/data/workspaces/shop/tasks/${slug}/webshop`
          : new Promise<string>((r) => (answer = r)),
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '7');
    await userEvent.type(screen.getByLabelText('Title'), 'Fix');
    expect(
      await screen.findByText('/data/workspaces/shop/tasks/7-fix/webshop'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Title'), ' it');
    expect(
      screen.getByText('/data/workspaces/shop/tasks/7-fix/webshop'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/webshop\.worktrees/)).not.toBeInTheDocument();
    act(() => answer('/data/workspaces/shop/tasks/7-fix-it/webshop'));
    expect(
      await screen.findByText('/data/workspaces/shop/tasks/7-fix-it/webshop'),
    ).toBeInTheDocument();
  });

  it('keeps Create outside the part of the panel that scrolls, and the folder whole in its title', async () => {
    installFakeApi({
      'repos:config': () => config,
      'tasks:folderPreview': (_r, _c, slug) => `/src/webshop.worktrees/${slug}`,
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '7');
    await userEvent.type(screen.getByLabelText('Title'), 'Fix it');
    const folder = await screen.findByText('/src/webshop.worktrees/7-fix-it');
    expect(folder.closest('.newtask-folder')).toHaveAttribute(
      'title',
      '/src/webshop.worktrees/7-fix-it',
    );
    const create = screen.getByRole('button', { name: 'Create task' });
    expect(create.closest('.newtask-foot')).not.toBeNull();
    expect(create.closest('.newtask-details-body')).toBeNull();
    expect(folder.closest('.newtask-details-body')).not.toBeNull();
  });

  it('keeps the text it was sent to look for in a project without a repository', async () => {
    installFakeApi({
      'repos:config': () => config,
      'workItems:currentIteration': () => null,
      'workItems:search': () => [],
    });
    useStore.setState({
      // Linked to no project.
      repos: [webshop],
      connections: [
        { id: 'c1', name: 'uw', project: 'Shellie', provider: 'azure-devops' },
      ] as never,
    });
    render(<NewTaskScreen initial={{ connectionId: 'c1', search: 'login' }} />);
    expect(await screen.findByLabelText('Search work items')).toHaveValue(
      'login',
    );
  });

  it('preselects the work item and repo it was opened with', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'workItems:currentIteration': () => ({
        path: 'Shellie\\Sprint 1',
        name: 'Sprint 1',
      }),
      'workItems:search': () => [],
      'tasks:create': () => ({ id: 't9' }) as never,
    });
    const linked = { ...webshop, id: 'r2', name: 'api', connectionId: 'c1' };
    useStore.setState({
      repos: [webshop, linked],
      connections: [
        {
          id: 'c1',
          name: 'uw',
          organizationUrl: 'https://dev.azure.com/unreliablewitness',
          project: 'Shellie',
          user: 'D',
          status: 'ok',
          checkedAt: null,
          userUniqueName: null,
          provider: 'azure-devops' as const,
          workItemOnStart: {
            moveToInProgress: true,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    });
    const workItem = {
      id: '12',
      type: 'Bug',
      title: 'Broken checkout',
      url: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
      project: null,
    };
    render(<NewTaskScreen initial={{ workItem, repoId: 'r2' }} />);
    expect(screen.getByLabelText('Repo')).toHaveValue('r2');
    expect(screen.getByRole('tab', { name: 'Work item' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Branch')).toHaveValue(
        'bugfix/12-broken-checkout',
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({ repoId: 'r2', workItem }),
    );
  });

  it("starts on the project's default repository, else its first repo, before a repo linked to no project", async () => {
    installFakeApi({
      'repos:config': () => config,
      'workItems:currentIteration': () => null,
      'workItems:search': () => [],
    });
    const api = { ...webshop, id: 'r2', name: 'api', connectionId: 'c1' };
    const web = { ...webshop, id: 'r3', name: 'web', connectionId: 'c1' };
    const connection = {
      id: 'c1',
      name: 'uw',
      organizationUrl: 'https://dev.azure.com/unreliablewitness',
      project: 'Shellie',
      user: 'D',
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
    // webshop is linked to no project and was added first.
    useStore.setState({
      repos: [webshop, api, web],
      connections: [connection],
      connectionId: 'c1',
    });
    const first = render(<NewTaskScreen />);
    expect(screen.getByLabelText('Repo')).toHaveValue('r2');
    first.unmount();

    useStore.setState({
      connections: [{ ...connection, defaultRepoId: 'r3' }],
    });
    const second = render(<NewTaskScreen />);
    expect(screen.getByLabelText('Repo')).toHaveValue('r3');
    second.unmount();

    // A repo it was opened with still wins.
    render(<NewTaskScreen initial={{ repoId: 'r2' }} />);
    expect(screen.getByLabelText('Repo')).toHaveValue('r2');
  });

  it('returns to the previous page on Cancel', async () => {
    installFakeApi({ 'repos:config': () => config });
    useStore.setState({ screen: { kind: 'settings' }, previous: null });
    useStore.getState().go({ kind: 'new-task' });
    render(<NewTaskScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useStore.getState().screen).toEqual({ kind: 'settings' });
  });

  it('creates a task from a picked work item when the repo has a connection', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'workItems:currentIteration': () => ({
        path: 'Shellie\\Sprint 1',
        name: 'Sprint 1',
      }),
      'workItems:search': () => [
        {
          id: '12',
          type: 'Issue',
          title: 'Save delivery address',
          state: 'To Do',
          areaPath: 'Shellie',
          iterationPath: 'Shellie\\Sprint 1',
          assignedTo: null,
          url: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
          project: null,
          tags: [],
        },
      ],
      'tasks:create': () => ({ id: 't9' }) as never,
    });
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [
        {
          id: 'c1',
          name: 'uw',
          organizationUrl: 'https://dev.azure.com/unreliablewitness',
          project: 'Shellie',
          user: 'D',
          status: 'ok',
          checkedAt: null,
          userUniqueName: null,
          provider: 'azure-devops' as const,
          workItemOnStart: {
            moveToInProgress: true,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    });
    render(<NewTaskScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Save delivery address/ }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Branch')).toHaveValue(
        'feature/12-save-delivery-address',
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({
        workItem: {
          id: '12',
          type: 'Issue',
          title: 'Save delivery address',
          url: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
        },
      }),
    );
  });

  const conn = {
    id: 'c1',
    name: 'uw',
    organizationUrl: 'https://dev.azure.com/unreliablewitness',
    project: 'Shellie',
    user: 'D',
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
  const pickerApi = {
    'repos:config': () => config,
    'workItems:currentIteration': () => ({ path: 'p', name: 'S' }),
    'workItems:search': () => [],
  };

  it('follows the selected repo between picker and typed form', async () => {
    installFakeApi(pickerApi);
    useStore.setState({
      repos: [
        { ...webshop, connectionId: 'c1' },
        { ...webshop, id: 'r2', name: 'plain' },
      ],
      connections: [conn],
    });
    render(<NewTaskScreen />);
    expect(
      await screen.findByLabelText('Search work items'),
    ).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Task preview' });
    expect(panel.querySelector('.newtask-preview-type')).toHaveTextContent(
      /^Work item$/,
    );
    expect(panel.querySelector('.newtask-preview-title')).toHaveTextContent(
      'Pick a work item',
    );
    expect(within(panel).queryByText('Blank task')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create task' }),
    ).toHaveAccessibleDescription('Pick a work item');
    await userEvent.selectOptions(screen.getByLabelText('Repo'), 'plain');
    expect(await screen.findByLabelText('Work item id')).toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Work item' }),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Repo'), 'webshop');
    expect(
      await screen.findByLabelText('Search work items'),
    ).toBeInTheDocument();
  });

  it('falls back to the typed form when the repo loses its connection', async () => {
    installFakeApi(pickerApi);
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [conn],
    });
    render(<NewTaskScreen />);
    expect(
      await screen.findByLabelText('Search work items'),
    ).toBeInTheDocument();
    act(() =>
      useStore.setState({ repos: [{ ...webshop, connectionId: null }] }),
    );
    expect(await screen.findByLabelText('Work item id')).toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Work item' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the work item when switching to another repo on the same connection', async () => {
    const { calls } = installFakeApi({
      ...pickerApi,
      'tasks:create': () => ({ id: 't9' }) as never,
    });
    useStore.setState({
      repos: [
        { ...webshop, connectionId: 'c1' },
        { ...webshop, id: 'r2', name: 'api', connectionId: 'c1' },
      ],
      connections: [conn],
    });
    const workItem = {
      id: '12',
      type: 'Bug',
      title: 'Broken checkout',
      url: 'u',
      project: null,
    };
    render(<NewTaskScreen initial={{ workItem, repoId: 'r1' }} />);
    await userEvent.selectOptions(screen.getByLabelText('Repo'), 'api');
    await waitFor(() =>
      expect(screen.getByLabelText('Branch')).toHaveValue(
        'bugfix/12-broken-checkout',
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({ repoId: 'r2', workItem }),
    );
  });

  it('clears the picked item when the repo switches to another connection', async () => {
    installFakeApi({
      ...pickerApi,
      'workItems:search': () => [
        {
          id: '12',
          type: 'Issue',
          title: 'Save delivery address',
          state: 'To Do',
          areaPath: 'Shellie',
          iterationPath: 'p',
          assignedTo: null,
          url: 'https://dev.azure.com/o/p/_workitems/edit/12',
          project: null,
          tags: [],
        },
      ],
    });
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [conn, { ...conn, id: 'c2', name: 'other' }],
    });
    render(<NewTaskScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Save delivery address/ }),
    );
    const create = screen.getByRole('button', { name: 'Create task' });
    await waitFor(() => expect(create).toBeEnabled());
    act(() =>
      useStore.setState({ repos: [{ ...webshop, connectionId: 'c2' }] }),
    );
    await waitFor(() => expect(create).toBeDisabled());
    await userEvent.click(
      await screen.findByRole('button', { name: /Save delivery address/ }),
    );
    await waitFor(() => expect(create).toBeEnabled());
  });

  it('keeps the picked work item on No repository yet and makes the task with it and no repository', async () => {
    const { calls } = installFakeApi({
      ...pickerApi,
      'workItems:search': () => [
        {
          id: '12',
          type: 'Issue',
          title: 'Save delivery address',
          state: 'To Do',
          areaPath: 'Shellie',
          iterationPath: 'p',
          assignedTo: null,
          url: 'https://dev.azure.com/o/p/_workitems/edit/12',
          project: 'Shellie',
          tags: [],
        },
      ],
      'tasks:create': () => ({ id: 't8' }) as never,
    });
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [conn],
      connectionId: 'c1',
    });
    render(<NewTaskScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Save delivery address/ }),
    );
    await userEvent.selectOptions(screen.getByLabelText('Repo'), '');
    expect(screen.getByRole('tab', { name: 'Work item' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByLabelText('Task name')).not.toBeInTheDocument();
    const create = screen.getByRole('button', { name: 'Create task' });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({
        repoId: null,
        connectionId: 'c1',
        name: '',
        workItem: { id: '12', title: 'Save delivery address' },
      }),
    );
  });

  it("starts on the project's last used repository, and keeps it when a picked item proposes none", async () => {
    installFakeApi({
      ...pickerApi,
      'workItems:search': () => [
        {
          id: '12',
          type: 'Issue',
          title: 'Save delivery address',
          state: 'To Do',
          areaPath: 'Shellie',
          iterationPath: 'p',
          assignedTo: null,
          url: 'https://dev.azure.com/o/p/_workitems/edit/12',
          project: 'Shellie',
          tags: [],
        },
      ],
    });
    useStore.setState({
      repos: [
        { ...webshop, id: 'rT', name: 'toolbox', connectionId: 'c1' },
        { ...webshop, id: 'rS', name: 'shellie', connectionId: 'c1' },
      ],
      tasks: [
        { id: 't1', repoId: 'rS', createdAt: '2026-12-21T09:00:00.000Z' },
      ] as never,
      connections: [conn],
      connectionId: 'c1',
    });
    render(<NewTaskScreen />);
    expect(screen.getByLabelText('Repo')).toHaveValue('rS');
    await userEvent.click(
      await screen.findByRole('button', { name: /Save delivery address/ }),
    );
    expect(screen.getByLabelText('Repo')).toHaveValue('rS');
  });

  describe('proposes the repository a picked item belongs to', () => {
    const item = (id: string, title: string) => ({
      id,
      type: 'Issue',
      title,
      state: 'To Do',
      areaPath: 'Shellie',
      iterationPath: 'p',
      assignedTo: null,
      url: `https://dev.azure.com/o/p/_workitems/edit/${id}`,
      project: 'Shellie',
      tags: [],
    });
    const three = () =>
      useStore.setState({
        repos: [
          { ...webshop, connectionId: 'c1' },
          { ...webshop, id: 'r2', name: 'api', connectionId: 'c1' },
          { ...webshop, id: 'r3', name: 'docs', connectionId: 'c1' },
        ],
        connections: [conn],
      });
    const roles = (r1: string | null, r2: string | null) => () => [
      { repoId: 'r1', name: 'webshop', role: r1, here: true },
      { repoId: 'r2', name: 'api', role: r2, here: true },
      { repoId: 'r3', name: 'docs', role: 'reference', here: true },
    ];

    it("moves to the project's single work repository", async () => {
      const { calls } = installFakeApi({
        ...pickerApi,
        'workItems:search': () => [item('12', 'Save address')],
        'project:repositories': roles(null, 'work') as never,
      });
      three();
      render(<NewTaskScreen />);
      expect(screen.getByLabelText('Repo')).toHaveValue('r1');
      await waitFor(() =>
        expect(calls.some((c) => c.channel === 'project:repositories')).toBe(
          true,
        ),
      );
      await userEvent.click(
        await screen.findByRole('button', { name: /Save address/ }),
      );
      await waitFor(() =>
        expect(screen.getByLabelText('Repo')).toHaveValue('r2'),
      );
    });

    it('changes nothing with two work repositories', async () => {
      installFakeApi({
        ...pickerApi,
        'workItems:search': () => [item('12', 'Save address')],
        'project:repositories': roles('work', 'work') as never,
      });
      three();
      render(<NewTaskScreen />);
      await userEvent.click(
        await screen.findByRole('button', { name: /Save address/ }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Create task' }),
        ).toBeEnabled(),
      );
      expect(screen.getByLabelText('Repo')).toHaveValue('r1');
    });

    it('keeps a repository the person chose by hand', async () => {
      installFakeApi({
        ...pickerApi,
        'workItems:search': () => [item('12', 'Save address')],
        'project:repositories': roles(null, 'work') as never,
      });
      three();
      render(<NewTaskScreen />);
      await userEvent.selectOptions(screen.getByLabelText('Repo'), 'docs');
      await userEvent.click(
        await screen.findByRole('button', { name: /Save address/ }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Create task' }),
        ).toBeEnabled(),
      );
      expect(screen.getByLabelText('Repo')).toHaveValue('r3');
    });
  });

  it('a GitHub project offers no typed mode, and a picked issue moves to its own repository', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'repos:githubNames': () => [
        { repoId: 'r1', name: 'webshop' },
        { repoId: 'r2', name: 'api' },
      ],
      'workItems:search': () => [
        {
          id: '7',
          type: 'Issue',
          title: 'Faster search',
          state: 'Todo',
          areaPath: '',
          iterationPath: '',
          assignedTo: null,
          url: 'https://github.com/acme/api/issues/7',
          project: 'api',
          tags: [],
        },
      ],
      'tasks:create': () => ({ id: 't9' }) as never,
    });
    useStore.setState({
      repos: [
        { ...webshop, connectionId: 'g1' },
        { ...webshop, id: 'r2', name: 'api-folder', connectionId: 'g1' },
      ],
      connections: [
        {
          ...conn,
          id: 'g1',
          organizationUrl: 'https://github.com/acme',
          project: 'Board',
          provider: 'github' as const,
        },
      ],
    });
    render(<NewTaskScreen />);
    expect(
      screen.queryByRole('tab', { name: 'Enter by hand' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole('button', { name: /Faster search/ }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Repo')).toHaveValue('r2'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({ repoId: 'r2', workItem: { id: '7', project: 'api' } }),
    );
  });

  it('shows what the task will do, live from the form', async () => {
    installFakeApi({
      'repos:config': () => config,
      'repos:copyEntries': () => ({
        entries: [
          { path: '.env', state: 'present', folder: false },
          { path: '.env.local', state: 'missing', folder: false },
        ],
        suggestions: [],
      }),
    });
    render(<NewTaskScreen />);
    await userEvent.type(screen.getByLabelText('Work item id'), '48231');
    await userEvent.type(screen.getByLabelText('Title'), 'Show date');
    const card = await screen.findByRole('region', {
      name: 'This task will…',
    });
    const line = (name: string) =>
      within(card)
        .getByText(name, { selector: '.task-summary-label' })
        .closest('li');
    await waitFor(() =>
      expect(line('Setup')).toHaveTextContent('npm ci, npm run build'),
    );
    expect(line('Branch')).toHaveTextContent(
      'feature/48231-show-date from origin/main',
    );
    expect(line('Work item')).toHaveTextContent(
      'Move to In Progress, assign to me',
    );
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      '.env.local is missing in the main checkout',
    );
    await userEvent.click(screen.getByLabelText('npm run build'));
    expect(line('Setup')).toHaveTextContent(/^Setupnpm ciEdit$/);
    expect(line('Opens')).toHaveTextContent('Claude Code, Shell');
    await userEvent.click(screen.getByLabelText('Open a shell tab'));
    expect(line('Opens')).not.toHaveTextContent('Shell');
  });

  it("names the project's brain on the Blank card (#359)", async () => {
    const { calls } = installFakeApi({
      ...pickerApi,
      'brain:forNewTask': (cid, project) =>
        cid === 'c1' && project === null ? 'IML HUB brain' : null,
    });
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [conn],
    });
    render(<NewTaskScreen />);
    await userEvent.click(screen.getByRole('tab', { name: 'Blank' }));
    await userEvent.type(screen.getByLabelText('Task name'), 'workshop 4');
    const card = await screen.findByRole('region', {
      name: 'This task will…',
    });
    await waitFor(() =>
      expect(
        within(card)
          .getByText('Brain', { selector: '.task-summary-label' })
          .closest('li'),
      ).toHaveTextContent('IML HUB brain'),
    );
    expect(calls.some((c) => c.channel === 'brain:forNewTask')).toBe(true);
  });

  describe('follows the active project (#225)', () => {
    const dxp = { ...webshop, id: 'rA', name: 'dxp-web', connectionId: 'c1' };
    const iml = { ...webshop, id: 'rB', name: 'iml-hub', connectionId: 'c2' };
    const conns = [conn, { ...conn, id: 'c2', name: 'iml', project: 'IML' }];
    const options = () =>
      within(screen.getByLabelText('Repo'))
        .getAllByRole('option')
        .map((o) => o.textContent);

    it("lists only the active project's repos and loads its work items", async () => {
      const { calls } = installFakeApi(pickerApi);
      useStore.setState({
        repos: [dxp, iml],
        connections: conns,
        connectionId: 'c2',
      });
      render(<NewTaskScreen />);
      expect(
        await screen.findByLabelText('Search work items'),
      ).toBeInTheDocument();
      expect(options()).toEqual(['iml-hub', 'No repository yet']);
      expect(screen.getByLabelText('Repo')).toHaveValue('rB');
      await waitFor(() =>
        expect(
          calls.filter((c) => c.channel === 'workItems:search').length,
        ).toBeGreaterThan(0),
      );
      for (const c of calls.filter(
        (x) =>
          x.channel === 'workItems:search' ||
          x.channel === 'workItems:currentIteration',
      ))
        expect(c.args[0]).toBe('c2');
    });

    it('keeps the repo a sprint row opened it with', async () => {
      installFakeApi(pickerApi);
      useStore.setState({
        repos: [dxp, iml],
        connections: conns,
        connectionId: 'c2',
      });
      render(<NewTaskScreen initial={{ repoId: 'rA' }} />);
      expect(screen.getByLabelText('Repo')).toHaveValue('rA');
      expect(options()).toEqual(['dxp-web', 'iml-hub', 'No repository yet']);
    });

    it("keeps a dream's repo of another project, locked on it", async () => {
      installFakeApi({ ...pickerApi, 'repos:config': () => config });
      useStore.setState({
        repos: [dxp, iml],
        connections: conns,
        connectionId: 'c2',
      });
      render(
        <NewTaskScreen
          initial={{
            repoId: 'rA',
            dream: { id: 'd1', branch: 'dream/d1', name: 'Dream 20 Nov' },
          }}
        />,
      );
      expect(screen.getByLabelText('Repo')).toHaveValue('rA');
      expect(screen.getByLabelText('Repo')).toBeDisabled();
      expect(options()).toEqual(['dxp-web', 'iml-hub']);
      expect(screen.getByLabelText('Branch')).toHaveValue('dream/d1');
    });

    it('makes a task without a repo when the project has none', async () => {
      const { calls } = installFakeApi({
        ...pickerApi,
        'tasks:create': () => ({ id: 't7' }) as never,
      });
      useStore.setState({
        repos: [dxp],
        connections: conns,
        connectionId: 'c2',
      });
      render(<NewTaskScreen />);
      expect(options()).toEqual(['No repository yet']);
      expect(screen.getByLabelText('Repo')).toHaveValue('');
      expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('tab', { name: 'Enter by hand' }),
      ).not.toBeInTheDocument();
      const create = screen.getByRole('button', { name: 'Create task' });
      expect(create).toBeDisabled();
      await userEvent.type(screen.getByLabelText('Task name'), 'Ask the brain');
      expect(create).toBeEnabled();
      await userEvent.click(create);
      await waitFor(() =>
        expect(useStore.getState().screen).toEqual({
          kind: 'setup',
          taskId: 't7',
        }),
      );
      expect(
        calls.find((c) => c.channel === 'tasks:create')?.args[0],
      ).toMatchObject({
        repoId: null,
        connectionId: 'c2',
        name: 'Ask the brain',
        workItem: null,
      });
      expect(calls.some((c) => c.channel === 'repos:config')).toBe(false);
    });
  });
});

describe('NewTaskScreen: from a dream', () => {
  const dream = {
    id: '2026-11-20-1',
    branch: 'dream/2026-11-20-1',
    name: 'Dream 20 Nov',
  };

  it('fills and locks the dream branch, names the task, needs no work item and sends fromDream', async () => {
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen initial={{ repoId: 'r1', dream }} />);
    const branch = screen.getByLabelText('Branch');
    expect(branch).toHaveValue('dream/2026-11-20-1');
    expect(branch).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Repo')).toBeDisabled();
    expect(screen.getByLabelText('Task name')).toHaveValue('Dream 20 Nov');
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === 'P' &&
          el.textContent ===
            'This task uses the branch dream/2026-11-20-1 that the dream left. If you leave now, Dreams keeps offering to make the task.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Create task' })).toBeEnabled(),
    );
    // A change to the name never changes the branch.
    await userEvent.type(screen.getByLabelText('Task name'), ' rules');
    expect(branch).toHaveValue('dream/2026-11-20-1');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'setup',
        taskId: 't1',
      }),
    );
    expect(calls.find((c) => c.channel === 'tasks:create')?.args[0]).toEqual(
      expect.objectContaining({
        repoId: 'r1',
        name: 'Dream 20 Nov rules',
        workItem: null,
        branch: 'dream/2026-11-20-1',
        fromDream: '2026-11-20-1',
      }),
    );
  });

  describe('the computer line', () => {
    const api: Repo = { ...webshop, connectionId: 'c1' };
    // The report names the brain it was built from (main's rule picks it): See what is missing opens that one.
    const lacking = {
      connectionId: 'c1',
      brainId: 'b2',
      at: '2026-12-21T10:00:00.000Z',
      summary: { text: '1 thing needs you.', open: true, toLookAt: true },
      lines: [
        {
          id: 'need:x:node',
          about: 'need' as const,
          repository: 'webshop',
          repoIds: ['r0', 'r1'],
          state: 'missing' as const,
          text: 'webshop needs Node 20 or newer. Node is not on this computer.',
          fix: null,
        },
      ],
    };
    const conn = {
      id: 'c1',
      provider: 'ado' as const,
      name: 'acme',
    };
    const brain = brainView({ id: 'b1', connectionId: 'c1' });
    const open = () => {
      useStore.setState({
        repos: [api],
        connections: [conn as never],
        connectionId: 'c1',
      });
    };

    it('shows one quiet line from the kept report, reads it without building, and opens the Project view', async () => {
      open();
      const fake = installFakeApi({
        'repos:config': () => config,
        'brain:list': () => [brain],
        'project:report': () => lacking,
      });
      render(<NewTaskScreen />);
      expect(
        await screen.findByText(/webshop needs Node 20/),
      ).toBeInTheDocument();
      expect(
        fake.calls
          .filter((c) => c.channel === 'project:report')
          .map((c) => c.args),
      ).toEqual([['c1', { kept: true }]]);
      const go = vi.fn();
      useStore.setState({ go });
      await userEvent.click(
        screen.getByRole('button', { name: 'See what is missing' }),
      );
      expect(go).toHaveBeenCalledWith({
        kind: 'brain',
        brainId: 'b2',
        focus: 'project',
      });
    });

    it('shows no line when main has kept no report yet', async () => {
      open();
      installFakeApi({
        'repos:config': () => config,
        'brain:list': () => [brain],
        'project:report': () => null,
      });
      render(<NewTaskScreen />);
      await screen.findByLabelText('Branch');
      expect(screen.queryByTestId('nt-computer-line')).toBeNull();
    });

    it('follows the connection’s report changes only', async () => {
      open();
      let current: typeof lacking | null = null;
      const fake = installFakeApi({
        'repos:config': () => config,
        'brain:list': () => [brain],
        'project:report': () => current,
      });
      render(<NewTaskScreen />);
      await screen.findByLabelText('Branch');
      current = lacking;
      await act(async () => {
        fake.emit('project:reportChanged', {
          connectionId: 'other',
          brainId: 'bx',
        });
        await Promise.resolve();
      });
      expect(screen.queryByTestId('nt-computer-line')).toBeNull();
      await act(async () => {
        fake.emit('project:reportChanged', {
          connectionId: 'c1',
          brainId: 'b2',
        });
        await Promise.resolve();
      });
      expect(await screen.findByTestId('nt-computer-line')).toBeInTheDocument();
    });
  });

  it('says when the repository’s commands wait, with the Review in place, and follows the accept', async () => {
    let accepted = false;
    const { calls, emit } = installFakeApi({
      'repos:config': () =>
        accepted
          ? {
              ...config,
              config: { ...config.config, setup: ['npm ci', 'new'] },
            }
          : config,
      'project:commands': () =>
        accepted
          ? null
          : {
              name: 'webshop',
              state: 'waiting',
              old: { setup: ['npm ci', 'npm run build'], run: {}, apm: null },
              next: { setup: ['npm ci', 'new'], run: {}, apm: null },
            },
      'project:acceptCommands': () => {
        accepted = true;
        return { ok: true };
      },
    });
    render(<NewTaskScreen />);
    expect(
      await screen.findByText("webshop's commands changed."),
    ).toBeInTheDocument();
    await userEvent.click(await screen.findByLabelText('npm ci'));
    await userEvent.type(screen.getByLabelText('Title'), 'Kept');
    await userEvent.click(
      screen.getByRole('button', { name: "Review webshop's commands" }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' }),
    );
    expect(
      calls.find((c) => c.channel === 'project:acceptCommands')?.args,
    ).toEqual([
      'r1',
      { setup: ['npm ci', 'new'], run: {}, apm: null },
      undefined,
    ]);
    act(() => emit('repos:changed', useStore.getState().repos));
    // The new list, with what the person had typed and unticked.
    expect(await screen.findByLabelText('new')).toBeChecked();
    expect(screen.getByLabelText('npm ci')).not.toBeChecked();
    expect(screen.queryByLabelText('npm run build')).toBeNull();
    expect(screen.getByLabelText('Title')).toHaveValue('Kept');
    await waitFor(() =>
      expect(screen.queryByTestId('commands-wait')).toBeNull(),
    );
  });
});

describe('NewTaskScreen: where the setup comes from', () => {
  const pageCommands = {
    setup: ['npm ci'],
    run: null,
    apm: null,
  };

  it.each([
    [
      'the project',
      {
        page: {
          settings: {},
          commands: pageCommands,
          defaults: pageCommands,
          waits: [],
        },
      },
    ],
    ['.shellie.yml', {}],
    ["Shellie's defaults", { config: { ...config.config, found: false } }],
    // The page's setup waits for a yes here: what is listed is Shellie's own default, not the project's.
    [
      "Shellie's defaults",
      {
        config: { ...config.config, setup: ['npm ci'] },
        page: {
          settings: { setupCommands: ['make bootstrap'] },
          commands: { ...pageCommands, setup: ['make bootstrap'] },
          defaults: pageCommands,
          waits: ['setup' as const],
        },
      },
    ],
    // A setup set in Settings on this computer.
    [
      'this computer',
      {
        config: { ...config.config, found: false, setup: ['make mine'] },
        sources: { ...noOverrides.sources, setup: 'override' as const },
      },
    ],
    [
      'this computer',
      {
        config: { ...config.config, setup: ['make mine'] },
        sources: { ...noOverrides.sources, setup: 'override' as const },
        page: {
          settings: { setupCommands: ['make bootstrap'] },
          commands: { ...pageCommands, setup: ['make bootstrap'] },
          defaults: pageCommands,
          waits: [],
        },
      },
    ],
    // An older accepted setup is the project's.
    [
      'the project',
      {
        config: { ...config.config, setup: ['make old'] },
        page: {
          settings: { setupCommands: ['make bootstrap'] },
          commands: { ...pageCommands, setup: ['make bootstrap'] },
          defaults: pageCommands,
          waits: ['setup' as const],
        },
      },
    ],
  ])('the legend names %s', async (source, over) => {
    installFakeApi({ 'repos:config': () => ({ ...config, ...over }) });
    render(<NewTaskScreen />);
    expect(await screen.findByText(`Setup from ${source}`)).toBeInTheDocument();
  });

  it('reads the setup again when the brain changed, so a page broken or repaired in a sync shows', async () => {
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [
        { id: 'c1', provider: 'ado', name: 'acme', project: 'Shellie' },
      ] as never,
    });
    let unread = true;
    const { emit } = installFakeApi({
      'brain:list': () => [brainView({ id: 'b1', connectionId: 'c1' })],
      'repos:config': () =>
        unread
          ? {
              ...config,
              fileError:
                "Shellie could not read webshop's settings in the project. Setup commands must be a list.",
              pageUnread: true as const,
            }
          : config,
    });
    render(<NewTaskScreen />);
    expect(
      await screen.findByText(/Setup commands must be a list/),
    ).toBeInTheDocument();
    unread = false;
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(screen.queryByText(/Setup commands must be a list/)).toBeNull(),
    );
  });

  it('reads the setup again only for its own brain, once for a burst, keeping the ticks and the branch', async () => {
    useStore.setState({
      repos: [{ ...webshop, connectionId: 'c1' }],
      connections: [
        { id: 'c1', provider: 'ado', name: 'acme', project: 'Shellie' },
      ] as never,
    });
    const { calls, emit } = installFakeApi({
      'repos:config': () => config,
      'brain:list': () => [brainView({ id: 'b1', connectionId: 'c1' })],
    });
    const reads = () =>
      calls.filter((c) => c.channel === 'repos:config').length;
    const settle = () =>
      act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    render(<NewTaskScreen />);
    await waitFor(() =>
      expect(screen.getByLabelText('npm run build')).toBeChecked(),
    );
    await settle();
    const before = reads();
    await userEvent.click(screen.getByLabelText('npm run build'));
    await userEvent.selectOptions(screen.getByLabelText('From'), 'main');

    act(() => emit('brain:changed', { brainId: 'other' }));
    await settle();
    expect(reads()).toBe(before);

    act(() => {
      emit('brain:changed', { brainId: 'b1' });
      emit('repos:changed', useStore.getState().repos);
      emit('brain:changed', { brainId: 'b1' });
    });
    await waitFor(() => expect(reads()).toBe(before + 1));
    await settle();
    expect(reads()).toBe(before + 1);
    expect(screen.getByLabelText('npm run build')).not.toBeChecked();
    expect(screen.getByLabelText('npm ci')).toBeChecked();
    expect(screen.getByLabelText('From')).toHaveValue('main');
  });
});

describe('NewTaskScreen: long setup commands', () => {
  it('wrap inside the setup list instead of scrolling the pane sideways', async () => {
    const long = `/${'very-long-folder-name'.repeat(12)}/bootstrap.sh`;
    installFakeApi({
      'repos:config': () => ({
        ...config,
        config: { ...config.config, setup: [long] },
      }),
    });
    render(<NewTaskScreen />);
    const box = await screen.findByLabelText(long);
    expect(box.closest('fieldset')).toHaveClass('newtask-setup');
    // jsdom lays nothing out: the rule that makes it wrap is read from the style sheet.
    const css = readFileSync(
      path.join(__dirname, '..', 'styles', 'screens.css'),
      'utf8',
    );
    const rule = /\.newtask-setup \.checkbox > span\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule?.[1]).toMatch(/min-width:\s*0/);
  });
});

describe('the agent New task ticks', () => {
  const open = (room = claudeUsed) => {
    const fake = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => defaultSettings(),
      'agents:room': () => room,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    return fake;
  };
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });
  const create = async (calls: { channel: string; args: unknown[] }[]) => {
    await userEvent.type(screen.getByLabelText('Work item id'), '5');
    await userEvent.type(screen.getByLabelText('Title'), 'Address');
    const button = screen.getByRole('button', { name: /^(Create|Start)/ });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'tasks:create')).toBe(true),
    );
    return calls.find((c) => c.channel === 'tasks:create')!.args[0];
  };

  it('is the one with room, with the reason, and the task keeps it', async () => {
    const { calls } = open();
    expect(
      await screen.findByText(
        'New tasks start on Codex: Claude has used today’s share.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(box(/Codex/)).toBeChecked());
    expect(box(/Claude/)).not.toBeChecked();
    expect(await create(calls)).toMatchObject({
      startClaude: false,
      openCodex: true,
      agentMoved: { to: 'codex' },
    });
  });
  it('stays as the person ticked it, whatever the budgets do', async () => {
    let room = claudeUsed;
    const { calls, emit } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => defaultSettings(),
      'agents:room': () => room,
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await screen.findByText(/New tasks start on Codex/);
    await waitFor(() => expect(box(/Codex/)).toBeChecked());
    await userEvent.click(box(/Claude/));
    await userEvent.click(box(/Codex/));
    room = { ...claudeUsed, share: true };
    act(() => emit('budget:changed', {}));
    await act(async () => undefined);
    expect(screen.queryByText(/New tasks start on/)).toBeNull();
    expect(box(/Claude/)).toBeChecked();
    const input = await create(calls);
    expect(input).toMatchObject({ startClaude: true, openCodex: false });
    expect(input).not.toHaveProperty('agentMoved');
  });
  it('keeps the reason when only another tab is ticked beside it', async () => {
    const { calls } = open();
    await screen.findByText(/New tasks start on Codex/);
    await waitFor(() => expect(box(/Codex/)).toBeChecked());
    await userEvent.click(box(/Copilot/));
    expect(screen.getByText(/New tasks start on Codex/)).toBeInTheDocument();
    expect(await create(calls)).toMatchObject({
      openCopilot: true,
      agentMoved: { to: 'codex' },
    });
  });
  it('asks again at Create when the budgets were not read yet, and tells it', async () => {
    let ready = false;
    const { calls } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => defaultSettings(),
      'agents:room': () => {
        if (!ready) throw new Error('Still reading');
        return claudeUsed;
      },
      'tasks:create': () => ({ id: 't1' }) as never,
    });
    render(<NewTaskScreen />);
    await waitFor(() => expect(box(/Claude/)).toBeChecked());
    ready = true;
    expect(await create(calls)).toMatchObject({
      startClaude: false,
      openCodex: true,
      agentMoved: { to: 'codex' },
    });
    await waitFor(() =>
      expect(useStore.getState().notices.map((n) => n.message)).toContain(
        'Started on Codex: Claude has used today’s share.',
      ),
    );
  });
  it('keeps the shell as it was ticked when the agent moves', async () => {
    let room = bothHaveRoom;
    const { emit } = installFakeApi({
      'repos:config': () => config,
      'settings:get': () => defaultSettings(),
      'agents:room': () => room,
    });
    render(<NewTaskScreen />);
    await waitFor(() => expect(box(/Claude/)).toBeChecked());
    await userEvent.click(box(/shell/i));
    room = claudeUsed;
    act(() => emit('budget:changed', {}));
    await waitFor(() => expect(box(/Codex/)).toBeChecked());
    expect(box(/shell/i)).not.toBeChecked();
  });
});
