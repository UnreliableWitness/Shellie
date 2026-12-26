import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HomeSnapshot } from '../../../shared/home';
import { defaultSettings, type AppSettings } from '../../../shared/usage';
import { NeedsProvider } from '../../home/useNeeds';
import { useStore } from '../../store';
import { botsView } from '../../test-helpers/botFixtures';
import { listedBrain } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { NeedsYouCard } from './NeedsYouCard';

const news = {
  version: '1.140.0',
  url: 'https://github.com/x/releases',
  fetched: true,
  releases: [
    { version: '1.140.0', url: 'u1', items: ['A next ask waits', 'Mod+L'] },
    { version: '1.139.0', url: 'u2', items: ['Undo and Redo'] },
  ],
};
const snapshot = (reviews: { id: number; url: string }[]): HomeSnapshot =>
  ({
    version: 1,
    builtAt: '',
    connections: [
      {
        connectionId: 'c1',
        name: 'acme',
        project: 'Shop',
        provider: 'azure-devops',
        status: 'ok',
        error: null,
        fetchedAt: null,
        sprints: [],
        sprintsError: null,
        reviews: reviews.map((r) => ({
          ...r,
          repo: 'shop',
          title: `PR ${r.id}`,
          author: 'Ann',
          authorId: 'a',
          createdAt: '2026-11-20T10:00:00Z',
          isDraft: false,
          conflicts: false,
          myVote: null,
          votes: { approved: 0, waiting: 0, rejected: 0 },
        })),
        teamReviews: [],
        myPrs: [],
        prsError: null,
      },
    ],
  }) as HomeSnapshot;

let saved: Partial<AppSettings>[];
const fake = (over: Record<string, unknown> = {}) =>
  installFakeApi({
    'app:whatsNew': () => null,
    'usage:receiverStatus': () => ({
      listening: true,
      port: 4319,
      error: null,
      copilot: { records: 0, unreadable: 0 },
    }),
    'settings:get': () => defaultSettings(),
    'settings:save': (s: Partial<AppSettings>) => {
      saved.push(s);
      return s as AppSettings;
    },
    'shell:openExternal': () => undefined,
    ...over,
  });

beforeEach(() => {
  saved = [];
  localStorage.clear();
  useStore.setState({
    connections: [
      {
        id: 'c1',
        name: 'acme',
        project: 'Shop',
        status: 'ok',
      } as never,
    ],
    tasks: [],
    repos: [],
    reading: [],
    screen: { kind: 'home' },
  });
});
afterEach(cleanup);

