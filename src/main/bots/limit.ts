import type { BudgetTokens } from '../../shared/budget';
import type { DreamLimit, DreamUsage } from '../../shared/dreams';
import type { OpenCodeReader } from '../budget/openCode';
import { dayWindow, overLimit, priceDreamEur } from '../dreams/limit';
import { botTitlePrefix } from './opencodeBot';

type Reader = Pick<OpenCodeReader, 'dreamTokens'>;
type Price = (model: string, t: BudgetTokens) => number | null;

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
  /**
   * What the project's Claude Code runs used between two moments. OpenCode's use is read from OpenCode's own
   * database; Claude Code's is what each run reported when it ended.
   */
  claudeUsed?: (
    project: string,
    since: number,
    until: number,
  ) => { tokens: number; eur: number | null };
  /** The project's limit; null when bots are not set up for it. */
  limit: (project: string) => DreamLimit | null;
  now: () => number;
}) {
  const price = deps.priceEur ?? priceDreamEur;
  const between = (project: string, since: number, until: number) => {
    const o = botUsage(deps.reader, price, project, since, until);
    const c = deps.claudeUsed?.(project, since, until);
    return c
      ? {
          tokens: o.tokens + c.tokens,
          eur: o.eur === null || c.eur === null ? null : o.eur + c.eur,
        }
      : o;
  };
  const usage = (project: string): DreamUsage => {
    const w = dayWindow(deps.now());
    return { day: w.day, ...between(project, w.since, w.until) };
  };
  return {
    usage,
    /** False when the day's limit is reached, and when there is no limit to go by. */
    hasRoom(project: string): boolean {
      const limit = deps.limit(project);
      return limit !== null && !overLimit(limit, usage(project));
    },
    /** What one run used: only one bot runs at a time, so the bot sessions of its minutes are its own. */
    between,
  };
}
export type BotLimitChecks = ReturnType<typeof botLimit>;
