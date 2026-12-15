# Hours beside cost on the Cost page and in the Summary export

Date: 2026-12-15. Spec `docs/superpowers/specs/2026-12-15-cost-hours-design.md`, plan
`docs/superpowers/plans/2026-12-15-cost-hours.md`. Asked by the owner: the time of the agent and of the developer
"is underrepresented in the cost screens and exports". Shellie measured both per task, but on the Cost page they
were only in the Work items file.

## What changed

- **Cost page table:** two columns, "Person h" and "Agent h", at every level (customer, project, work item, task)
  and for each grouping. Agent hours are the tools' hours added together (two agents at once count twice), so the
  page equals the sum of the files' per-agent columns. A row with no measured time (a bot's run, a dream, the
  brain, a removed task, "Not linked to a task") shows a dash; a task that exists and did nothing shows 0.00.
- **Time tile** beside Total: the period's person hours and agent hours, never added together.
- **A task with time and no AI request** in the period gets a row at €0.00, so the page's hours add up to the Work
  items file's.
- **Summary export:** four columns at the end (`person hours`, `Claude Code hours`, `Copilot CLI hours`,
  `OpenCode est. hours`), empty where no time is measured, also on `Total` when no task is.
- **Help buttons** on both columns and the tile (`costInfo.tsx`); the exports text names the Summary's hours.
- **Narrow window:** under 1100 px the Share bar is hidden, so the names keep their room beside the hour columns.

## How it works

- `costReport(records, q, names, tasks)` takes the tasks that still exist with their time in the period
  (`workItemTasks`, as the Work items file does) and adds each task's time to its row and every row above it
  (`CostReportRow.time`, `totals.time`; null is "not measured"). The handlers build that list once (`costTasks`)
  for the page, the Summary file and the Work items file.
- `src/main/ledger/taskTime.ts` holds what the report and the Work items file share: which tasks count
  (`countedTasks`: with "Billable only", a task whose AI use in the period is all not billable loses its hours),
  whether a task worked, and adding time. `PeriodTime` moved to `src/shared/time.ts`.

## A fault found in the app check: the Work items file had no cost

The app hands the ledger to the report as records that can be walked once (`LedgerStore.values()`). The Work
items file (PR #513) walked them twice, so in the app its second walk found nothing: **every cost cell was 0.00**
(run against main's code with such records: `Total,…,0.00,0.00,0.00,0.00,0.00,0.00,0,0,0`). Its tests and #513's
check passed arrays, which can be walked again. The new report code had the same fault the other way round
(hours ignored "Billable only"); the page showed it. Both now gather each task's AI use during their one walk
(`TaskUse`, `seeUse`), and each has a test with records that can be walked once.

## Decisions made while building

- A task with time whose work item changed since its requests: its hours are on its current work item, its cost
  stays on the earlier one, as in the Work items file.
- A task that was only booked in the period (no time, no AI use) gets no row on the page; the Work items file
  still lists it.
- The Share bar is hidden in a narrow window instead of squeezing the names (Claude's call).

## Verified

- `npm run typecheck`, `npm run lint`, the ledger, time, handler and Cost page tests.
- In the running app (scratch data: the Azure DevOps test project, four tasks with hand-made time, 91 hand-made
  ledger records and this computer's own transcripts as unlinked use; dark and light; 1440 × 900, 1200 × 760 and
  960 × 600): both columns at every level and grouped by task, the Time tile, a task with time and no request at
  €0.00, the own-work task leaving with its hours under "Billable only" and back without it, the dashes, the Agent
  hours help text inside the window, the table inside its card at 960 wide.
- The Summary and Work items files produced from that ledger by the export functions, with records that can be
  walked once: both `Total` lines have 6.75 person hours and 7.33 + 0.75 + 1.50 agent hours, the page's 6.75 and
  9.58; with "Billable only" off 8.75 and 10.58 on all three.

## Known gaps

- Time is only known for tasks that still exist. Bot runs, dreams and the brain are not measured; time per agent
  session and attended versus unattended agent time are not built (a separate project).
- A task without a connection has no customer: its time is in no row and not in the tile.
- The save dialog cannot be driven, so the saved files were not seen from the app. One customer had tasks in the
  check; the second had a removed task only. Windows by CI only.
- The Every request file has no time: time is not known per request.
- The hours refresh when the report is read again (period, grouping, filter), not while a task is being worked.

## After the review of the whole branch

A fresh review found nothing critical or important. Left as they are (minor):

- A period in which a task was only booked: the Work items file's `Total` has 0.00 hours, the page and the Summary
  have none (a dash, empty cells). No hour figure differs.
- Agent h on the page can differ by a hundredth or two from the sum of a file's per-agent columns: each is rounded
  by itself.
- A task whose requests are on an earlier work item and that has no time in the period shows a dash there, not
  0.00.
- Under 1100 px the share's text for a screen reader is hidden with the bar.
- The Time tile's help text says "every task": it does not say that tasks without a connection and removed tasks
  are not in it (the Person hours text does say "tasks that still exist").
- "Person h" and "Agent h" are spelled out only in their help buttons' names.
- `ledger()` in the handlers still hands out records that can be walked once; nothing says so at that spot.
