import type { Thing } from '../components/ui/ThingTile';
import type { NeedKind } from './needsYou';

const THING: Partial<Record<NeedKind, Thing>> = {
  review: 'review',
  dream: 'dream',
  answer: 'answer',
  bot: 'bots',
  limit: 'cost',
  brain: 'brain',
  conflict: 'brain',
  proposal: 'brain',
  structure: 'brain',
  links: 'brain',
  service: 'brain',
};

/** The tile of a Needs you line: the thing it is about, else an alert. */
export const thingOfNeed = (kind: NeedKind): Thing => THING[kind] ?? 'alert';
