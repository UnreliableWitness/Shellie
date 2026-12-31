import {
  addUsed,
  usedOf,
  type DayLimit,
  type Used,
} from '../../shared/dayLimit';
import type { DreamLimit, DreamUsage } from '../../shared/dreams';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import {
  botAgentOf,
  claudeModelOf,
  codexModelOf,
  type BotAgent,
} from '../../shared/bots';
import { dayWindow, hasPrice, overLimit } from '../dreams/limit';
import {
  eurOf,
  priceEur as defaultPrice,
  type PriceEur,
} from '../pricing/requests';
import { botTitlePrefix } from './opencodeBot';

type Reader = Pick<OpenCodeAsk, 'dreamTokens'>;

const IS_PRICED: Record<BotAgent, (model: string) => boolean> = {
  // Its three families are all priced.
  claude: (model) => claudeModelOf(model) !== null,
  opencode: hasPrice,
  codex: (model) => hasPrice(codexModelOf(model) ?? model),
};
/** Whether a run with the model can be counted in euros. */
export const botModelPriced = (model: string): boolean =>
  IS_PRICED[botAgentOf(model)](model);

/** What the sessions with the title used between two moments, priced the way the ledger prices a record. */
async function botUsage(
  reader: Reader,
  priceEur: PriceEur,
  titlePrefix: string,
  since: number,
  until: number,
): Promise<{ tokens: number; eur: number | null }> {
  const { tokens, requests } = await reader.dreamTokens(
    since,
    until,
    titlePrefix,
  );
  return { tokens, eur: eurOf(requests, priceEur) };
}

/**
 * The daily limit of a project's bots on this computer. Their sessions carry their own title, so this counts bots
 * only: dreaming keeps its own limit and neither eats the other's.
 */
export function botLimit(deps: {
  reader: Reader;
  priceEur?: PriceEur;
  /** What the project's runs reported themselves on a day (OpenCode's do not: their use is read from its database). */
  reported?: (
    project: string,
    day: string,
  ) => { tokens: number; eur: number | null };
  /** The project's limit; null when bots are not set up for it. */
  limit: (project: string) => DreamLimit | null;
  /** Every project this computer keeps bot settings for, and its limit over all of them. */
  computer?: { projects: () => string[]; limit: () => DayLimit };
  now: () => number;
}) {
  const price = deps.priceEur ?? defaultPrice;
  const between = (
    project: string,
    since: number,
    until: number,
    /** `auditTitlePrefix` for the Security auditor's: nothing else here counts them. */
    prefixOf: (project: string) => string = botTitlePrefix,
  ) => botUsage(deps.reader, price, prefixOf(project), since, until);
  const usage = async (project: string): Promise<DreamUsage> => {
    const w = dayWindow(deps.now());
    const o = await between(project, w.since, w.until);
    const c = deps.reported?.(project, w.day);
    return {
      day: w.day,
      tokens: o.tokens + (c?.tokens ?? 0),
      // Euros nobody can count are unknown for the whole day, and a euro limit then leaves no room.
      eur:
        o.eur === null || (c && c.eur === null) ? null : o.eur + (c?.eur ?? 0),
    };
  };
  /** What the bots of all projects used today on this computer. */
  const computerUsage = async (): Promise<Used> =>
    (
      await Promise.all((deps.computer?.projects() ?? []).map(usage))
    ).reduce<Used>(addUsed, { tokens: 0, eur: 0 });
  return {
    usage,
    computerUsage,
    /** False when the day's limit is reached, and when there is no limit to go by. */
    async hasRoom(project: string): Promise<boolean> {
      if (deps.limit(project) === null) return false;
      const used = await usage(project);
      // As it is set now: a person can lower it while the use is read.
      const limit = deps.limit(project);
      return limit !== null && !overLimit(limit, used);
    },
    /** False when this computer's limit for all projects is reached: every bot here stops for the day. */
    async computerHasRoom(): Promise<boolean> {
      if (!deps.computer) return true;
      const used = await computerUsage();
      const l = deps.computer.limit();
      return usedOf(l, used) < l.perDay;
    },
    /** What one run used: only one bot runs at a time, so the bot sessions of its minutes are its own. */
    between,
  };
}
