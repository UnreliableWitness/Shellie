import type { BrainView } from '../../../../shared/brain';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';
import { keeperOpen } from '../sources/sourcesModel';

/** Bursts of changes are asked for once. */
const THROTTLE_MS = 400;

/**
 * How many changes the Brain keeper suggests that nobody answered, as Sources counts them; 0 until it is known. Asked
 * while `active`, and again when bots or this brain change.
 */
export function useKeeperProposals(
  { id, connectionId }: Pick<BrainView, 'id' | 'connectionId'>,
  active: boolean,
): number {
  const { value } = useLiveQuery(
    active ? () => api().invoke('bot:get', connectionId) : null,
    (refetch) => {
      const offs = [
        api().on('bot:changed', refetch),
        api().on('brain:changed', (e) => e.brainId === id && refetch()),
      ];
      return () => offs.forEach((off) => off());
    },
    [id, connectionId, active],
    { throttleMs: THROTTLE_MS },
  );
  return (value && keeperOpen(value, id)?.proposals) || 0;
}
