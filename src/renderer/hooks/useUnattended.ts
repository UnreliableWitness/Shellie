import type { UnattendedView } from '../../shared/unattended';
import { api } from '../api';
import { createSharedRead } from './createSharedRead';

/** What unattended work cost and may cost, and the used-up budgets that stop it; null until read. One read for all who show it. */
export const useUnattended = createSharedRead<UnattendedView>({
  load: () => api().invoke('budget:unattended'),
  changed: ['budget:changed', 'ledger:changed'],
  everyMs: 1_000,
});
