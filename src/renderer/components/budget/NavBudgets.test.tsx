import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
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
  holds: false,
  ...o,
});
afterEach(cleanup);

describe('NavBudgets', () => {
  it('is a name and a bar per budget, the amounts in its title, and opens the budgets', async () => {
    installFakeApi({
      'budget:today': () => [
        today({}),
        today({ vendor: 'copilot', leftEur: 0, state: 'over' }),
        today({ vendor: 'openai', leftEur: 0, todayEur: 5, state: 'used' }),
        today({ vendor: 'other', state: 'reading' }),
      ],
    });
    render(<NavBudgets rail={false} />);
    const button = await screen.findByRole('button', {
      name: 'Budgets today: Claude €3.00 left, Copilot month used, OpenAI used, Other reading…',
    });
    expect(button.textContent).toBe('ClaudeCopilotOpenAIOther');
    expect(button.title).toContain('Claude €3.00 left\n');
    fireEvent.click(button);
    expect(useStore.getState().screen).toEqual({
      kind: 'cost',
      tab: 'budgets',
    });
  });

  it('is only bars in the narrow bar', async () => {
    installFakeApi({ 'budget:today': () => [today({})] });
    render(<NavBudgets rail />);
    expect((await screen.findByRole('button')).textContent).toBe('');
  });

  it('is not there without a budget', async () => {
    const { calls } = installFakeApi({ 'budget:today': () => [] });
    const { container } = render(<NavBudgets rail={false} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
  });

  it('follows a change', async () => {
    let left = 3;
    const a = installFakeApi({
      'budget:today': () => [today({ leftEur: left })],
    });
    render(<NavBudgets rail={false} />);
    await screen.findByRole('button', { name: /€3\.00/ });
    left = 1;
    a.emit('budget:changed', {} as never);
    expect(
      await screen.findByRole('button', { name: /€1\.00/ }),
    ).toBeInTheDocument();
  });
});
