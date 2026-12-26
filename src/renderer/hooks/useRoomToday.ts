import {
  type AgentChoice,
  agentsFor,
  type RoomToday,
} from '../../shared/roomToday';
import type { DefaultTerminals } from '../../shared/terminals';
import { api } from '../api';
import { useStore } from '../store';
import { useLiveQuery } from './useLiveQuery';

/** What each agent has left today, kept up to date; null until read, and when it could not be. */
export function useRoomToday(): RoomToday | null {
  const share = useStore((s) => s.settings?.shareTasks === true);
  const order = useStore((s) => s.settings?.taskOrder);
  return useLiveQuery(
    () => api().invoke('agents:room'),
    (refetch) => api().on('budget:changed', refetch),
    [share, JSON.stringify(order ?? null)],
  ).value;
}

/** What Start would do now; null until that is known. */
export function useStartChoice(): {
  room: RoomToday;
  ticked: DefaultTerminals;
  choice: AgentChoice;
} | null {
  const room = useRoomToday();
  const ticked = useStore((s) => s.settings?.defaultTerminals);
  return room && ticked
    ? { room, ticked, choice: agentsFor(room, ticked) }
    : null;
}
