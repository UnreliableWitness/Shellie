import {
  isAsking,
  wouldAsk,
  type ImplementResult,
  type NotBuilt,
} from './botImplement';
import type { BotTarget } from './botTracker';

/**
 * A person starts a bot on an item themselves, from the sprint. Such a start is a wish: it waits in line before what
 * the bots found, is kept over a restart, and tells its row afterwards how it went.
 */
export type BotWish = BotTarget & {
  id: string;
  botId: string;
  /** The bot's name when it was asked. */
  bot: string;
  title: string;
  /** ISO: when it was asked. */
  at: string;
  /** The bot practised when it was asked: it is not run for real on that word. */
  practising: boolean;
  /** The mark of its claims on the item (`tagOps`), known before the first is written: this computer knows its own. */
  claim: string;
  /** It had its turn, or cannot have it any more: why (null when it went well), and the run it had. */
  ended?: { at: string; why: string | null; runId: string | null };
};

/** The bots a person can start on an item. */
export const STARTABLE = ['implementer', 'triage'] as const;
export type StartableKind = (typeof STARTABLE)[number];

/** A bot in the start menu of an item. */
export type StartableBot = {
  botId: string;
  name: string;
  kind: StartableKind;
  practising: boolean;
  /** Why it cannot be started now; null when it can, or when that was not asked. */
  why: string | null;
};

/** What a bot does with an item that has no task here, for the row of that item. */
export type BotOnItem = BotTarget & {
  project: string;
  botId: string;
  bot: string;
  /** `yours`: something waits for the person. */
  state: 'waits' | 'busy' | 'yours' | 'done' | 'failed';
  /** After the bot's name: "checks it". */
  does: string;
  why: string | null;
  /** The page a click opens; null while there is none. */
  runId: string | null;
  /** What a person can do about the line itself: leave the queue, or put away how it ended. */
  off: 'queue' | 'row' | null;
};

/** Why a start ended that the person stopped. */
export const YOU_STOPPED = 'You stopped it.';

/** "Implementer (practising)". */
export const startName = (b: Pick<StartableBot, 'name' | 'practising'>) =>
  b.practising ? `${b.name} (practising)` : b.name;

/** 1st, 2nd, 3rd, 11th. */
export function nth(n: number): string {
  const [ones, tens] = [n % 10, n % 100];
  const end =
    tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][ones] ?? 'th');
  return `${n}${end}`;
}

/** Where a start stands in line, 1 for the one that goes next. */
export const lineWords = (place: number): string =>
  `waits, ${place === 1 ? 'next' : nth(place)} in line`;

/** Why no build can start now, for the menu and the line; `turn` is no reason, the start then waits. */
export function noBuildWords({ why, says }: NotBuilt): string {
  switch (why) {
    case 'ok':
      return 'It needs your OK for building first. Give it on the bot’s page.';
    case 'agent':
      return says ?? 'It has no model that can build. Choose one on its page.';
    case 'limit':
      return 'Its tokens for building are used up for today.';
    case 'day':
      return 'It practised a build today.';
    case 'turn':
      return 'This computer builds one item at a time, and another build goes on.';
    case 'other':
      return says ?? 'It cannot build now.';
  }
}

type Said = Pick<BotOnItem, 'state' | 'does' | 'why'>;

/** How a check of the Implementer came out, as its item's row says it. */
export function checkSaid(run: {
  outcome: string;
  implement?: ImplementResult;
}): Said | null {
  const said = run.implement;
  if (!said) return null;
  if (wouldAsk(run))
    return {
      state: 'yours',
      does: 'has questions',
      why: 'It practises, so they are not on the item. Read them, and post them if they are right.',
    };
  if (isAsking(said))
    return {
      state: 'yours',
      does: 'asked something',
      why: 'Its question is on the item. It reads the reply by itself.',
    };
  switch (said.result) {
    case 'clear':
      return {
        state: 'done',
        does: 'found it clear',
        why: said.notBuilt
          ? `It is not built. ${noBuildWords(said.notBuilt)}`
          : 'It is built when its turn comes.',
      };
    case 'feature':
      return {
        state: 'failed',
        does: 'leaves it to you',
        why: 'It asks for something new.',
      };
    case 'gave-up':
      return {
        state: 'failed',
        does: 'leaves it to you',
        why: 'It asked three times without a clear answer.',
      };
    default:
      return {
        state: 'failed',
        does: 'leaves it to you',
        why: 'A comment says that a person does this, or that it can be closed.',
      };
  }
}
