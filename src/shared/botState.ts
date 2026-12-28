import type { BotKind } from './bots';
import type { BotCard, BotHold, BotsView } from './botView';

/** The one state a bot has on this computer, as every screen says it. */
export type BotState =
  | 'cannot'
  | 'elsewhere'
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
 * Whether Shellie switched this bot off here, with the project's others. Not the Security auditor: what the others fail
 * on, as a refused token, it does without.
 */
export const switchedOff = (v: BotsView, card: BotCard): boolean =>
  v.off !== null && card.bot.kind !== 'auditor';

/**
 * The first that is true, in the order of `BotState`. A page this Shellie cannot run has no card, only its line in
 * `BotsView.broken`. A pause is no state: a page says it once, on top.
 */
export function botState(
  v: BotsView,
  card: BotCard | BotsView['broken'][number],
): BotState {
  if (!('bot' in card)) return 'cannot';
  if (card.state === 'elsewhere') return 'elsewhere';
  const offHere = v.settings.off.includes(card.bot.id);
  // A bot the person said no to here does not ask for its OK until it is turned on again.
  if (!card.allowed && !offHere) return 'needs-ok';
  if (offHere) return 'off-here';
  if (!v.settings.enabled || switchedOff(v, card)) return 'all-off';
  if (needsPerson(card.hold)) return 'no-agent';
  return card.bot.shadow ? 'practising' : 'live';
}

export const STATE_WORDS: Record<BotState, { name: string; says: string }> = {
  cannot: { name: 'Can’t run', says: 'This Shellie cannot run it.' },
  elsewhere: {
    name: 'Not here',
    says: 'It runs on one computer only, and that is not this one.',
  },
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

/** Where the Security auditor's words are its own: it posts nothing, and no other computer runs it. */
const AUDITOR_WORDS: Partial<typeof STATE_WORDS> = {
  'off-here': {
    name: 'Off here',
    says: 'It does nothing until you turn it on again. No other computer runs it.',
  },
  live: {
    name: 'On here',
    says: 'It works on its schedule and shows what it finds only here.',
  },
};
/** The words for a bot's state here. */
export const stateWords = (
  state: BotState,
  kind?: BotKind,
): { name: string; says: string } =>
  (kind === 'auditor' ? AUDITOR_WORDS[state] : undefined) ?? STATE_WORDS[state];
