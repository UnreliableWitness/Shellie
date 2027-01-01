import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection, Repo } from '../../shared/types';
import type { AppSettings } from '../../shared/usage';
import { defaultSettings } from '../../shared/usage';
import { Shell } from '../App';
import '../test-helpers/pagesFirst';
import { useStore } from '../store';
import { listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';

vi.mock('../components/TerminalView', () => ({ TerminalView: () => null }));

const settings = (
  onboarding: Partial<AppSettings['onboarding']> = {},
): AppSettings => ({
  ...defaultSettings(),
  defaultTerminals: {
    claude: false,
    copilot: false,
    opencode: true,
    codex: false,
    shell: true,
  },
  onboarding: {
    dismissedAt: null,
    agentsCheckedAt: '2026-10-22T09:00:00.000Z',
    tracker: null,
    brain: null,
    migrated: false,
    setupDismissed: [],
    ...onboarding,
  },
});

const detected = {
  checkedAt: '2026-10-22T10:00:00.000Z',
  agents: {
    claude: { found: true, version: '2.1.307', path: '/bin/claude' },
    copilot: { found: false, version: null, path: null },
    opencode: { found: true, version: '1.19.3', path: '/bin/opencode' },
    codex: { found: false, version: null, path: null },
  },
  shell: { label: 'zsh' },
};

const conn: Connection = {
  id: 'c1',
  name: 'unreliablewitness/Shellie',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project: 'Shellie',
  user: 'Dries Hoebeke',
  status: 'ok',
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops',
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};

const found = (
  claude: boolean,
  opencode: boolean,
  codex: string | null = null,
) => ({
  ...detected,
  agents: {
    ...detected.agents,
    claude: claude ? detected.agents.claude : detected.agents.copilot,
    opencode: opencode ? detected.agents.opencode : detected.agents.copilot,
    codex: codex
      ? { found: true, version: codex, path: '/bin/codex' }
      : detected.agents.copilot,
  },
});

function open(s: AppSettings = settings(), connections: Connection[] = []) {
  useStore.setState({
    screen: { kind: 'get-started' },
    previous: null,
    notices: [],
    repos: [],
    tasks: [],
    connections,
    settings: s,
  });
}

const NEEDS = 'Needs Claude Code, OpenCode, or Codex 0.180.0 or later.';
const card = (name: string) => screen.getByRole('region', { name });

/** Half way: a repository was added, with no project connected. */
const repoOnly = (s = settings()) => {
  open(s);
  useStore.setState({ repos: [{ id: 'r1', name: 'webshop' } as Repo] });
};

beforeEach(() => open());

describe('Get started page', () => {
  it('says everything needed is here and the tabs new tasks open', async () => {
    open(settings(), [conn]);
    const { tracked } = installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(
      await within(card('This computer')).findByText(
        'Everything Shellie needs is here. New tasks open OpenCode and a shell.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Welcome to Shellie' }),
    ).toBeTruthy();
    expect(tracked).toContainEqual({ type: 'event', name: 'onboarding.shown' });
  });

  it('with Agents done, Connect is the primary button and Agents is ticked', async () => {
    repoOnly();
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(
      within(card('Connect your project')).getByRole('button', {
        name: 'Connect',
      }),
    ).toHaveClass('btn-primary');
    expect(
      within(card('This computer')).getByRole('button', { name: 'Change' }),
    ).not.toHaveClass('btn-primary');
    expect(within(card('This computer')).getByLabelText('Done')).toBeTruthy();
    expect(
      within(card('Add a repository')).getByRole('button', {
        name: 'Add folder…',
      }),
    ).not.toHaveClass('btn-primary');
  });

  it('who did not look at the computer yet has Agents current with an Open button, saying the tabs it will tick', async () => {
    open(settings({ agentsCheckedAt: null }), [conn]);
    const { calls } = installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(
      within(card('This computer')).getByRole('button', { name: 'Open' }),
    ).toHaveClass('btn-primary');
    expect(
      await within(card('This computer')).findByText(
        'Everything Shellie needs is here. New tasks open Claude Code and a shell.',
      ),
    ).toBeTruthy();
    // The cached detection: the page never forces a fresh probe.
    expect(
      calls.filter((c) => c.channel === 'agents:detect').map((c) => c.args),
    ).toEqual([[false]]);
  });

  it('Skip for now saves dismissedAt and goes Home', async () => {
    open(settings(), [conn]);
    const saved: AppSettings[] = [];
    const { tracked } = installFakeApi({
      'settings:get': () => settings(),
      'settings:save': (s) => {
        saved.push(s);
        return s;
      },
    });
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'home' }),
    );
    expect(saved[0].onboarding.dismissedAt).toEqual(expect.any(String));
    expect(useStore.getState().settings?.onboarding.dismissedAt).toEqual(
      expect.any(String),
    );
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.dismissed',
      props: { repos: 0, connections: 1 },
    });
  });

  it('Connect opens the Connect step, Change the This computer step', async () => {
    repoOnly();
    installFakeApi();
    render(<Shell />);
    await userEvent.click(
      within(card('Connect your project')).getByRole('button', {
        name: 'Connect',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
    act(() => repoOnly());
    await userEvent.click(
      await screen.findByRole('button', { name: 'Change' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'computer',
      from: 'get-started',
    });
  });
});

describe('Get started texts', () => {
  const BRAIN = 'A brain for your project';
  const BRAIN_TODO =
    'What your team knows about the project. Every task reads it, and every finished task adds to it.';

  it('shows the five cards with their texts and What you get', async () => {
    repoOnly(settings({ agentsCheckedAt: null }));
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(
      screen.getByText(
        'Shellie runs your project. Its brain keeps what your team knows, each piece of work is a task, and every task teaches the brain.',
      ),
    ).toBeTruthy();
    for (const title of [
      'This computer',
      'Connect your project',
      BRAIN,
      'Add a repository',
      'Your first task',
    ])
      expect(card(title)).toBeTruthy();
    expect(document.body.textContent).not.toContain('worktree');
    expect(document.body.textContent).not.toContain('Optional');
    expect(
      within(card('Connect your project')).getByText(
        'Shellie reads your sprint or board, moves the work item when a task starts and opens draft pull requests, on Azure DevOps or GitHub.',
      ),
    ).toBeTruthy();
    // No connection yet: the brain has no project to build on, so its button connects one.
    expect(
      within(card('A brain for your project')).getByText(
        `${BRAIN_TODO} Connect a project first.`,
      ),
    ).toBeTruthy();
    expect(
      within(card('A brain for your project')).queryByLabelText('Done'),
    ).toBeNull();
    const gets = screen.getByRole('heading', {
      name: 'What you get',
    }).parentElement!;
    expect(
      within(gets)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'A brain for your project, which every agent reads',
      'Tasks from your sprint or board, with the coding agents you already have',
      'What each task took: your hours, the agents’ hours and the AI cost',
      'One list of what waits for you',
    ]);
    expect(document.body.textContent).not.toContain('writes cost');
    await userEvent.click(
      within(card('A brain for your project')).getByRole('button', {
        name: 'Connect a project',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
  });

  it.each([
    [true, true, '0.180.0', 'Runs on Claude Code.'],
    [true, false, null, 'Runs on Claude Code.'],
    [false, true, '0.180.0', 'Runs on OpenCode.'],
    [false, false, '0.180.0', 'Runs on Codex.'],
    [false, false, '0.179.0', NEEDS],
    [false, false, null, NEEDS],
  ])(
    'with a project, Claude %s, OpenCode %s and Codex %s, the brain card says %s',
    async (claude, opencode, codex, runs) => {
      open(settings(), [conn]);
      installFakeApi({ 'agents:detect': () => found(claude, opencode, codex) });
      render(<Shell />);
      expect(
        await within(card('A brain for your project')).findByText(
          `${BRAIN_TODO} ${runs}`,
        ),
      ).toBeTruthy();
    },
  );

  it('with no tracker the brain card is done, needs a connected project and offers Connect a project', async () => {
    open(settings({ tracker: 'none' }));
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(
      within(card('A brain for your project')).getByText(
        'Needs a connected project.',
      ),
    ).toBeTruthy();
    expect(
      within(card('A brain for your project')).getByLabelText('Done'),
    ).toBeTruthy();
    expect(
      within(card('A brain for your project')).queryByRole('button', {
        name: 'Open',
      }),
    ).toBeNull();
    await userEvent.click(
      within(card('A brain for your project')).getByRole('button', {
        name: 'Connect a project',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
  });

  it('a brain skipped in an earlier version is asked for again', async () => {
    open(settings({ brain: 'none' }), [conn]);
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    expect(c.getByRole('button', { name: 'Create brain…' })).toHaveClass(
      'btn-primary',
    );
    expect(c.queryByLabelText('Done')).toBeNull();
  });

  it('the first task card opens its page, and is done with any task', async () => {
    open(settings(), [conn]);
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    const c = within(card('Your first task'));
    expect(
      c.getByText('Pick something small. You see the whole round in it.'),
    ).toBeTruthy();
    await userEvent.click(c.getByRole('button', { name: 'Choose…' }));
    expect(useStore.getState().screen).toEqual({ kind: 'first-task' });
  });

  it('Add folder… passes the project on when there is one', async () => {
    open(settings(), [conn]);
    installFakeApi({ 'repos:pickFolder': () => '/src/webshop' });
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'Add folder…' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'add-repo',
        from: 'get-started',
        folder: '/src/webshop',
        connectionId: 'c1',
      }),
    );
  });

  it('made brains are named with their agent and Open goes to Settings › Project › Brains', async () => {
    open(settings(), [conn]);
    installFakeApi({
      'agents:detect': () => detected,
      'brain:list': () => [
        listedBrain({ name: 'Acme' }),
        listedBrain({
          id: 'b2',
          name: 'Infra',
          options: { ...listedBrain().options, agent: 'opencode' },
        }),
        listedBrain({ id: 'b3', name: 'Old', archived: true }),
      ],
    });
    render(<Shell />);
    expect(
      await within(card('A brain for your project')).findByText(
        'Acme on Claude Code and Infra on OpenCode.',
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(card('A brain for your project')).getByRole('button', {
        name: 'Open',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });

  it('Create brain… opens the brain step', async () => {
    open(settings(), [conn]);
    installFakeApi();
    render(<Shell />);
    await userEvent.click(
      within(card('A brain for your project')).getByRole('button', {
        name: 'Create brain…',
      }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-new',
      from: 'get-started',
    });
  });

  const conn2: Connection = { ...conn, id: 'c2', project: 'Infra' };
  const team = {
    repositoryId: 'r1',
    name: 'Brain',
    joinLink: 'https://example.test/join/1',
  };

  it('offers Create brain… and Join an existing brain…', async () => {
    open(settings(), [conn]);
    installFakeApi({ 'brain:discover': () => [] });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    expect(c.getByRole('button', { name: 'Create brain…' })).toBeTruthy();
    await userEvent.click(
      c.getByRole('button', { name: 'Join an existing brain…' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-new',
      from: 'get-started',
      way: 'join',
    });
  });

  it('a team brain makes Join the main button', async () => {
    open(settings(), [conn]);
    installFakeApi({ 'brain:discover': () => [team] });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    expect(
      await c.findByText(/^Your team has a brain for Shellie\./),
    ).toBeTruthy();
    expect(
      c.getByRole('button', { name: 'Create a new one instead' }),
    ).toBeTruthy();
    expect(c.queryByRole('button', { name: 'Create brain…' })).toBeNull();
    await userEvent.click(c.getByRole('button', { name: 'Join' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: team.joinLink,
      via: 'card',
      from: 'get-started',
    });
  });

  it('a team brain in a Teams folder opens its guide', async () => {
    open({ ...settings(), teamsSharing: true }, [conn]);
    installFakeApi({
      'brain:teams:look': () => ({
        oneDrive: 'ok',
        git: 'ok',
        gitVersion: null,
        folders: [],
        brains: [
          {
            path: '/od/General/Shellie brain - x',
            name: 'x',
            project: conn.project,
            connectionId: conn.id,
            alreadyHave: false,
            ready: true,
          },
        ],
      }),
    });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    await userEvent.click(await c.findByRole('button', { name: 'Join' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      folder: '/od/General/Shellie brain - x',
      via: 'card',
      from: 'get-started',
    });
  });

  it('names the second project when its team has the brain', async () => {
    open(settings(), [conn, conn2]);
    installFakeApi({
      'brain:discover': (id: string) => (id === 'c2' ? [team] : []),
    });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    expect(
      await c.findByText(/^Your team has a brain for Infra\./),
    ).toBeTruthy();
    await userEvent.click(
      c.getByRole('button', { name: 'Create a new one instead' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-new',
      from: 'get-started',
      connectionId: 'c2',
    });
  });

  it('a search that fails leaves both plain choices', async () => {
    open(settings(), [conn]);
    installFakeApi({
      'brain:discover': () => Promise.reject(new Error('offline')),
    });
    render(<Shell />);
    const c = within(card('A brain for your project'));
    expect(c.getByRole('button', { name: 'Create brain…' })).toBeTruthy();
    expect(
      c.getByRole('button', { name: 'Join an existing brain…' }),
    ).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(c.getByRole('button', { name: 'Create brain…' })).toBeTruthy();
  });

  it('no project connected: one button', async () => {
    repoOnly();
    installFakeApi({ 'brain:discover': () => [team] });
    render(<Shell />);
    await act(async () => {});
    expect(
      within(card('A brain for your project'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Connect a project']);
  });
});

describe('Home band with a team brain', () => {
  it('says the team has a brain and offers Join and Create a new one instead', async () => {
    open(settings(), [conn]);
    useStore.setState({ screen: { kind: 'home' } });
    installFakeApi({
      'brain:discover': () => [
        { repositoryId: 'r1', name: 'Acme', joinLink: 'shellie://join?a' },
      ],
    });
    render(<Shell />);
    const band = await screen.findByRole('region', { name: 'Get started' });
    const c = within(
      within(band).getByRole('region', { name: 'A brain for your project' }),
    );
    expect(
      await c.findByText('Your team has a brain for Shellie.'),
    ).toBeTruthy();
    expect(c.getByRole('button', { name: 'Join' })).toBeTruthy();
    expect(
      c.getByRole('button', { name: 'Create a new one instead' }),
    ).toBeTruthy();
  });
});

describe('A new install', () => {
  const fresh = () => {
    open(settings({ agentsCheckedAt: null }), []);
    const fake = installFakeApi({
      'agents:detect': () => detected,
      'settings:get': () => settings(),
      'settings:save': (s) => s,
    });
    render(<Shell />);
    return fake;
  };
  it('says what Shellie is and asks the one question, and looks at the computer meanwhile', async () => {
    const { calls } = fresh();
    expect(
      await screen.findByRole('heading', { name: 'Welcome to Shellie' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Your agents write the code. Shellie runs the project, and its brain remembers what your team learns.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', {
        name: 'Is your team already using Shellie?',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'This computer' })).toBeNull();
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'setup:check')).toBe(true),
    );
  });

  it('goes on to choosing repositories', async () => {
    fresh();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Choose repositories' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      from: 'get-started',
      step: 'choose',
    });
  });

  it('shows how a task goes, and comes back to the question', async () => {
    fresh();
    await userEvent.click(
      await screen.findByRole('button', { name: 'see how a task goes' }),
    );
    expect(
      screen.getByRole('heading', { name: 'How a task goes in Shellie' }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add your project' }),
    );
    expect(
      screen.getByRole('heading', { name: 'Welcome to Shellie' }),
    ).toBeTruthy();
  });

  it('can be skipped', async () => {
    const { calls } = fresh();
    await userEvent.click(
      await screen.findByRole('button', { name: 'skip this for now' }),
    );
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'home' }),
    );
    expect(
      calls.filter((c) => c.channel === 'settings:save').at(-1)?.args[0],
    ).toMatchObject({ onboarding: { dismissedAt: expect.any(String) } });
  });
});

describe('Half way in the steps', () => {
  it('someone who already connected sees the steps as before, no join card', async () => {
    open(settings(), [conn]);
    installFakeApi({ 'agents:detect': () => detected });
    render(<Shell />);
    expect(card('Connect your project')).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: "Join your team's project" }),
    ).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'Start a new project' }),
    ).toBeNull();
  });

  it('after a join, a repository being fetched ticks the repository step', async () => {
    open(settings(), [conn]);
    installFakeApi({
      'agents:detect': () => detected,
      'brain:list': () => [listedBrain({ name: 'Acme' })],
      'project:fetchStates': () => ({
        'dev.azure.com/o/p/r': { state: 'waiting' },
      }),
    });
    render(<Shell />);
    await waitFor(() =>
      expect(
        within(card('Add a repository')).getByLabelText('Done'),
      ).toBeTruthy(),
    );
    expect(
      within(card('Connect your project')).getByLabelText('Done'),
    ).toBeTruthy();
    expect(
      within(card('A brain for your project')).getByLabelText('Done'),
    ).toBeTruthy();
    // Shellie fetches it: no .shellie.yml is proposed.
    expect(
      within(card('Add a repository')).getByText(
        'Shellie is fetching your project’s repositories into its own folder.',
      ),
    ).toBeTruthy();
    expect(within(card('Add a repository')).queryByText(/proposes/)).toBeNull();
  });

  it('a repository that is not being fetched leaves the step to do', async () => {
    open(settings(), [conn]);
    installFakeApi({
      'agents:detect': () => detected,
      'brain:list': () => [listedBrain({ name: 'Acme' })],
      'project:fetchStates': () => ({ x: { state: 'cancelled' } }),
    });
    render(<Shell />);
    await within(card('A brain for your project')).findByLabelText('Done');
    expect(
      within(card('Add a repository')).queryByLabelText('Done'),
    ).toBeNull();
  });
});

describe('Agents step state', () => {
  // One state, `settings.onboarding.agentsCheckedAt`: Home's band and the wizard's chips never disagree on it.
  const stripDots = () =>
    within(screen.getByRole('list', { name: 'Setup steps' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent?.[0]);

  it.each([
    [null, true, '1'],
    ['2026-10-22T09:00:00.000Z', false, '✓'],
  ])(
    'checked at %s: the band lists Agents %s and the brain step chip reads %s',
    async (agentsCheckedAt, listed, dot) => {
      open(settings({ agentsCheckedAt }), [conn]);
      useStore.setState({ screen: { kind: 'home' } });
      installFakeApi();
      const home = render(<Shell />);
      const band = await screen.findByRole('region', { name: 'Get started' });
      expect(
        within(band).queryAllByRole('region', { name: 'This computer' }),
      ).toHaveLength(listed ? 1 : 0);
      home.unmount();
      useStore.setState({ screen: { kind: 'brain-new', from: 'get-started' } });
      render(<Shell />);
      await waitFor(() => expect(stripDots()[0]).toBe(dot));
    },
  );
});

describe('Agents step page', () => {
  it('has the step strip and Continue goes to the next unfinished step', async () => {
    useStore.setState({ screen: { kind: 'agents' } });
    const { tracked } = installFakeApi();
    render(<Shell />);
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeTruthy();
    await screen.findByRole('listitem', { name: 'Claude Code' });
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'agents', outcome: 'continued' },
    });
  });

  it('Back returns to Get started', async () => {
    useStore.setState({
      screen: { kind: 'agents' },
      previous: { kind: 'get-started' },
    });
    const { tracked } = installFakeApi();
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'agents', outcome: 'back' },
    });
  });
});
