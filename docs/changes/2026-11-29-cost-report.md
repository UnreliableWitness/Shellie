# Cost, step 2: the invoicing report

Date: 2026-11-29. Step 2 of `docs/superpowers/specs/2026-11-29-cost-and-time-design.md` ("Report"); plan and rulings
`docs/superpowers/plans/2026-11-29-cost-step-2-report.md`. After `2026-11-29-cost-prices.md`.

## What changed

- `src/main/ledger/report.ts`: `costReport` groups the ledger's records in a period from customer (the Azure DevOps
  organization's name), project, work item or task down to the task, ranked by cost; totals with billable and own
  work apart, requests, what has no price (and which models), and what is not linked to a task (outside tasks,
  repos only, dreams). A brain's cost sits under its project as "Brain: <name>"; a task removed since keeps its
  work item's title ("… (removed task)").
- CSVs: Summary (a line per task with its customer, project and work item, then "Not linked to a task" and
  "Total", so it adds up to the page) and Every request (date, customer, project, work item, title, task, tool,
  model, tokens, rate, cost, billable). Text a spreadsheet would run as a formula is written as text; the file
  starts with a byte order mark so Excel on Windows reads accents. `cost:saveCsv` saves through a save dialog (in
  Downloads) and the window says "Saved <name>" with Show in folder (`shell:showInFolder`).
- **Cost page**: a Report band above the stats and budgets: This week, the month, Last month, the current sprint,
  Dates; Group by; Billable only (on; the total then says "own work … not included"); four totals; the rows (open
  to the next level, share bars), then "Not linked to a task" and "Not priced" (its models); Set prices. It reads
  again on `ledger:changed` (at most every 5 s).
- Telemetry: `cost.report` (once per query), `cost.period`, `cost.export` (`docs/telemetry.md`).

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2274) and the ledger and handler tests.
- A fresh review: its important findings fixed (formula injection, no byte order mark, the own-work label, a
  summary that did not add up, removed tasks shown by id, the missing bottom rows).
- In the running app (scratch data with five hand-made task records, since removed; dark and light, 1440 and 900
  px): November's totals matched the ledger files; rows opened unreliablewitness › Shellie › 1 Seeded item › Ask
  check; every grouping, This week, Last month, the sprint and Dates. That check found the browser-style download
  of a large CSV stuck behind an unseen dialog: exports now save through main's dialog, not seen again.

## Known gaps

- Fixes after the app check were not seen in the app; Windows was not run.
- Comma-separated (Belgian Excel may expect semicolons); a page left open past midnight keeps its period.
- At 900 px the name column wraps and the totals break 3 + 1.
- Records at repo level with an organization count as not linked (the ruling); a task whose work item changed shows
  its newest one in the summary.
