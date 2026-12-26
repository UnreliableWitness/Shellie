import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BudgetToday } from '../../../shared/budgetToday';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { TodayBudgets } from './TodayBudgets';

const claude: BudgetToday = {
  vendor: 'claude',
  budgetEur: 150,
  spentEur: 62,
  forecastEur: 118,
  shareEur: 4,
  todayEur: 1,
  leftEur: 3,
  unpriced: false,
  state: 'room',
  holds: false,
};
afterEach(cleanup);

describe('TodayBudgets', () => {
  it('says today and the month of each budget', async () => {
    installFakeApi({
      'budget:today': () => [
        claude,
        {
          ...claude,
          vendor: 'copilot',
          todayEur: 6,
          leftEur: 0,
          forecastEur: null,
          state: 'used',
          holds: true,
        },
      ],
    });
    render(<TodayBudgets />);
    const row = await screen.findByRole('listitem', { name: 'Claude budget' });
    expect(row).toHaveTextContent('€3.00 left today');
    expect(row).toHaveTextContent('€1.00 of €4.00');
    expect(row).toHaveTextContent('month €62.00 of €150.00');
    expect(row).toHaveTextContent('on pace for €118.00');
    expect(within(row).getByRole('meter')).toHaveAttribute(
      'aria-valuenow',
      '25',
    );
    const used = screen.getByRole('listitem', { name: 'Copilot budget' });
    expect(used).toHaveTextContent('Today’s share is used');
    expect(used).not.toHaveTextContent('on pace');
    expect(used).toHaveTextContent('wait until tomorrow');
    expect(row).not.toHaveTextContent('wait until tomorrow');
    expect(within(used).getByRole('meter')).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    expect(
      screen.getByRole('button', { name: /today’s budget/i }),
    ).toBeInTheDocument();
  });

  it('gives no amounts before the usage was read', async () => {
    installFakeApi({
      'budget:today': () => [{ ...claude, state: 'reading' }],
    });
    render(<TodayBudgets />);
    const row = await screen.findByRole('listitem', { name: 'Claude budget' });
    expect(row).toHaveTextContent('Reading the usage…');
    expect(row).not.toHaveTextContent('left today');
  });

  it('is one line with Set one when no budget is set', async () => {
    installFakeApi({ 'budget:today': () => [] });
    render(<TodayBudgets />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set one' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'budgets',
    });
  });

  it('says that the month is used up, without a share of nothing', async () => {
    installFakeApi({
      'budget:today': () => [
        { ...claude, spentEur: 151, shareEur: 0, leftEur: 0, state: 'over' },
      ],
    });
    render(<TodayBudgets />);
    const row = await screen.findByRole('listitem', { name: 'Claude budget' });
    expect(row).toHaveTextContent('This month’s budget is used');
    expect(row).not.toHaveTextContent('of €0.00');
    expect(within(row).getByText(/^month/)).toHaveClass('text-red');
  });

  it('marks a month on pace to go over, and use without a price', async () => {
    installFakeApi({
      'budget:today': () => [{ ...claude, forecastEur: 210, unpriced: true }],
    });
    render(<TodayBudgets />);
    const row = await screen.findByRole('listitem', { name: 'Claude budget' });
    expect(within(row).getByText(/^month/)).toHaveClass('text-warn');
    expect(row).toHaveTextContent('Some use has no price, so more is used.');
  });
});
