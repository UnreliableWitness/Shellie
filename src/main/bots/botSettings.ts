import {
  auditLimitOf,
  botModelOf,
  runsOn,
  waitingForTick,
  type BotPage,
  type BotsSettings,
} from '../../shared/bots';
import type { BotCardState } from '../../shared/botView';
import { botModelPriced } from './limit';

/** A bot's card state on this computer; the project report counts its bots by it too. */
export const stateOf = (
  s: BotsSettings,
  b: BotPage,
  installId: string,
): BotCardState =>
  !runsOn(b, installId)
    ? 'elsewhere'
    : !s.enabled
      ? 'not-on'
      : s.off.includes(b.id)
        ? 'off-here'
        : waitingForTick(s, [b]).length > 0
          ? 'needs-tick'
          : 'on';

/** Whether the limit that counts for the bot is in euros and this model has no price; without a bot, the project's. */
export const lacksPrice = (
  s: BotsSettings,
  bot: Pick<BotPage, 'id' | 'kind'> | null,
  model: string,
): boolean =>
  (bot?.kind === 'auditor' ? auditLimitOf(s, bot.id) : s.limit).kind ===
    'eur' && !botModelPriced(model);

/** Whether every bot that is on here has a model with a price, so its euros can be counted. */
export const pricedIn = (s: BotsSettings, botId: string): boolean => {
  const model = botModelOf(s, botId);
  return model !== null && botModelPriced(model);
};
export const allPriced = (
  s: BotsSettings,
  bots: BotPage[],
  installId: string,
): boolean =>
  bots
    // The project's limit does not hold the Security auditor.
    .filter((b) => b.kind !== 'auditor' && stateOf(s, b, installId) === 'on')
    .every((b) => {
      const model = botModelOf(s, b.id);
      return model !== null && botModelPriced(model);
    });
