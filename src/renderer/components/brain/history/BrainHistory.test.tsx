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
});
