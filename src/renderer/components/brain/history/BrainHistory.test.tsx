import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrainActivityEntry } from '../../../../shared/brainShare';
import { BrainHistory } from './BrainHistory';

const entry = (over: Partial<BrainActivityEntry>): BrainActivityEntry => ({
  id: 'c1',
  at: '2026-12-10T10:00:00.000Z',
  who: 'Me',
  me: true,
  kind: 'captured',
  subject: 'a.md',
  pages: [],
  morePages: 0,
  ...over,
});

describe('BrainHistory', () => {
  it('a tidy has Take back, and nothing else has', async () => {
    const onTakeBack = vi.fn();
    render(
      <BrainHistory
        entries={[
          entry({ id: 'tidy1', kind: 'fixed', subject: null }),
          entry({ id: 'cap1' }),
          entry({ id: 'back1', kind: 'tookback', subject: null }),
        ]}
        failed={false}
        onRetry={() => undefined}
        fresh={new Set()}
        titles={new Map()}
        shared={false}
        onOpenPage={() => undefined}
        onTakeBack={onTakeBack}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: 'Take back' });
    expect(buttons).toHaveLength(1);
    await userEvent.click(buttons[0]);
    expect(onTakeBack).toHaveBeenCalledWith('tidy1');
  });

  it('history that cannot be read says so, not that nothing was added', async () => {
    const onRetry = vi.fn();
    render(
      <BrainHistory
        entries={null}
        failed
        onRetry={onRetry}
        fresh={new Set()}
        titles={new Map()}
        shared={false}
        onOpenPage={() => undefined}
      />,
    );
    expect(
      screen.getByText('The history could not be read.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing has been added/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows what an Azure read changed in plain words under its entry', () => {
    render(
      <BrainHistory
        entries={[
          entry({
            id: 'az1',
            kind: 'azure',
            subject: null,
            lines: [
              'dev: sign-in turned off on ca-orders-api',
              'dev: 1 new resource',
            ],
          }),
        ]}
        failed={false}
        onRetry={() => undefined}
        fresh={new Set()}
        titles={new Map()}
        shared={false}
        onOpenPage={() => undefined}
      />,
    );
    const list = screen.getByRole('list', { name: 'What the read changed' });
    expect(
      Array.from(list.querySelectorAll('li')).map((li) => li.textContent),
    ).toEqual([
      'dev: sign-in turned off on ca-orders-api',
      'dev: 1 new resource',
    ]);
  });
});
