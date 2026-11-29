# Cost and time, step 1: prices

**Spec:** `docs/superpowers/specs/2026-11-29-cost-and-time-design.md`, "Prices".

1. `src/main/pricing/priceBook.ts`: `ownRate(p: OwnPrice): Rate`; `priceBook` with `rates(): Rate[]` (official
   first, own after), `usdToEur(): number`, `set({ own, usdToEur })` returning what changed, `onChange`. Settings
   gain `prices: { own: OwnPrice[]; usdToEur: number }` (default `[]`, 0.92); main sets the book on load and save.
2. `priceRecord(rates, model, fast, t, tierInput?, usdToEur = priceBook.usdToEur())`.
3. Ledger: rates from the book; reprices unpriced records whenever the book's rates changed (not only on the first
   pass); a new euro rate recomputes this month's `costEur` from `costUsd`.
4. Usage store: rates from the book; unpriced records are priced again on load and when the book changes; euros at
   the book's rate.
5. Budget: rates from the book; a change runs maintenance (reprices unpriced rows); a new euro rate scales this
   budget month's rows.
6. IPC `prices:unpriced` → `{ model, tool, requests }[]` from the ledger (all months).
7. Settings › AI cost › Prices (`components/PricesSection.tsx`): models without a price with fields, "Same as …"
   (nearest official model by dropping the last `-n`), "Free"; own prices marked "yours" with Remove; the euro rate.
   UsagePanel's unpriced line names the models and links to Prices (drops "A Shellie update will add them").
8. Change note.
