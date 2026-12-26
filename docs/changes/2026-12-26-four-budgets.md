# Four monthly budgets, and what is left today in plain view

Release 1 of `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (approved by the owner on 2026-12-26).
Plan: `docs/superpowers/plans/2026-12-26-four-budgets.md`.

## What changed

- **OpenAI and Other join Claude and Copilot.** Every AI request is now in exactly one monthly budget, by who sends the
  bill. OpenCode through OpenAI counts in OpenAI, through any other provider in Other. Both start without an amount, so
  nothing stops that did not stop before.
- **The left bar always shows how today goes**: a name and a thin bar for each budget with an amount, nothing more
  (owner: "absolute minimalistic"). The amounts are in its title. A click opens the budgets. Without a budget it shows
  nothing.
- **AI and cost has a tab "Budgets"** with today, the month and the charts, which stood under the invoicing report.
  A budget's notification opens it too.
- **Home has "Today's budget"**: today's share, the month, and the pace. The budget bars in the side column are gone,
  because they said the same.
- A used-up OpenAI or Other budget stops the unattended work paid from it, as the other two do.

## How it works

- `BUDGETS` (`src/shared/budget.ts`) has one card per budget; the screens and settings loop over it.
- **Which budget a request is in is worked out when it is read** (`vendorOf`). What is written to `budget.json` and the
  ledger, and sent to the cost server, keeps `claude`, `copilot` or null (`storedVendorOf`): an older Shellie still
  reads the files, no record is sent again, and use from before this version counts at once.
- `budget:today` gives today's share per budget (`src/shared/budgetToday.ts`). The budget service also reports a change
  when the day turns, so the bar never shows yesterday's share.
- A cost server may send the two new budgets; one that does not leaves them the person's own.

## Verified

Tests for the four budgets, stored rows without a vendor, today's share in each state, and a new day. Home and the left
bar seen in dark and light with made-up budgets, at 960 and 1400 pixels wide. Not run on real use or on Windows by hand.

## Known gaps

- Unattended work is not yet spread over the month: today's share is shown, and only a used-up month stops work.
- A model without a price costs nothing in a budget; AI and cost names it.
- A brain on OpenCode without a chosen model is held by no budget: Shellie does not know who gets paid.
