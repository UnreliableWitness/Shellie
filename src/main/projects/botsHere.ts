import {
  botModelOf,
  botsOf,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import { needsPerson } from '../../shared/botState';
import type { BotCard } from '../../shared/botView';
import { stateOf } from '../bots/botHandlers';
import { botHere, type BotHere } from './projectReport';

/**
 * How each of a brain's bots stands on this computer, by id, for the project report's bots line: its card's state
 * (`stateOf`), whether it needs an agent here (no model, or one `holdOf` holds it for), and whether they are paused
 * here. Bots with no page are absent.
 */
export async function botsHere(
  all: BotsAll,
  connectionId: string,
  pages: () => Promise<{ bots: BotPage[] }>,
  /** What holds a bot while the others may run, as the scheduler has it; null for nothing. */
  holdOf: (bot: BotPage) => BotCard['hold'],
): Promise<Record<string, BotHere>> {
  const s = botsOf(all, connectionId);
  const { bots } = await pages();
  return Object.fromEntries(
    bots.map((b) => {
      const here = botHere(
        stateOf(s, b),
        botModelOf(s, b.id) === null || needsPerson(holdOf(b)),
      );
      // Paused on this computer: set up, but it does not run now.
      return [b.id, here === 'on' && s.paused ? 'paused' : here];
    }),
  );
}
