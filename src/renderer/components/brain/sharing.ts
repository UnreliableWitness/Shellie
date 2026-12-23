import type { BrainSharing, BrainView } from '../../../shared/brain';
import {
  isFolderHome,
  teamsStatus,
  type TeamsStatus,
} from '../../../shared/brainShare';

export { orgName } from '../../../shared/brainShare';

/** On a member's machine, the keeper's name: the brain-wide automatic jobs run there, not here. */
export function keeperElsewhere(brain: BrainView): string | null {
  return brain.keeper && !brain.keeper.me ? brain.keeper.name : null;
}

/** Whether a refresh can be asked for here: a Confluence wiki is read by the keeper's computer alone. */
export const refreshesWiki = (brain: BrainView): boolean =>
  brain.wiki !== null ||
  (brain.confluence !== null && keeperElsewhere(brain) === null);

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

/** What taking something out of a shared brain cannot undo; null for a local one. */
export const sharedWarning = (sharing: BrainSharing | null): string | null =>
  !sharing
    ? null
    : isFolderHome(sharing)
      ? "This brain is shared. Files already sent stay in the Teams folder and in SharePoint's history; a real secret that got out must be changed."
      : 'This brain is shared. The server keeps what was already sent in its history; a real secret that got out must be changed.';
