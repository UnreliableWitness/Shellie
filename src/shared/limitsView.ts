import type { DayLimit, Used } from './dayLimit';

/** What a daily limit holds, and how it is saved. */
export type LimitOf =
  | { of: 'brain'; brainId: string }
  | { of: 'bots'; project: string }
  | { of: 'bot'; project: string; bot: string }
  | { of: 'builds'; project: string; bot: string }
  | { of: 'computer' };

export type LimitRow = {
  what: LimitOf;
  name: string;
  /** `none` only for a project's bots (they take all work) and for one bot (it has no limit of its own). */
  limit: { kind: 'none' } | DayLimit;
  /** Of a limit that is always there: what it is when a person sets none, and whether they set one. */
  usual?: { limit: DayLimit; isSet: boolean };
  /** What counts against it today, as the limit itself counts. */
  used: Used;
  /** The average price of a token of the same work over four weeks; null without use, or without a price. */
  eurPerToken: number | null;
  /** Whether it can be typed in euros: every model it holds has a price. */
  euros: boolean;
};

/** A limit in the other unit, at the row's own price; null when that is not known. */
export function inUnit(
  limit: DayLimit,
  unit: DayLimit['kind'],
  eurPerToken: number | null,
): number | null {
  if (limit.kind === unit) return limit.perDay;
  if (!eurPerToken) return null;
  return unit === 'eur'
    ? limit.perDay * eurPerToken
    : limit.perDay / eurPerToken;
}
