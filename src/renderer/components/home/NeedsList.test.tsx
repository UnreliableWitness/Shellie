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

  it('shows five, and the rest behind n more', async () => {
    render(
      <NeedsList
        rows={[1, 2, 3, 4, 5, 6, 7].map((n) => row(n))}
        onAct={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: '2 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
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
