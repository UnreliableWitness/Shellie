import type { BotsView } from '../../shared/botView';
import { sizeOf } from '../../shared/botTags';
import type { DreamView } from '../../shared/dreams';
import type { HomeItem } from '../../shared/home';
import type { OfferId } from '../../shared/usage';
import { plural } from '../format';
import type { Screen } from '../store';

/** One thing Shellie can do that the person has not used, said when it is of use. */
export type Offer = {
  id: OfferId | 'brain';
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
 * only opens the page: a brain is made there, dreaming asks for the person's tick, and a bot is added for the whole team.
 */
export function offerNow(o: {
  project: { id: string; name: string };
  /** Also one that is archived. */
  hasBrain: boolean;
  /** The project's brain when it is not shared yet. */
  toShare: string | null;
  /** The offer of a brain was answered for this project. */
  isBrainAnswered: boolean;
  answered: readonly OfferId[];
  /** Tasks of the project that are finished. */
  finished: number;
  /** The person's items in the current sprint that nobody started. */
  items: Pick<HomeItem, 'tags' | 'originalEstimate'>[];
  dreams: DreamView | null;
  bots: BotsView | null;
}): Offer | null {
  const { dreams, bots, project } = o;
  if (!o.hasBrain && !o.isBrainAnswered)
    return {
      id: 'brain',
      title: `${project.name} has no brain yet`,
      text: 'Every task reads the brain of its project, and every finished task adds to it.',
      act: 'Create brain',
      to: { kind: 'brain-new', from: 'settings', connectionId: project.id },
    };
  if (!o.answered.includes('colleague') && o.finished > 0 && o.toShare !== null)
    return {
      id: 'colleague',
      title: 'Work with colleagues?',
      text: 'They can use the same brain: what your tasks teach it helps theirs.',
      act: 'Share the brain',
      to: { kind: 'brain', brainId: o.toShare, focus: 'home', share: true },
    };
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
