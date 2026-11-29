import type { PulseSnapshot } from '../../shared/pulse';
import { api } from '../api';
import { useLiveQuery } from './useLiveQuery';

const load = () => api().invoke('pulse:get');
const subscribe = (refetch: () => void) => api().on('pulse:changed', refetch);

/** PR, CI and review status per task: read on mount and on every `pulse:changed`. Null until the first read. */
export function usePulse(): PulseSnapshot | null {
  return useLiveQuery(load, subscribe, []).value;
}
