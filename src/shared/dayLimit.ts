/** A daily limit in the unit it was typed in, and what was used of it. */

export type DayLimit = { kind: 'tokens' | 'eur'; perDay: number };

/** What was used: tokens, and euros while every model of them has a price. */
export type Used = { tokens: number; eur: number | null };

/** The euros when they were set, else the tokens: what an older Shellie, which knows no euros here, goes by. */
export const dayLimit = (
  tokens: number,
  eur: number | null | undefined,
): DayLimit =>
  eur ? { kind: 'eur', perDay: eur } : { kind: 'tokens', perDay: tokens };

/** What was used, in the limit's own unit. Euros nobody can count leave no room. */
export const usedOf = (limit: Pick<DayLimit, 'kind'>, used: Used): number =>
  limit.kind === 'tokens' ? used.tokens : (used.eur ?? Infinity);

export const addUsed = (a: Used, b: Used): Used => ({
  tokens: a.tokens + b.tokens,
  eur: a.eur === null || b.eur === null ? null : a.eur + b.eur,
});

/** A limit as it is sent to be saved; throws on anything else. */
export function readDayLimit(raw: unknown): DayLimit {
  const { kind, perDay } = (raw ?? {}) as Partial<DayLimit>;
  if (
    typeof perDay !== 'number' ||
    !Number.isFinite(perDay) ||
    perDay <= 0 ||
    (kind !== 'eur' && !(kind === 'tokens' && Number.isSafeInteger(perDay)))
  )
    throw new Error('Use an amount above zero.');
  return { kind, perDay };
}
