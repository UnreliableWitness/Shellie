import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { WaitingList } from './WaitingList';

const item = (key: string) => ({
  key,
  creature: null,
  text: `Thing ${key}`,
  tone: 'warn' as const,
  card: <textarea aria-label={`Answer ${key}`} />,
});
const list = (keys: string[]) => (
  <WaitingList items={keys.map(item)} onAction={() => undefined} busy={false} />
);

describe('the list of what waits', () => {
  it('keeps the one thing that opened by itself open, with what was typed, when a second arrives', async () => {
    const { rerender } = render(list(['a']));
    await userEvent.type(screen.getByLabelText('Answer a'), 'half an answer');
    rerender(list(['a', 'b']));
    expect(screen.getByLabelText('Answer a')).toHaveValue('half an answer');
    expect(screen.queryByLabelText('Answer b')).toBeNull();
  });

  it('opens the one thing left when the thing a person had open is gone', async () => {
    const { rerender } = render(list(['a', 'b']));
    await userEvent.click(screen.getAllByRole('button', { name: 'Show' })[0]);
    expect(screen.getByLabelText('Answer a')).toBeVisible();
    rerender(list(['b']));
    expect(await screen.findByLabelText('Answer b')).toBeVisible();
  });
});
