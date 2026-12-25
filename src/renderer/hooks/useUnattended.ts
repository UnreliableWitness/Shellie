import type { UnattendedView } from '../../shared/unattended';
import { api } from '../api';
import { useLiveQuery } from './useLiveQuery';

/** What unattended work cost and may cost, and the used-up budgets that stop it; null until read. */
export function useUnattended(): UnattendedView | null {
  return useLiveQuery<UnattendedView>(
    () => api().invoke('budget:unattended'),
    (refetch) => {
      const off = [
        api().on('budget:changed', refetch),
        api().on('ledger:changed', refetch),
      ];
      return () => off.forEach((f) => f());
    },
    [],
  ).value;
}
