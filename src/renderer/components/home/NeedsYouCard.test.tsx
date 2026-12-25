import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HomeSnapshot } from '../../../shared/home';
import type { AppSettings } from '../../../shared/usage';
import { useStore } from '../../store';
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
    'settings:get': () => ({}) as AppSettings,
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
    render(<NeedsYouCard snapshot={null} />);
    expect(
      await screen.findByText('2 places where documents disagree in Shop'),
    ).toBeInTheDocument();
    const way = (
      await screen.findByText('A way of working to look at in Shop')
    ).closest('li')!;
    await userEvent.click(within(way).getByRole('button', { name: 'Look' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'ways',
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
    render(<NeedsYouCard snapshot={null} />);
    const row = (
      await screen.findByText(/^AI usage capture is off: Port 4319/)
    ).closest('li')!;
    expect(row).not.toHaveTextContent('not being measured');
    await userEvent.click(
      within(row).getByRole('button', { name: 'Open settings' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'cost',
    });
  });

  it('opens a review in the browser, and leaves out a removed project’s', async () => {
    const a = fake();
    const snap = snapshot([{ id: 214, url: 'https://x/pr/214' }]);
    snap.connections.push({ ...snap.connections[0], connectionId: 'gone' });
    render(<NeedsYouCard snapshot={snap} />);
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
    render(<NeedsYouCard snapshot={null} />);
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
    render(<NeedsYouCard snapshot={null} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Show' }));
    expect(
      screen.getByText('The notes could not be loaded.'),
    ).toBeInTheDocument();
  });
});
