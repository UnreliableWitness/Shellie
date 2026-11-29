import type { CostRecord } from '../../shared/ledger';
import type { UnpricedModel } from '../../shared/usage';

/** The models the ledger holds requests of without a price, with how many, per tool; most first. */
export function unpricedModels(records: Iterable<CostRecord>): UnpricedModel[] {
  const by = new Map<string, UnpricedModel>();
  for (const r of records) {
    if (r.costEur !== null) continue;
    const key = `${r.tool}\u0000${r.model}`;
    const m = by.get(key) ?? { model: r.model, tool: r.tool, requests: 0 };
    m.requests++;
    by.set(key, m);
  }
  return [...by.values()].sort(
    (a, b) => b.requests - a.requests || a.model.localeCompare(b.model),
  );
}
