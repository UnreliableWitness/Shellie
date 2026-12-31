import type { BudgetTokens } from '../../shared/budget';
import { priceRecord } from '../ledger/price';
import { priceBook } from './priceBook';
import { normalizeModel, selectRate } from './RateTable';

/**
 * What one request used, or several of one model in the same price tier. Some models cost more per token when a
 * request is large, so the requests of a run are never added up before they are priced.
 */
export type Sized = {
  model: string;
  t: BudgetTokens;
  /** The input of one request, which picks its price. */
  size: number;
  /** It was asked for in the dearer, faster lane, which has prices of its own. */
  fast?: true;
};

export const sizeOf = (t: BudgetTokens): number =>
  t.inputTokens +
  t.cacheReadTokens +
  t.cacheWrite5mTokens +
  t.cacheWrite1hTokens;

const noTokens = (): BudgetTokens => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
});

export const KINDS = Object.keys(noTokens()) as (keyof BudgetTokens)[];

/** The model id without its provider (`anthropic/claude-sonnet-5-5` is priced as `claude-sonnet-5-5`), as the ledger prices a record. */
export const modelOf = (model: string) => model.slice(model.indexOf('/') + 1);

/** The ledger's price in EUR for a `provider/model`, from the same price book (the person's own prices included); null without a rate. */
export function priceEur(
  model: string,
  t: BudgetTokens,
  size = sizeOf(t),
  fast = false,
): number | null {
  return (
    priceRecord(priceBook.rates(), modelOf(model), fast, t, size)?.costEur ??
    null
  );
}

export type PriceEur = typeof priceEur;

/** All of them together in EUR; null when one has no price. */
export function eurOf(requests: Sized[], price: PriceEur = priceEur) {
  let eur: number | null = 0;
  for (const r of requests) {
    const p = price(r.model, r.t, r.size, r.fast);
    eur = eur === null || p === null ? null : eur + p;
  }
  return eur;
}

/** Adds requests up as far as their price allows: by model and price tier. */
export function byTier() {
  const rows = new Map<string, Sized>();
  return {
    add(model: string, t: BudgetTokens): void {
      const size = sizeOf(t);
      const from =
        selectRate(priceBook.rates(), modelOf(model), size, false)
          ?.minInputTokens ?? 0;
      const key = `${from}\n${model}`;
      let row = rows.get(key);
      if (!row) rows.set(key, (row = { model, t: noTokens(), size }));
      for (const k of KINDS) row.t[k] += t[k];
    },
    rows: (): Sized[] => [...rows.values()],
  };
}

const writesOf = (t: BudgetTokens) =>
  t.cacheWrite5mTokens + t.cacheWrite1hTokens;

/**
 * The requests of a run with what only its result tells: the messages can miss a part, mostly of the output. Nobody
 * says which request it was of, so it is spread evenly over those of its model. A model that no message named (a
 * small call Claude Code makes by itself) counts as small requests.
 */
export function withTold(
  requests: Sized[],
  told: Record<string, BudgetTokens>,
): Sized[] {
  // One model can have two names in a result, as with `[1m]` behind it.
  const byName = new Map<string, { model: string; t: BudgetTokens }>();
  for (const [model, t] of Object.entries(told)) {
    const name = normalizeModel(model);
    let sum = byName.get(name);
    if (!sum) byName.set(name, (sum = { model, t: noTokens() }));
    for (const k of KINDS) sum.t[k] += t[k];
  }
  const all = [...requests];
  for (const [name, { model, t }] of byName) {
    const own = requests.filter((r) => normalizeModel(r.model) === name);
    const known = noTokens();
    for (const r of own) for (const k of KINDS) known[k] += r.t[k];
    const rest = noTokens();
    for (const k of KINDS) rest[k] = Math.max(0, t[k] - known[k]);
    // A result may not say how long its cache writes are kept, and the messages do: together they are never more.
    const writes = Math.max(0, writesOf(t) - writesOf(known));
    rest.cacheWrite1hTokens = Math.min(rest.cacheWrite1hTokens, writes);
    rest.cacheWrite5mTokens = Math.min(
      rest.cacheWrite5mTokens,
      writes - rest.cacheWrite1hTokens,
    );
    if (KINDS.every((k) => rest[k] === 0)) continue;
    if (own.length === 0) {
      all.push({ model, t: rest, size: 0 });
      continue;
    }
    const share = noTokens();
    for (const k of KINDS) share[k] = rest[k] / own.length;
    for (const r of own) all.push({ ...r, t: share });
  }
  return all;
}
