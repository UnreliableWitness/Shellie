import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NeedRow } from '../../home/needsYou';
import { NeedsList } from './NeedsList';

afterEach(cleanup);

const row = (n: number, over: Partial<NeedRow> = {}): NeedRow => ({
  key: `k${n}`,
  kind: 'review',
  from: 'person',
  project: null,
  brainId: null,
  holds: null,
  text: `Thing ${n}`,
  since: null,
  action: 'Open',
  to: { kind: 'url', url: `u${n}` },
  dismissable: false,
  ...over,
});

describe('NeedsList', () => {
  it('says so when nothing waits, and is still there', () => {
    render(<NeedsList rows={[]} onAct={vi.fn()} onDismiss={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'Needs you' });
    expect(within(card).getByText('Nothing needs you')).toBeInTheDocument();
  });

  it('shows each row with its kind, its words, how long it waited and its button', async () => {
    const onAct = vi.fn();
    render(
      <NeedsList
        rows={[
          row(1, {
            since: new Date(Date.now() - 2 * 86_400_000).toISOString(),
          }),
        ]}
        onAct={onAct}
        onDismiss={vi.fn()}
      />,
    );
    const item = screen.getByRole('listitem');
    expect(item).toHaveTextContent('Review');
    expect(item).toHaveTextContent('Thing 1');
    expect(item).toHaveTextContent('2 days');
    await userEvent.click(within(item).getByRole('button', { name: 'Open' }));
    expect(onAct).toHaveBeenCalledWith(row(1, { since: expect.any(String) }));
    expect(screen.getByRole('heading', { name: 'Needs you · 1' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Needs you' })).toBeTruthy();
  });

  it('shows up to eight rows as they are', () => {
    render(
      <NeedsList
        rows={[1, 2, 3, 4, 5, 6, 7, 8].map((n) =>
          row(n, { project: n % 2 ? 'p1' : 'p2' }),
        )}
        onAct={vi.fn()}
        onDismiss={vi.fn()}
        active="p1"
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });

  it('folds other projects into one line each from nine rows on, and keeps open what holds work up', async () => {
    render(
      <NeedsList
        rows={[
          ...[1, 2, 3, 4].map((n) => row(n, { project: 'p1' })),
          ...[5, 6, 7, 8].map((n) => row(n, { project: 'p2' })),
          row(9, { project: 'p2', holds: 'The bot waits to build #9' }),
          row(10, { project: null }),
        ]}
        onAct={vi.fn()}
        onDismiss={vi.fn()}
        active="p1"
        projectName={(id) => (id === 'p2' ? 'acme/Shop' : id)}
      />,
    );
    // p1's four, the one of p2 that holds work up, and the one of no project.
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByText('The bot waits to build #9')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'acme/Shop · 4 things' }),
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.queryByRole('button', { name: /acme\/Shop ·/ })).toBeNull();
  });

  it('puts away a row that can be put away', async () => {
    const onDismiss = vi.fn();
    render(
      <NeedsList
        rows={[row(1), row(2, { kind: 'news', dismissable: true })]}
        onAct={vi.fn()}
        onDismiss={onDismiss}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: /^Put away/ });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    expect(onDismiss).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'k2' }),
    );
  });

  it('unfolds what a row holds under it when it has something to show', () => {
    render(
      <NeedsList
        rows={[row(1, { kind: 'news' })]}
        onAct={vi.fn()}
        onDismiss={vi.fn()}
        open={{ k1: <p>The notes</p> }}
      />,
    );
    expect(screen.getByText('The notes')).toBeInTheDocument();
  });
});
