import { usedOf, type DayLimit, type Used } from '../../../shared/dayLimit';
import { eur } from '../../format';
import { spacedNumber } from '../../../shared/text';

/** An amount in a limit's unit: "€1.50", "500 000 tokens". */
export const amount = (kind: DayLimit['kind'], n: number): string =>
  kind === 'eur' ? eur(n) : `${spacedNumber(Math.round(n))} tokens`;

/** "€0.40 of €1.50", "41 200 of 500 000 tokens". */
export function usedOfLimit(limit: DayLimit, used: Used): string {
  const of = amount(limit.kind, limit.perDay);
  if (limit.kind === 'eur')
    return used.eur === null
      ? `use without a price, of ${of}`
      : `${eur(used.eur)} of ${of}`;
  return `${spacedNumber(used.tokens)} of ${of}`;
}

/** How much of the limit is used, 0 to 1; 1 as well when its euros cannot be counted. */
export const shareOf = (limit: DayLimit, used: Used): number =>
  Math.min(1, usedOf(limit, used) / limit.perDay);

/** What a brain's health says was used today. */
export const healthUsed = (h: {
  tokensToday: number;
  costEurToday: number;
  unpricedToday?: true;
}): Used => ({
  tokens: h.tokensToday,
  eur: h.unpricedToday ? null : h.costEurToday,
});

/** "€0.04", or the tokens when they have no known price. */
export const usedAlone = (u: Used): string =>
  u.eur === null ? amount('tokens', u.tokens) : eur(u.eur);
