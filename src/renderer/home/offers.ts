import type { BotsView } from '../../shared/botView';
import { sizeOf } from '../../shared/botTags';
import type { DreamView } from '../../shared/dreams';
import type { HomeItem } from '../../shared/home';
import type { OfferId } from '../../shared/usage';
import { plural } from '../format';
import type { Screen } from '../store';

/** One thing Shellie can do that the person has not used, said when it is of use. */
export type Offer = {
  id: OfferId;
  title: string;
  text: string;
  act: string;
  to: Screen;
};

/** No size: none from a bot and no estimate from a person. */
const unsized = (i: Pick<HomeItem, 'tags' | 'originalEstimate'>) =>
  sizeOf(i.tags) === null && i.originalEstimate === null;

/**
 * The offer Home shows for the active project, or null: the first that fits and was not answered before. A button
 * only opens the page: dreaming asks for the person's tick there, and a bot is added for the whole team.
 */
export function offerNow(o: {
  answered: readonly OfferId[];
  /** Tasks of the project that are finished. */
  finished: number;
  /** The person's items in the current sprint that nobody started. */
  items: Pick<HomeItem, 'tags' | 'originalEstimate'>[];
  dreams: DreamView | null;
  bots: BotsView | null;
}): Offer | null {
  const { dreams, bots } = o;
  if (
    !o.answered.includes('dreaming') &&
    o.finished > 0 &&
    // Its brain is here, and nobody set dreaming up or dreamt before.
    dreams?.with &&
    !dreams.settings.enabled &&
    dreams.switchedOff === null &&
    dreams.running === null &&
    dreams.journal.length === 0
  )
    return {
      id: 'dreaming',
      title:
        o.finished === 1
          ? 'Your first task is finished'
          : `${o.finished} tasks are finished`,
      text: 'Shellie can look back at finished work and suggest improvements. You say yes or no to each one.',
      act: 'Set up dreaming',
      to: { kind: 'dream-setup' },
    };
  const n = o.items.filter(unsized).length;
  if (
    !o.answered.includes('triage') &&
    n > 0 &&
    // The project has a brain and no Triage bot.
    bots?.addable.includes('triage')
  )
    return {
      id: 'triage',
      title: `${plural(n, 'item')} of yours in this sprint ${n === 1 ? 'has' : 'have'} no size`,
      text: 'The Triage bot can propose a size for new items. It practises first: nothing is posted until you say so.',
      act: 'Open Bots',
      to: { kind: 'bots' },
    };
  return null;
}
