import { botsOf, type BotPage, type BotsAll } from '../../shared/bots';
import { stateOf } from '../bots/botHandlers';
import { botHere, type BotHere } from './projectReport';

/**
 * How each of a brain's bots stands on this computer, by id, for the project report's bots line: its card's state
 * (`stateOf`) and whether the connection's bots' model was tested here. Bots with no page are absent.
 */
export async function botsHere(
  all: BotsAll,
  connectionId: string,
  pages: () => Promise<{ bots: BotPage[] }>,
): Promise<Record<string, BotHere>> {
  const s = botsOf(all, connectionId);
  const { bots } = await pages();
  const tested = s.model !== null && s.testedModel === s.model;
  return Object.fromEntries(
    bots.map((b) => [b.id, botHere(stateOf(s, b), tested)]),
  );
}
