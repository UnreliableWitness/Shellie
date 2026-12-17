# Hours beside cost on the Cost page and in the Summary export

Date: 2026-12-15. Approved by the owner in the session, as a small change.

## Why

The owner's company invoices AI cost and the work agents do. Shellie measures the developer's time and each
agent's time per task, but on the Cost page that time is only in the Work items export: the page and the Summary
export show cost alone. The owner: time "is underrepresented in the cost screens and exports".

## Goals

- The Cost page shows person hours and agent hours beside cost, at every level of its table and as a total.
- The Summary export carries the same hours.
- Every new figure says what it counts (the owner's rule, `HelpTip` and `components/cost/costInfo.tsx`).

Non-goals: time per agent session, attended versus unattended agent time, measured time for bot runs, dreams and
brain jobs (a separate project, needs new measuring); time on the Every request export (time is not known per
request); any change to the cost server or to the Work items file's figures.

Anti-goal: hours on the page that do not add up to the Work items file for the same period and filters.

## Approaches

1. **Reuse the per-task period time (chosen).** `periodTime` and `workItemTasks` already give each existing task's
   person seconds and per-agent seconds for a period, for the Work items file. The report and the Summary export
   take the same list. No new measuring, and the page and the files agree by construction.
2. Time per session: new measuring, covers new sessions only. The owner chose against it for now.
3. Time on every request line: no such figure exists; splitting a task's time over its requests would be invented.

## Design

- **Table** (`CostReport.tsx`): two columns, "Person h" and "Agent h", after Requests, on every level (customer,
  project, work item, task) for each grouping. Hours with two decimals.
- **Totals:** a "Time" tile beside Total: person hours and agent hours in the period.
- **Summary export:** columns at the end (existing sheets keep working): `person hours`, `Claude Code hours`,
  `Copilot CLI hours`, `OpenCode est. hours`, named as in the Work items file.
- **Help texts** on both columns, the tile and the exports text.

Rules:

- Person hours: the developer's active time in Shellie on the task within the period (as `periodTime` counts it).
- Agent hours on the page: the tools' hours added together; two agents working at once count twice, so the page
  equals the sum of the export's per-agent columns. Person and agent time are never merged.
- A row with no measured time (bot runs, dreams, the brain, removed tasks, "Not linked to a task") shows a dash,
  not zero; a parent row adds what its children know.
- A task with time in the period and no AI request gets a row at €0.00, so hours add up to the Work items file.
- "Billable only": a task whose AI use in the period is all marked not billable loses its hours with its cost, the
  Work items file's rule.
- A task without a connection has no customer; its time is left out, as in the Work items file.

## Claude's calls

- One Agent column on the page; the per-agent split is in the exports only (calm table).
- The Every request export is unchanged.

## Left to the builder

Where the task list enters the report (`cost:report` handler, `report.ts`), sharing the Work items file's rules
instead of copying them, the narrow-window layout of two more columns (check at 960 × 600), telemetry unchanged.
