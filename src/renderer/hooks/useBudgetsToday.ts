import type { BudgetToday } from '../../shared/budgetToday';
import { api } from '../api';
import { createSharedRead } from './createSharedRead';

/** Every monthly budget with an amount, as it stands today, kept up to date; null until read. One read for all who show it. */
export const useBudgetsToday = createSharedRead<BudgetToday[]>({
  load: () => api().invoke('budget:today'),
  changed: ['budget:changed'],
});
