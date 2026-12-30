import type { PulseSnapshot } from '../../shared/pulse';
import { api } from '../api';
import { createSharedRead } from './createSharedRead';

/** PR, CI and review status per task: read on mount and on every `pulse:changed`, once for all who show it. Null until the first read. */
export const usePulse = createSharedRead<PulseSnapshot>({
  load: () => api().invoke('pulse:get'),
  changed: ['pulse:changed'],
});
