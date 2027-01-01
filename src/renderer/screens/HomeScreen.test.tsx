import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeSnapshot } from '../../shared/home';
import type { Connection } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { Shell } from '../App';
import '../test-helpers/pagesFirst';
import { useStore } from '../store';
import { listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';

vi.mock('../components/TerminalView', () => ({ TerminalView: () => null }));

export const connection: Connection = {
  id: 'c1',
  name: 'uw',
  organizationUrl: 'https://dev.azure.com/uw',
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
};

export const snapshot = (over: Partial<HomeSnapshot> = {}): HomeSnapshot => ({
  version: 1,
  builtAt: new Date().toISOString(),
  connections: [
    {
      connectionId: 'c1',
      name: 'uw',
      project: 'Shellie',
      provider: 'azure-devops',
      status: 'ok',
      error: null,
      fetchedAt: new Date().toISOString(),
      sprints: [],
      sprintsError: null,
      reviews: [],
      teamReviews: [],
      myPrs: [],
      prsError: null,
    },
  ],
  ...over,
});

beforeEach(() =>
  useStore.setState({
    repos: [],
    tasks: [],
    connections: [connection],
    connectionId: null,
    notices: [],
    selectedTaskId: null,
    previous: null,
    screen: { kind: 'home' },
  }),
);

describe('Home page', () => {
  it('shows the line above My tasks once the first steps are put away', async () => {
    const done = {
      ...defaultSettings(),
      onboarding: {
        ...defaultSettings().onboarding,
        dismissedAt: '2026-12-01T00:00:00Z',
      },
    };
    const line = {
      stages: ['merged' as const],
      items: [
        {
          key: 'a',
          stage: 'merged' as const,
          number: '#1',
          title: 'Work',
          by: null,
          url: null,
          pull: null,
          taskId: null,
          runIds: [],
          at: '2026-12-20T00:00:00Z',
          took: null,
          steps: null,
        },
      ],
      more: [],
      problem: null,
      readAt: '2026-12-29T00:00:00Z',
    };
    useStore.setState({ settings: done });
    let built: (s: HomeSnapshot) => void = () => undefined;
    const { calls } = installFakeApi({
      // What was kept from last time is rebuilt first: the row asks after that.
      'home:get': () => snapshot({ builtAt: '2026-01-01T00:00:00Z' }),
      'home:refresh': () => new Promise<HomeSnapshot>((r) => (built = r)),
      'settings:get': () => done,
      'line:get': () => line,
    });
    const { unmount } = render(<Shell />);
    await screen.findByRole('region', { name: 'My tasks' });
    await act(async () => {});
    expect(calls.some((c) => c.channel === 'home:refresh')).toBe(true);
    expect(calls.some((c) => c.channel === 'line:get')).toBe(false);
    await act(async () => built(snapshot()));
    const row = await screen.findByRole('button', { name: '1 merged' });
    expect(
      row.compareDocumentPosition(
        screen.getByRole('region', { name: 'My tasks' }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    unmount();
    // While there are first steps left, those come first.
    calls.length = 0;
    useStore.setState({ settings: defaultSettings() });
    render(<Shell />);
    await screen.findByRole('region', { name: 'My tasks' });
    await act(async () => {});
    expect(calls.some((c) => c.channel === 'line:get')).toBe(false);
  });

  it('shows the cached snapshot without waiting for a rebuild', async () => {
    const { calls } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    expect(
      await screen.findByRole('heading', { name: 'My work' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'uw: Shellie, connected' }),
    ).toBeTruthy();
    // Fresh snapshot: no rebuild on open.
    expect(calls.some((c) => c.channel === 'home:refresh')).toBe(false);
  });

  it('rebuilds a snapshot older than a minute, and with none', async () => {
    const old = snapshot({
      builtAt: new Date(Date.now() - 120_000).toISOString(),
    });
    const { calls } = installFakeApi({ 'home:get': () => old });
    render(<Shell />);
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'home:refresh')).toBe(true),
    );
  });

  it('with nothing read and the rebuild failing: says so once, in place, with Try again', async () => {
    const { calls } = installFakeApi({
      'home:get': () => null,
      'home:refresh': () =>
        Promise.reject(new Error('ENOTFOUND dev.azure.com')),
    });
    render(<Shell />);
    const prs = await screen.findByRole('region', { name: 'My pull requests' });
    expect(
      await within(prs).findByText('Your pull requests could not be read.'),
    ).toBeInTheDocument();
    expect(useStore.getState().notices).toEqual([]);
    await userEvent.click(
      within(prs).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'home:refresh').length).toBe(2),
    );
    expect(useStore.getState().notices).toEqual([]);
  });

  it('a later snapshot clears the failed line', async () => {
    const { emit } = installFakeApi({
      'home:get': () =>
        snapshot({ builtAt: new Date(Date.now() - 120_000).toISOString() }),
      'home:refresh': () => Promise.reject(new Error('x')),
    });
    render(<Shell />);
    expect(
      await screen.findByText(/^Showing My work as of/),
    ).toBeInTheDocument();
    act(() => emit('home:updated', snapshot()));
    await waitFor(() =>
      expect(screen.queryByText(/^Showing My work as of/)).toBeNull(),
    );
  });

  it('a failed rebuild keeps what Home showed, and says from when', async () => {
    installFakeApi({
      'home:get': () =>
        snapshot({ builtAt: new Date(Date.now() - 120_000).toISOString() }),
      'home:refresh': () => Promise.reject(new Error('ENOTFOUND')),
    });
    render(<Shell />);
    expect(
      await screen.findByText(
        /^Showing My work as of \d\d:\d\d\. It could not be read again\.$/,
      ),
    ).toBeInTheDocument();
    expect(useStore.getState().notices).toEqual([]);
  });

  it('pull requests one project could not read say so, with Try again', async () => {
    const snap = snapshot();
    snap.connections[0].prsError = 'TF400813';
    const { calls } = installFakeApi({ 'home:get': () => snap });
    render(<Shell />);
    const line = await screen.findByText(
      'The pull requests of uw/Shellie could not be read.',
    );
    await userEvent.click(
      within(line.closest('[role="alert"]') as HTMLElement).getByRole(
        'button',
        {
          name: 'Try again',
        },
      ),
    );
    expect(calls.some((c) => c.channel === 'home:refresh')).toBe(true);
  });

  it('shows Loading for my pull requests until a snapshot exists', async () => {
    installFakeApi({
      'home:get': () => null,
      'home:refresh': () => new Promise(() => {}),
    });
    render(<Shell />);
    const prs = await screen.findByRole('region', { name: 'My pull requests' });
    expect(
      await within(prs).findByText('Reading your pull requests…'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'My sprints' })).toBeNull();
  });

  it('the refresh button rebuilds', async () => {
    const { calls } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh' }),
    );
    expect(calls.filter((c) => c.channel === 'home:refresh')).toHaveLength(1);
  });

  it('takes the snapshot from home:updated', async () => {
    const { emit } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    await screen.findByRole('heading', { name: 'My work' });
    act(() =>
      emit(
        'home:updated',
        snapshot({
          connections: [
            { ...snapshot().connections[0], status: 'stale', error: 'refused' },
          ],
        }),
      ),
    );
    expect(
      await screen.findByRole('button', {
        name: 'uw: Shellie, stale: refused',
      }),
    ).toBeTruthy();
  });

  it("a connection chip opens that project's page", async () => {
    const { tracked } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'uw: Shellie, connected' }),
    );
    expect(useStore.getState().screen.kind).toBe('project');
    expect(useStore.getState().connectionId).toBe(connection.id);
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'project.open',
      props: { from: 'home' },
    });
  });

  it('says a refused token in Needs you, leading to the project’s settings', async () => {
    useStore.setState({
      connections: [{ ...connection, status: 'unauthorized' }],
    });
    installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    const row = (await screen.findByText(/refused the token/)).closest('li')!;
    await userEvent.click(
      within(row).getByRole('button', { name: 'Update the token' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      scope: 'project',
    });
  });

  it('hides rows of a connection that was removed', async () => {
    const withPr = snapshot();
    withPr.connections[0].myPrs = [
      {
        id: 7,
        repo: 'web',
        title: 'Old PR',
        author: 'A',
        authorId: 'a',
        createdAt: '2026-10-10T00:00:00Z',
        isDraft: false,
        conflicts: false,
        myVote: null,
        votes: { approved: 0, waiting: 0, rejected: 0 },
        url: 'u',
      },
    ];
    installFakeApi({ 'home:get': () => withPr });
    render(<Shell />);
    expect(await screen.findByText(/Old PR/)).toBeTruthy();
    act(() => useStore.setState({ connections: [] }));
    expect(screen.queryByText(/Old PR/)).toBeNull();
  });

  it('rebuilds when a connection is added', async () => {
    const { calls, emit } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    await screen.findByRole('heading', { name: 'My work' });
    act(() =>
      emit('connections:changed', [connection, { ...connection, id: 'c2' }]),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.channel === 'home:refresh')).toBe(true),
    );
  });

  it('does not rebuild when only a connection status changes', async () => {
    const { calls, emit } = installFakeApi({ 'home:get': () => snapshot() });
    render(<Shell />);
    await screen.findByRole('heading', { name: 'My work' });
    act(() =>
      emit('connections:changed', [{ ...connection, status: 'unauthorized' }]),
    );
    act(() =>
      emit('connections:changed', [{ ...connection, status: 'unreachable' }]),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.filter((c) => c.channel === 'home:refresh')).toHaveLength(0);
  });

  const QUESTION = 'Is your team already using Shellie?';
  it('without a project it asks the first question, with the tasks under it', async () => {
    useStore.setState({ connections: [], settings: defaultSettings() });
    const { tracked } = installFakeApi();
    render(<Shell />);
    expect(await screen.findByRole('heading', { name: QUESTION })).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull();
    expect(screen.getByRole('region', { name: 'My tasks' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'AI cost' })).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Find my team’s project' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      step: 'find',
      returnTo: { kind: 'home' },
    });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'project.addOpened',
      props: { from: 'home' },
    });
  });

  it('still asks it after the setup was skipped', async () => {
    const s = defaultSettings();
    useStore.setState({
      connections: [],
      settings: { ...s, onboarding: { ...s.onboarding, dismissedAt: 'x' } },
    });
    installFakeApi();
    render(<Shell />);
    expect(await screen.findByRole('heading', { name: QUESTION })).toBeTruthy();
  });

  it('does not ask who works without a project, or has one', async () => {
    const s = defaultSettings();
    useStore.setState({
      connections: [],
      settings: { ...s, onboarding: { ...s.onboarding, tracker: 'none' } },
    });
    installFakeApi();
    render(<Shell />);
    await screen.findByRole('region', { name: 'My tasks' });
    expect(screen.queryByRole('heading', { name: QUESTION })).toBeNull();
    act(() => useStore.setState({ connections: [connection], settings: s }));
    expect(screen.queryByRole('heading', { name: QUESTION })).toBeNull();
  });

  it('the band lists the brain step while it is todo', async () => {
    useStore.setState({
      connections: [],
      repos: [{ id: 'r1', name: 'webshop' } as never],
      settings: defaultSettings(),
    });
    installFakeApi();
    render(<Shell />);
    const band = await screen.findByRole('region', { name: 'Get started' });
    expect(
      within(band).getByRole('region', {
        name: 'A brain for your project',
      }),
    ).toBeTruthy();
  });

  it('the band waits for the brains before it shows', async () => {
    const s = defaultSettings();
    // Every other step done: only the brain step could keep the band up.
    useStore.setState({
      connections: [connection],
      repos: [{ id: 'r1', name: 'webshop' } as never],
      settings: { ...s, onboarding: { ...s.onboarding, agentsCheckedAt: 'x' } },
    });
    // Home asks for the brains in more than one place; all of them wait.
    const answers: ((b: unknown[]) => void)[] = [];
    installFakeApi({
      'home:get': () => snapshot(),
      'brain:list': () =>
        new Promise((r) => {
          answers.push(r);
        }) as never,
    });
    render(<Shell />);
    await screen.findByRole('heading', { name: 'My work' });
    expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull();
    act(() => answers.forEach((answer) => answer([])));
    expect(
      await screen.findByRole('region', { name: 'Get started' }),
    ).toBeTruthy();
  });

  it('the band shows only unfinished steps and goes once dismissed', async () => {
    const s = defaultSettings();
    useStore.setState({
      connections: [],
      repos: [{ id: 'r1', name: 'webshop' } as never],
      settings: { ...s, onboarding: { ...s.onboarding, agentsCheckedAt: 'x' } },
    });
    const { tracked } = installFakeApi({
      'settings:get': () => useStore.getState().settings!,
      'settings:save': (next) => next,
    });
    render(<Shell />);
    const band = await screen.findByRole('region', { name: 'Get started' });
    expect(within(band).queryByRole('region', { name: 'Agents' })).toBeNull();
    await userEvent.click(
      within(band).getByRole('button', { name: 'Dismiss' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull(),
    );
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.dismissed',
      props: { repos: 1, connections: 0 },
    });
  });

  it('no band once dismissed', async () => {
    const s = defaultSettings();
    useStore.setState({
      connections: [],
      settings: { ...s, onboarding: { ...s.onboarding, dismissedAt: 'x' } },
    });
    installFakeApi();
    render(<Shell />);
    await screen.findByRole('region', { name: 'My tasks' });
    expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull();
  });

  it('the nav goes to My work, which lists the places the nav does not', async () => {
    installFakeApi({
      'brain:list': () => [listedBrain({ connectionId: 'c1' })],
    });
    useStore.setState({ screen: { kind: 'settings' } });
    render(<Shell />);
    await userEvent.click(screen.getByRole('button', { name: 'My work' }));
    expect(useStore.getState().screen.kind).toBe('home');
    const places = await screen.findByRole('navigation', { name: 'Places' });
    expect(
      await within(places).findByRole('button', { name: /Acme/ }),
    ).toBeInTheDocument();
    expect(
      within(places)
        .getAllByRole('button')
        .map((b) => b.querySelector('span')?.textContent),
    ).toEqual([
      'Sprint',
      'Week',
      'Cost',
      'Acme',
      'Dreams',
      'Bots',
      'Home',
      'Secrets',
      'Settings',
    ]);
    await userEvent.click(within(places).getByRole('button', { name: /Week/ }));
    expect(useStore.getState().screen.kind).toBe('week');
  });

  it("lists only the active project's brains that are not archived as places, and opens one", async () => {
    installFakeApi({
      'brain:list': () => [
        listedBrain({ id: 'b1', name: 'Acme', connectionId: 'c1' }),
        listedBrain({ id: 'b2', name: 'Elsewhere', connectionId: 'c9' }),
        listedBrain({
          id: 'b3',
          name: 'Old',
          connectionId: 'c1',
          archived: true,
        }),
      ],
    });
    render(<Shell />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    await userEvent.click(
      await within(places).findByRole('button', { name: /Acme/ }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
    });
    act(() => useStore.getState().go({ kind: 'home' }));
    const again = await screen.findByRole('navigation', { name: 'Places' });
    await within(again).findByRole('button', { name: /Acme/ });
    expect(
      within(again).queryByRole('button', { name: /Elsewhere/ }),
    ).toBeNull();
    expect(within(again).queryByRole('button', { name: /Old/ })).toBeNull();
  });

  it('has no Dreams place and no Project place without a project', async () => {
    installFakeApi();
    useStore.setState({ connections: [], connectionId: null });
    render(<Shell />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    expect(within(places).queryByRole('button', { name: /Dreams/ })).toBeNull();
    expect(
      within(places).queryByRole('button', { name: /^Project/ }),
    ).toBeNull();
  });
});

describe('Home page scrolling (#167)', () => {
  it('scrolls the bands inside the content area, so the nav and header stay put', () => {
    const css = readFileSync(
      path.join(__dirname, '..', 'styles', 'home.css'),
      'utf8',
    );
    const rule = /\.home-bands \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('overflow: auto;');
    expect(rule).toContain('min-height: 0;');
  });
});
