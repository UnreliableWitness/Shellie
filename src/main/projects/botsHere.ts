import { botsOf, type BotPage, type BotsAll } from '../../shared/bots';
import { stateOf } from '../bots/botHandlers';
import { botHere, type BotHere } from './projectReport';

/**
 * How each of a brain's bots stands on this computer, by id, for the project report's bots line: its card's state
 * (`stateOf`), whether the connection's bots' model was tested here, and whether they are paused here. Bots with
 * no page are absent.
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
    bots.map((b) => {
      const here = botHere(stateOf(s, b), tested);
      // Paused on this computer: set up, but it does not run now.
      return [b.id, here === 'on' && s.paused ? 'paused' : here];
    }),
  );
}
