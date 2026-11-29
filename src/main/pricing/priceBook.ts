import type { OwnPrice, Rate } from '../../shared/usage';
import { OFFICIAL_USD_TO_EUR } from '../../shared/usage';
import { normalizeModel } from './RateTable';
import { OFFICIAL_RATES } from './officialRates';

/** A price the person set for a model without an official rate, as a rate: standard speed, one tier. */
export function ownRate(p: OwnPrice): Rate {
  return {
    id: `own:${p.model}`,
    label: `${p.model} (yours)`,
    match: [p.model],
    minInputTokens: 0,
    fast: false,
    inputPerM: p.inputPerM,
    cachedInputPerM: p.cachedInputPerM,
    cacheWritePerM: p.cacheWritePerM,
    ...(p.cacheWrite1hPerM !== undefined
      ? { cacheWrite1hPerM: p.cacheWrite1hPerM }
      : {}),
    outputPerM: p.outputPerM,
  };
}

type Change = { rates: boolean; usdToEur: boolean };

/**
 * The prices every cost store reads: the official rates, then the person's own prices (an official rate wins for a
 * model it knows: `selectRate` takes the first match), and the dollar-to-euro rate. Main sets it from the settings.
 */
function makePriceBook() {
  let own: OwnPrice[] = [];
  let rates: Rate[] = OFFICIAL_RATES;
  let eur = OFFICIAL_USD_TO_EUR;
  const listeners = new Set<(c: Change) => void>();
  return {
    rates: (): Rate[] => rates,
    usdToEur: (): number => eur,
    set(next: { own: OwnPrice[]; usdToEur: number }): Change {
      const change = {
        rates: JSON.stringify(next.own) !== JSON.stringify(own),
        usdToEur: next.usdToEur !== eur,
      };
      own = next.own;
      eur = next.usdToEur;
      rates = own.length
        ? [...OFFICIAL_RATES, ...own.map(ownRate)]
        : OFFICIAL_RATES;
      if (change.rates || change.usdToEur) for (const l of listeners) l(change);
      return change;
    },
    onChange(l: (c: Change) => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export const priceBook = makePriceBook();

/**
 * The official rate of the same family as a model without one ("claude-fable-5-2" → the newest "claude-fable-5…"),
 * for the "Same as …" shortcut; null when no official model shares its name without the last version part.
 */
export function nearestOfficial(model: string): Rate | null {
  const id = normalizeModel(model);
  const base = id.replace(/-[^-]+$/, '');
  if (base === id || !base.includes('-')) return null;
  const family = OFFICIAL_RATES.filter(
    (r) =>
      !r.fast &&
      r.minInputTokens === 0 &&
      r.match.some((m) => {
        const n = normalizeModel(m);
        return n === base || n.startsWith(`${base}-`);
      }),
  );
  const newest = (r: Rate) => r.match.map(normalizeModel).sort().at(-1) ?? '';
  return family.sort((a, b) => newest(b).localeCompare(newest(a)))[0] ?? null;
}
