import type { BotCard, BotHold, BotsView } from './botView';

/** The one state a bot has on this computer, as every screen says it. */
export type BotState =
  | 'cannot'
  | 'needs-ok'
  | 'off-here'
  | 'all-off'
  | 'no-agent'
  | 'practising'
  | 'live';

/** What holds a bot until the person does something about its agent; the other holds pass by themselves. */
const NEEDS_PERSON: readonly BotHold[] = [
  'no-model',
  'model-gone',
  'agent-off',
  'no-price',
];
export const needsPerson = (hold: BotCard['hold']): boolean =>
  hold !== null && NEEDS_PERSON.includes(hold.why);

/**
 * The first that is true, in the order of `BotState`. A page this Shellie cannot run has no card, only its line in
 * `BotsView.broken`. A pause is no state: a page says it once, on top.
 */
export function botState(
  v: BotsView,
  card: BotCard | BotsView['broken'][number],
): BotState {
  if (!('bot' in card)) return 'cannot';
  const offHere = v.settings.off.includes(card.bot.id);
  // A bot the person said no to here does not ask for its OK until it is turned on again.
  if (!card.allowed && !offHere) return 'needs-ok';
  if (offHere) return 'off-here';
  if (!v.settings.enabled || v.off !== null) return 'all-off';
  if (needsPerson(card.hold)) return 'no-agent';
  return card.bot.shadow ? 'practising' : 'live';
}

export const STATE_WORDS: Record<BotState, { name: string; says: string }> = {
  cannot: { name: 'Can’t run', says: 'This Shellie cannot run it.' },
  'needs-ok': {
    name: 'Needs your OK',
    says: 'It runs on this computer only after you allowed it.',
  },
  'off-here': {
    name: 'Off here',
    says: 'It does nothing on this computer. Your colleagues’ computers carry on.',
  },
  'all-off': {
    name: 'Bots are off here',
    says: 'This computer runs no bots now.',
  },
  'no-agent': {
    name: 'Choose an agent',
    says: 'It waits until it has a working agent on this computer.',
  },
  practising: {
    name: 'Practising',
    says: 'It does the real work and shows the result only here.',
  },
  live: {
    name: 'Live',
    says: 'It posts what it finds, for the whole team to see.',
  },
};
