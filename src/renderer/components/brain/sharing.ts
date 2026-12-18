import type { BrainView } from '../../../shared/brain';

export { orgName } from '../../../shared/brainShare';

/** On a member's machine, the keeper's name: the brain-wide automatic jobs run there, not here. */
export function keeperElsewhere(brain: BrainView): string | null {
  return brain.keeper && !brain.keeper.me ? brain.keeper.name : null;
}

export const SHARED_WARNING =
  'This brain is shared. The server keeps what was already sent in its history; a real secret that got out must be changed.';
