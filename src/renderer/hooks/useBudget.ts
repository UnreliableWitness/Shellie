import type { Vendor } from '../../shared/budget';
import type { BudgetView } from '../../shared/budgetView';
import { api } from '../api';
import { useLiveQuery } from './useLiveQuery';

/** A vendor's budget in a month (0: this one), read again when it changes. */
export function useBudgetQuery(vendor: Vendor, monthOffset: number) {
  return useLiveQuery<BudgetView>(
    () => api().invoke('budget:get', vendor, monthOffset),
    (refetch) => api().on('budget:changed', refetch),
    [vendor, monthOffset],
  );
}
