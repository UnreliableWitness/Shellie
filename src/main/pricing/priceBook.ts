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

/**
 * What a `set` changed: whether the rates or the euro rate did, the (normalized) models whose own price was added,
 * changed or removed (their records are priced again), and the euro rate before.
 */
type PriceChange = {
  rates: boolean;
  usdToEur: boolean;
  models: string[];
  fromEur: number;
};
type Change = PriceChange;

/**
 * The prices every cost store reads: the official rates, then the person's own prices (an official rate wins for a
 * model it knows: `selectRate` takes the highest tier that fits, and among equal tiers the first), and the
 * dollar-to-euro rate. Main sets it from the settings.
 */
function makePriceBook() {
  let own: OwnPrice[] = [];
  let rates: Rate[] = OFFICIAL_RATES;
  let eur = OFFICIAL_USD_TO_EUR;
  const listeners = new Set<(c: Change) => void>();
  const key = (p: OwnPrice) => JSON.stringify(p);
  return {
    rates: (): Rate[] => rates,
    usdToEur: (): number => eur,
    set(next: { own: OwnPrice[]; usdToEur: number }): Change {
      const before = new Map(own.map((p) => [normalizeModel(p.model), key(p)]));
      const after = new Map(
        next.own.map((p) => [normalizeModel(p.model), key(p)]),
      );
      const models = [...new Set([...before.keys(), ...after.keys()])].filter(
        (m) => before.get(m) !== after.get(m),
      );
      const change: Change = {
        rates: models.length > 0,
        usdToEur: next.usdToEur !== eur,
        models,
        fromEur: eur,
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
 * The official rate of the same family as a model without one ("claude-fable-5-9" → the newest "claude-fable-5…"),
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
  // The newest version of the family: compared with numbers as numbers ("5-10" after "5-9").
  return (
    family.sort((a, b) =>
      newest(b).localeCompare(newest(a), 'en', { numeric: true }),
    )[0] ?? null
  );
}

/** The own prices without those for a model the official rates know: there the official rate applies, so the own one only misleads. */
export const withoutCovered = (own: OwnPrice[]): OwnPrice[] =>
  own.filter(
    (p) =>
      !OFFICIAL_RATES.some((r) =>
        r.match.some((m) => normalizeModel(m) === normalizeModel(p.model)),
      ),
  );
