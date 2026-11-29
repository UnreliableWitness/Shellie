import type { Vendor } from '../../shared/budget';
import type { BudgetView } from '../../shared/budgetView';
import { api } from '../api';
import { useLiveQuery } from './useLiveQuery';

export function useBudget(
  vendor: Vendor,
  monthOffset: number,
): BudgetView | null {
  return useBudgetQuery(vendor, monthOffset).value;
}

/** `useBudget` with whether the read failed and a way to read again. */
export function useBudgetQuery(vendor: Vendor, monthOffset: number) {
  return useLiveQuery<BudgetView>(
    () => api().invoke('budget:get', vendor, monthOffset),
    (refetch) => api().on('budget:changed', refetch),
    [vendor, monthOffset],
  );
}
