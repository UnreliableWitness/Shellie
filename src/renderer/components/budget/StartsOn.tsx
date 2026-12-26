import { AGENTS } from '../../../shared/agents';
import {
  type AgentChoice,
  movedTarget,
  noRoomWords,
  whyMoved,
} from '../../../shared/roomToday';

/** Why a new task starts on another agent, or that none has room; nothing while it starts as the person chose. */
export function StartsOn({
  choice,
}: {
  choice: Pick<AgentChoice, 'moved' | 'noRoom'> | null;
}) {
  if (choice?.moved)
    return (
      <p className="muted small starts-on">
        New tasks start on {movedTarget(choice.moved)}: {whyMoved(choice.moved)}
        .
      </p>
    );
  if (choice?.noRoom)
    return (
      <p className="text-warn small starts-on">{noRoomWords(choice.noRoom)}</p>
    );
  return null;
}

/** What the Start button says. */
export const startLabel = (choice: AgentChoice | null | undefined): string =>
  choice?.moved ? `Start on ${AGENTS[choice.moved.to].tab}` : 'Start';
