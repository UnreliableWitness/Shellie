# Cost, step 1: prices you set, one price book, an editable euro rate

Date: 2026-11-29. Step 1 of `docs/superpowers/specs/2026-11-29-cost-and-time-design.md` (owner's approach 1,
mockups on the canvas's "Cost and time" page); plan `docs/superpowers/plans/2026-11-29-cost-step-1-prices.md`.

## What changed

- `src/main/pricing/priceBook.ts`: the prices every cost store reads: the official rates, then the person's own
  prices (`own:<model>`, label "<model> (yours)"; an official rate wins for a model it knows), and the
  dollar-to-euro rate. `set` reports what changed (rates, the models whose own price was added, changed or removed,
  the euro rate and the one before). `nearestOfficial` finds the newest official rate of a model's family.
- Settings `prices: { own, usdToEur }` (default none, 0.92); `SettingsStore` sets the book on load and every save.
- The **ledger**, the **usage store** and the **budget** price from the book:
  - a model that had no price gets one on the next pass; a corrected or removed own price prices that model's
    records again (removed: no price);
  - a new euro rate: the ledger recomputes this calendar month's euros from the dollars; the budget converts this
    budget month's rows by the rate's ratio; earlier months keep theirs there.
  - Main runs a budget pass and a fresh ledger pass on a change. The ledger announces `ledger:changed`.
- Home's figures, the task cost chips and the task CSV convert at the book's euro rate.
- `prices:unpriced`: the models the ledger holds requests of without a price, with `like` for "Same as …".
- **Settings › AI cost › Prices** (`components/PricesSection.tsx`): models without a price (requests, tool) with
  four fields and Save price, "Same as <family>", "Free (€0)"; own prices with Remove; "1 USD = … EUR" with Save
  rate (a comma is accepted). The invoice currency line points there.
- The task's AI usage names the models without a price with "Set prices" (no more "A Shellie update will add
  them"); the export card says cost goes to the cost server only when one is connected.

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2269), main and shared (3772) tests.
- A fresh review: its important findings fixed (a saved price could not be corrected or removed; Home, chips and
  the task CSV stayed at 0.92; the budget recomputed dollars on a euro change), and two quick saves, a comma, a
  fresh ledger pass.
- In the running app (scratch data, dark and light, 1440 and 900 px): Prices listed `claude-fable-5-2` (4,285
  requests, "Same as Claude Fable 5.1") and `big-pickle` (343, Free only); Free moved it to "(yours)"; 0.95 (typed
  "0,95") moved the Cost page by exactly 0.95/0.92 and 0.92 put every figure back. That check found Remove not
  showing the model again until Settings was reopened (the list reloaded before the ledger's pass): it now reloads
  on `ledger:changed`; and cut-off placeholders and unaligned rows; fixed after it, not seen again.

## Known gaps

- The task view and Home convert every month at the current euro rate; the ledger, budget and cost server keep
  earlier months at theirs. Step 3 moves those screens onto the ledger.
- Own prices have no 1-hour cache-write field (priced at the 5-minute rate).
- The task's "Set prices" link was not seen in the app (the scratch task has no usage).
- Price-book listeners are never removed (one per store; harmless in the app).
