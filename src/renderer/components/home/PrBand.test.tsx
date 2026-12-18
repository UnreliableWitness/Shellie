import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  HomeConnection,
  HomePr,
  HomeSnapshot,
} from '../../../shared/home';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { PrBand } from './PrBand';

const pr = (id: number, over: Partial<HomePr> = {}): HomePr => ({
  id,
  repo: 'web',
  title: `PR ${id}`,
  author: 'Anna',
  authorId: 'anna',
  createdAt: `2026-10-1${id}T08:00:00Z`,
  isDraft: false,
  conflicts: false,
  myVote: 0,
  votes: { approved: 0, waiting: 0, rejected: 0 },
  url: `https://x/pr/${id}`,
  ...over,
});
const conn = (over: Partial<HomeConnection>): HomeConnection => ({
  connectionId: 'c1',
  name: 'uw',
  project: 'Shellie',
  provider: 'azure-devops',
  status: 'ok',
  error: null,
  fetchedAt: '2026-10-17T09:12:00Z',
  sprints: [],
  sprintsError: null,
  reviews: [],
  teamReviews: [],
  myPrs: [],
  prsError: null,
  ...over,
});
const snap = (...connections: HomeConnection[]): HomeSnapshot => ({
  version: 1,
  builtAt: '',
  connections,
});

beforeEach(() => useStore.setState({ notices: [] }));

describe('PrBand', () => {
  it('lists my pull requests, and leaves the reviews that wait for me to Needs you', () => {
    installFakeApi();
    render(
      <PrBand
        snapshot={snap(
          conn({ reviews: [pr(3)], myPrs: [pr(5, { isDraft: true })] }),
        )}
      />,
    );
    expect(screen.queryByRole('region', { name: 'Reviews for me' })).toBeNull();
    const mine = screen.getByRole('region', { name: 'My pull requests' });
    const rows = within(mine).getAllByRole('button', { name: /^!/ });
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/^!5 PR 5/),
    ]);
    expect(within(rows[0]).getByText('Draft')).toBeTruthy();
  });

  it('numbers a GitHub project’s pull requests as GitHub does', () => {
    installFakeApi();
    render(
      <PrBand
        snapshot={snap(
          conn({ myPrs: [pr(5)] }),
          conn({
            connectionId: 'g',
            provider: 'github',
            myPrs: [pr(4, { repo: 'api' })],
          }),
        )}
      />,
    );
    const mine = screen.getByRole('region', { name: 'My pull requests' });
    expect(
      within(mine)
        .getAllByRole('button')
        .map((r) => r.getAttribute('aria-label')),
    ).toEqual([
      expect.stringMatching(/^!5 PR 5, web/),
      expect.stringMatching(/^#4 PR 4, api/),
    ]);
    expect(within(mine).getByText('#4 PR 4')).toBeTruthy();
  });

  it('team requests are collapsed until opened', async () => {
    installFakeApi();
    render(<PrBand snapshot={snap(conn({ teamReviews: [pr(4), pr(5)] }))} />);
    const toggle = screen.getByRole('button', { name: 'Team reviews (2)' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^!4/ })).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: /^!4/ })).toBeTruthy();
  });

  it('a row opens the PR in the browser', async () => {
    const { calls } = installFakeApi({
      'shell:openExternal': () => undefined,
    });
    render(
      <PrBand
        snapshot={snap(
          conn({
            myPrs: [pr(9, { votes: { approved: 2, waiting: 1, rejected: 0 } })],
          }),
        )}
      />,
    );
    const mine = screen.getByRole('region', { name: 'My pull requests' });
    const row = within(mine).getByRole('button', { name: /^!9/ });
    expect(row.textContent).toContain('2 approved, 1 waiting');
    await userEvent.click(row);
    expect(calls.find((c) => c.channel === 'shell:openExternal')?.args).toEqual(
      ['https://x/pr/9'],
    );
  });

  it('a project Home could not reach offers Try again by its note', async () => {
    installFakeApi();
    let retried = 0;
    render(
      <PrBand
        snapshot={snap(
          conn({ status: 'stale', error: 'fetch failed', myPrs: [pr(1)] }),
        )}
        onRetry={() => retried++}
      />,
    );
    const note = screen
      .getByText(/^Stale since/)
      .closest('.home-note') as HTMLElement;
    await userEvent.click(
      within(note).getByRole('button', { name: 'Try again' }),
    );
    expect(retried).toBe(1);
  });

  it('greys rows of a stale connection and names a failed PR load', () => {
    installFakeApi();
    render(
      <PrBand
        snapshot={snap(
          conn({ status: 'stale', myPrs: [pr(1)] }),
          conn({
            connectionId: 'c2',
            name: 'fab',
            project: 'Api',
            prsError: 'no code scope',
          }),
        )}
      />,
    );
    expect(
      screen.getAllByText('The pull requests of fab/Api could not be read.'),
    ).toHaveLength(1);
  });

  it('names a stale connection and hides the empty line', () => {
    installFakeApi();
    render(
      <PrBand
        snapshot={snap(
          conn({
            status: 'stale',
            error: 'down',
            fetchedAt: '2026-10-17T09:12:00Z',
          }),
        )}
      />,
    );
    expect(
      screen.getAllByText(/^Stale since \d\d:\d\d for uw\/Shellie: down$/),
    ).toHaveLength(1);
    expect(screen.queryByText('No open pull requests.')).toBeNull();
  });

  it('names a connection that could not load', () => {
    installFakeApi();
    render(
      <PrBand
        snapshot={snap(
          conn({ status: 'error', error: 'refused', fetchedAt: null }),
        )}
      />,
    );
    expect(
      screen.getAllByText("Couldn't load uw/Shellie: refused"),
    ).toHaveLength(1);
    expect(screen.queryByText('No open pull requests.')).toBeNull();
  });

  it('empty states', () => {
    installFakeApi();
    render(<PrBand snapshot={snap(conn({}))} />);
    expect(screen.getByText('No open pull requests.')).toBeTruthy();
  });
});
