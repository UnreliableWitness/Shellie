import type { BudgetTokens } from '../../shared/budget';
import type { DreamLimit, DreamUsage } from '../../shared/dreams';
import type { OpenCodeReader } from '../budget/openCode';
import { claudeModelOf } from '../../shared/bots';
import { dayWindow, hasPrice, overLimit, priceDreamEur } from '../dreams/limit';
import { botTitlePrefix } from './opencodeBot';

type Reader = Pick<OpenCodeReader, 'dreamTokens'>;
type Price = (model: string, t: BudgetTokens) => number | null;

/** Whether a run with the model can be counted in euros. Claude's three families are all priced. */
export const botModelPriced = (model: string): boolean =>
  claudeModelOf(model) !== null || hasPrice(model);

/** What the project's bot sessions used between two moments, priced the way the ledger prices a record. */
export function botUsage(
  reader: Reader,
  priceEur: Price,
  project: string,
  since: number,
  until: number,
): { tokens: number; eur: number | null } {
  const { tokens, byModel } = reader.dreamTokens(
    since,
    until,
    botTitlePrefix(project),
  );
  let eur: number | null = 0;
  for (const [model, t] of Object.entries(byModel)) {
    const p = priceEur(model, t);
    eur = eur === null || p === null ? null : eur + p;
  }
  return { tokens, eur };
}

/**
 * The daily limit of a project's bots on this computer. Their sessions carry their own title, so this counts bots
 * only: dreaming keeps its own limit and neither eats the other's.
 */
export function botLimit(deps: {
  reader: Reader;
  priceEur?: Price;
  /** What the project's runs reported themselves on a day (Claude Code's do; OpenCode's use is read from its database). */
  reported?: (
    project: string,
    day: string,
  ) => { tokens: number; eur: number | null };
  /** The project's limit; null when bots are not set up for it. */
  limit: (project: string) => DreamLimit | null;
  /** Every project this computer keeps bot settings for, and its limit over all of them (tokens a day). */
  computer?: { projects: () => string[]; perDay: () => number };
  now: () => number;
}) {
  const price = deps.priceEur ?? priceDreamEur;
  const between = (project: string, since: number, until: number) =>
    botUsage(deps.reader, price, project, since, until);
  const usage = (project: string): DreamUsage => {
    const w = dayWindow(deps.now());
    const o = between(project, w.since, w.until);
    const c = deps.reported?.(project, w.day);
    return {
      day: w.day,
      tokens: o.tokens + (c?.tokens ?? 0),
      // Euros nobody can count are unknown for the whole day, and a euro limit then leaves no room.
      eur:
        o.eur === null || (c && c.eur === null) ? null : o.eur + (c?.eur ?? 0),
    };
  };
  /** Today's bot tokens on this computer over all projects, and the limit for all of them. */
  const computerUsage = (): { tokens: number; perDay: number } => ({
    tokens: (deps.computer?.projects() ?? []).reduce(
      (n, p) => n + usage(p).tokens,
      0,
    ),
    perDay: deps.computer?.perDay() ?? Number.POSITIVE_INFINITY,
  });
  return {
    usage,
    computerUsage,
    /** False when the day's limit is reached, and when there is no limit to go by. */
    hasRoom(project: string): boolean {
      const limit = deps.limit(project);
      return limit !== null && !overLimit(limit, usage(project));
    },
    /** False when this computer's limit for all projects is reached: every bot here stops for the day. */
    computerHasRoom(): boolean {
      const c = computerUsage();
      return c.tokens < c.perDay;
    },
    /** What one run used: only one bot runs at a time, so the bot sessions of its minutes are its own. */
    between,
  };
}
export type BotLimitChecks = ReturnType<typeof botLimit>;
