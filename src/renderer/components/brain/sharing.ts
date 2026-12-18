import type { BrainView } from '../../../shared/brain';
import { teamsStatus, type TeamsStatus } from '../../../shared/brainShare';

export { orgName } from '../../../shared/brainShare';

/** On a member's machine, the keeper's name: the brain-wide automatic jobs run there, not here. */
export function keeperElsewhere(brain: BrainView): string | null {
  return brain.keeper && !brain.keeper.me ? brain.keeper.name : null;
}

/** What a brain in a Teams folder says now (`teamsStatus`); null for any other brain. */
export const teamsStatusOf = (
  brain: BrainView,
  now: Date,
): TeamsStatus | null =>
  brain.sharing &&
  teamsStatus(brain.sharing, {
    now,
    archived: brain.archived,
    people: brain.keeper ? [brain.keeper, ...brain.keeper.members] : [],
  });

export const SHARED_WARNING =
  'This brain is shared. The server keeps what was already sent in its history; a real secret that got out must be changed.';
