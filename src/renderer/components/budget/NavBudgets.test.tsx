import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BudgetToday } from '../../../shared/budgetToday';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { NavBudgets } from './NavBudgets';

const today = (o: Partial<BudgetToday>): BudgetToday => ({
  vendor: 'claude',
  budgetEur: 150,
  spentEur: 62,
  forecastEur: 118,
  shareEur: 4,
  todayEur: 1,
  leftEur: 3,
  unpriced: false,
  state: 'room',
  ...o,
});
afterEach(cleanup);

describe('NavBudgets', () => {
  it('says what is left today of each budget, and opens AI and cost', async () => {
    installFakeApi({
      'budget:today': () => [
        today({}),
        today({ vendor: 'openai', leftEur: 0, todayEur: 5, state: 'used' }),
        today({ vendor: 'other', state: 'reading' }),
      ],
    });
    render(<NavBudgets rail={false} />);
    const button = await screen.findByRole('button', {
      name: 'Left today: Claude €3.00, OpenAI used, Other reading…',
    });
    expect(button).toHaveTextContent('€3.00');
    expect(button).toHaveTextContent('used');
    fireEvent.click(button);
    expect(useStore.getState().screen).toEqual({ kind: 'cost' });
  });

  it('is only bars in the narrow bar, with the words in its title', async () => {
    installFakeApi({ 'budget:today': () => [today({})] });
    render(<NavBudgets rail />);
    const button = await screen.findByRole('button', { name: /^Left today/ });
    expect(button).toHaveTextContent('');
    expect(button).toHaveAttribute('title', 'Left today: Claude €3.00');
  });

  it('offers to set a budget when there is none, but not in the narrow bar', async () => {
    installFakeApi({ 'budget:today': () => [] });
    const { rerender } = render(<NavBudgets rail={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set one' }));
    expect(screen.getByText('No budgets set')).toBeInTheDocument();
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'budgets',
    });
    rerender(<NavBudgets rail />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('follows a change', async () => {
    let left = 3;
    const a = installFakeApi({
      'budget:today': () => [today({ leftEur: left })],
    });
    render(<NavBudgets rail={false} />);
    await screen.findByText('€3.00');
    left = 1;
    a.emit('budget:changed', {} as never);
    expect(await screen.findByText('€1.00')).toBeInTheDocument();
  });

  it('says that the month is used up, not only the day', async () => {
    installFakeApi({
      'budget:today': () => [today({ leftEur: 0, state: 'over' })],
    });
    render(<NavBudgets rail={false} />);
    expect(
      await screen.findByRole('button', {
        name: 'Left today: Claude month used',
      }),
    ).toHaveTextContent('month used');
  });
});
