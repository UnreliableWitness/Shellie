import type { BrainView } from '../../../../shared/brain';
import { useBotsState } from '../../bots/useBots';
import { keeperOpen } from '../sources/sourcesModel';

const NONE = { proposals: 0, questions: 0 };

/**
 * How many changes and questions of the Brain keeper nobody answered, as Sources counts them; 0 until it is known.
 * From the one view of the project's bots the navigation shows too, so a change asks `bot:get` once for both.
 */
export function useKeeperWaiting(
  { id, connectionId }: Pick<BrainView, 'id' | 'connectionId'>,
  active: boolean,
): { proposals: number; questions: number } {
  const { view } = useBotsState(active ? connectionId : undefined);
  return (active && view && keeperOpen(view, id)) || NONE;
}