describe('NeedsYouCard', () => {
  it('lists what a brain of the project in front asks, and goes to where it is answered', async () => {
    useStore.setState({ connectionId: 'c1' } as never);
    fake({
      'brain:list': () => [
        listedBrain({
          id: 'b1',
          name: 'Shop',
          connectionId: 'c1',
          templatesVersion: 999,
        }),
      ],
      'brain:conflicts': () => ({
        open: [{ id: 'x' }, { id: 'y' }],
        parked: [],
        settled: [],
        answers: [],
      }),
      'brain:ways:count': () => 1,
    });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    expect(
      await screen.findByText('2 places where documents disagree in Shop'),
    ).toBeInTheDocument();
    const way = (
      await screen.findByText('1 thing from dreaming to look at in Shop')
    ).closest('li')!;
    await userEvent.click(within(way).getByRole('button', { name: 'Look' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'dreams',
    });
  });

  it('gathers what holds unattended work up: commands and a limit', async () => {
    useStore.setState({
      connectionId: 'c1',
      repos: [{ id: 'r1', name: 'portal', connectionId: 'c1' }],
    } as never);
    fake({
      'brain:list': () => [
        listedBrain({
          id: 'b1',
          name: 'Shop',
          connectionId: 'c1',
          project: 'Shop',
          templatesVersion: 999,
        }),
      ],
      'project:commands': () => ({ name: 'portal', state: 'waiting' }),
      'bot:get': () => botsView({ wait: 'limit' }),
    });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    expect(
      await screen.findByText(
        'The bots reached their daily limit on this computer',
      ),
    ).toBeInTheDocument();
    const row = (await screen.findByText(/portal's commands/)).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Review' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
      repoId: 'r1',
    });
  });

  it('says capture off in the receiver’s own words, leading to the cost settings', async () => {
    fake({
      'usage:receiverStatus': () => ({
        listening: false,
        port: 4319,
        error: 'Port 4319 is in use by another program',
        copilot: { records: 0, unreadable: 0 },
      }),
    });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    const row = (
      await screen.findByText(/^AI usage capture is off: Port 4319/)
    ).closest('li')!;
    expect(row).not.toHaveTextContent('not being measured');
    await userEvent.click(
      within(row).getByRole('button', { name: 'Open settings' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'user-cost-port',
    });
  });

  it('opens a review in the browser, and leaves out a removed project’s', async () => {
    const snap = snapshot([{ id: 214, url: 'https://x/pr/214' }]);
    snap.connections.push({ ...snap.connections[0], connectionId: 'gone' });
    const a = fake({ 'home:get': () => snap });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    const rows = await screen.findAllByText(/waits for your review/);
    expect(rows).toHaveLength(1);
    await userEvent.click(
      within(rows[0].closest('li')!).getByRole('button', { name: 'Open' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'shell:openExternal',
      args: ['https://x/pr/214'],
    });
  });

  it('shows what is new by version, says so, and puts it away for good', async () => {
    const a = fake({ 'app:whatsNew': () => news });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    const show = await screen.findByRole('button', { name: 'Show' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(show);
    expect(screen.getByText('1.140.0')).toBeInTheDocument();
    expect(screen.getByText('Undo and Redo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(a.tracked).toContainEqual(
      expect.objectContaining({ name: 'whatsNew.shown' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /^Put away: Shellie 1.140.0/ }),
    );
    await waitFor(() => expect(screen.queryByText(/is installed/)).toBeNull());
    expect(saved).toContainEqual(
      expect.objectContaining({ whatsNewSeen: '1.140.0' }),
    );
    expect(a.tracked).toContainEqual(
      expect.objectContaining({ name: 'whatsNew.dismissed' }),
    );
  });

  it('says when a version came without notes, and when they could not be read', async () => {
    fake({
      'app:whatsNew': () => ({ ...news, fetched: false, releases: [] }),
    });
    render(<NeedsYouCard />, { wrapper: NeedsProvider });
    await userEvent.click(await screen.findByRole('button', { name: 'Show' }));
    expect(
      screen.getByText('The notes could not be loaded.'),
    ).toBeInTheDocument();
  });
});

it('a used-up budget goes on from its row, and the row goes once it does', async () => {
  let goesOn = false;
  const api = installFakeApi({
    'budget:unattended': () => ({
      usedUp: [
        {
          vendor: 'claude',
          budgetEur: 150,
          spentEur: 152,
          unattendedEur: 21,
          nextDay: '2027-01-01',
          company: false,
          goesOn,
        },
      ],
      spentEur: 21,
      from: '2026-12-01',
      until: '2026-12-31',
      aboutEur: null,
      atMostEur: null,
      noLimit: [],
    }),
    'budget:goOn': (_vendor, on) => void (goesOn = on),
  });
  render(
    <NeedsProvider>
      <NeedsYouCard />
    </NeedsProvider>,
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Go on this month' }),
  );
  await waitFor(() => expect(goesOn).toBe(true));
  api.emit('budget:changed', {});
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Go on this month' }),
    ).toBeNull(),
  );
});

it('asks once to move the settings of a repository that still has its .shellie.yml', async () => {
  const repo = (id: string, name: string) =>
    ({ id, name, connectionId: 'c1', configFound: true }) as never;
  useStore.setState({
    connectionId: 'c1',
    repos: [repo('r1', 'web'), repo('r2', 'api')],
    settings: defaultSettings(),
  } as never);
  fake({
    'brain:list': () => [
      listedBrain({
        id: 'b1',
        connectionId: 'c1',
        project: 'Shop',
        templatesVersion: 999,
      }),
    ],
    'project:settings': (_c: string, repoId: string) => ({
      page: repoId === 'r2' ? { setupCommands: ['x'] } : null,
      file: { state: 'found', settings: { setupCommands: ['npm ci'] } },
      differs: [],
      here: [],
    }),
  });
  render(<NeedsYouCard />, { wrapper: NeedsProvider });
  const row = (
    await screen.findByText(
      "web's settings are still in its .shellie.yml. Move them into the project?",
    )
  ).closest('li')!;
  // api's are on its page already.
  expect(screen.queryByText(/^api's settings/)).toBeNull();
  await userEvent.click(within(row).getByRole('button', { name: 'Look' }));
  expect(useStore.getState().screen).toEqual({
    kind: 'brain',
    brainId: 'b1',
    focus: 'project',
    repoId: 'r1',
  });
  await userEvent.click(
    within(row).getByRole('button', { name: /Dismiss|away/i }),
  );
  await waitFor(() =>
    expect(saved).toMatchObject([{ keepShellieYml: ['r1'] }]),
  );
  act(() =>
    useStore.setState({
      settings: { ...defaultSettings(), keepShellieYml: ['r1'] },
    }),
  );
  await waitFor(() => expect(screen.queryByText(/web's settings/)).toBeNull());
});
