import {
  botModelOf,
  botsOf,
  goesOffWithOthers,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import { needsPerson } from '../../shared/botState';
import type { BotCard } from '../../shared/botView';
import { stateOf } from '../bots/botSettings';
import { botHere, type BotHere } from './projectReport';

/**
 * How each of a brain's bots stands on this computer, by id, for the project report's bots line: its card's state
 * (`stateOf`), whether it needs the person before it runs (no agent, one that holds it, or Shellie switched the bots
 * off, which leaves the Security auditor on), and whether they are paused here. Bots with no page are absent.
 */
export async function botsHere(
  all: BotsAll,
  connectionId: string,
  pages: () => Promise<{ bots: BotPage[] }>,
  now: {
    /** This computer: the Security auditor runs on one only. */
    installId: string;
    /** Why Shellie switched all the project's bots off here; null when it did not. */
    off: string | null;
    /** What holds a bot while the others may run, as the scheduler has it; null for nothing. */
    holdOf: (bot: BotPage) => BotCard['hold'];
  },
): Promise<Record<string, BotHere>> {
  const s = botsOf(all, connectionId);
  const { bots } = await pages();
  return Object.fromEntries(
    bots.map((b) => {
      const here = botHere(
        stateOf(s, b, now.installId),
        (now.off !== null && goesOffWithOthers(b)) ||
          botModelOf(s, b.id) === null ||
          needsPerson(now.holdOf(b)),
      );
      // Paused on this computer: set up, but it does not run now.
      return [b.id, here === 'on' && s.paused ? 'paused' : here];
    }),
  );
}
