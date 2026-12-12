import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { InfoButton } from './InfoButton';

afterEach(cleanup);

const show = () =>
  render(
    <div>
      <InfoButton label="What Total counts">Every request.</InfoButton>
      <button type="button">Elsewhere</button>
    </div>,
  );
const button = () => screen.getByRole('button', { name: 'What Total counts' });

describe('InfoButton', () => {
  it('is closed at first, and a click shows the text', async () => {
    show();
    expect(screen.queryByRole('note')).toBeNull();
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button());
    expect(screen.getByRole('note')).toHaveTextContent('Every request.');
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(button());
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('opens with the keyboard, and Escape closes it with the focus back on the button', async () => {
    show();
    await userEvent.tab();
    expect(button()).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('note')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('note')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('closes on a click outside, not on one in its text', async () => {
    show();
    await userEvent.click(button());
    await userEvent.click(screen.getByRole('note'));
    expect(screen.getByRole('note')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('note')).toBeNull();
  });
});
