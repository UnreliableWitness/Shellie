import type { BudgetToday } from '../../shared/budgetToday';
import { api } from '../api';
import { useLiveQuery } from './useLiveQuery';

/** Every monthly budget with an amount, as it stands today, kept up to date; null until read. */
export const useBudgetsToday = (): BudgetToday[] | null =>
  useLiveQuery(
    () => api().invoke('budget:today'),
    (refetch) => api().on('budget:changed', refetch),
    [],
  ).value;
