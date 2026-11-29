# Cost and time, step 2: the invoicing report

**Spec:** `docs/superpowers/specs/2026-11-29-cost-and-time-design.md`, "Report".

## Rulings

- Customer = the Azure DevOps organization of a task's or a brain's records (its name: the last part of the
  organization URL). "Not linked to a task": records at level none, repo or dream (dreams are never a customer's
  cost); brains belong to their project under the work item "Brain <name>".
- Groups nest customer → project → work item → task; a row opens to the next level; "Group by" picks the top.
- "Billable only" (on by default) leaves out records marked not billable; the totals always show both.
- The CSVs are made in main and handed to the window as text, as the task CSV is.

## Tasks

1. `src/main/ledger/report.ts`: `costReport(records, { from, to, groupBy, billableOnly }, names)` → totals
   (cost, billable, own work, requests, unpriced requests and models, not linked cost) and rows (key, label, tasks,
   requests, cost, unpriced, children). `reportCsv(report)` (summary) and `requestsCsv(records, query, names)`
   (every request: date, customer, project, work item, title, task, tool, model, tokens, rate, cost EUR, billable).
2. IPC `cost:report`, `cost:csv` (kind summary | requests).
3. Cost page: period (This week, this month, last month, the current sprint, dates), Group by, Billable only, the
   four totals, the ranked rows with share bars that open, the Not linked and Not priced rows, Export CSV
   (Summary, Every request). Stats and budget bands stay below. Reloads on `ledger:changed`.
4. Telemetry: `cost.report` (groupBy, period kind), `cost.export` (kind). Change note.
