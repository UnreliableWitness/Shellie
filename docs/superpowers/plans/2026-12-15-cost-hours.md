# Hours beside cost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Cost page and its Summary export show person hours and agent hours beside cost.

**Architecture:** The Work items export already computes each existing task's time in a period (`workItemTasks` →
`WorkItemTask.time`). `costReport` takes that same list as a fourth argument and puts the time on its rows and
totals; the rule for which tasks count moves out of `workItemsCsv` into one shared function, so page and files
agree. The renderer and `reportCsv` only print what the report carries.

**Tech Stack:** TypeScript, React, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-15-cost-hours-design.md`

## Global Constraints

- Person and agent time are never merged into one figure.
- Agent hours on the page = the three tools' seconds added together (two agents at once count twice).
- A row with no measured time shows `–`, never `0.00`; a row with a known task and no time shows `0.00`.
- Hours are printed with two decimals, `(seconds / 3600).toFixed(2)`.
- New CSV columns go at the end of the Summary file, named exactly `person hours`, `Claude Code hours`,
  `Copilot CLI hours`, `OpenCode est. hours`. The Every request and Work items files do not change.
- For the same period and filters, the page's total hours equal the Work items file's `Total` line.
- Every new figure has a `HelpTip` with its text in `src/renderer/components/cost/costInfo.tsx`.
- Formatting is oxfmt (`npm run lint` checks it), not prettier.
- Each change adds its own file in `docs/changes/`; never add change notes to `CLAUDE.md`.

## Review Focus

- A task with time in the period and no AI request: it gets a row at €0.00 with its hours, also with "Billable
  only" on. (Task 1)
- A task whose AI use in the period is all not billable, with "Billable only" on: no hours and no empty row.
  (Task 1)
- A task whose work item changed after its requests were made: its hours sit on its current work item, counted
  once; the earlier work item's row keeps the cost and shows no time. (Task 1)
- A period with time and no ledger record at all: the page shows the table with the hours, not the empty state.
  (Task 3)
- No task that still exists in the period (only bots, dreams, removed tasks): the Time tile and both columns show
  `–`, and the Summary file's hour cells are empty, also on `Total`. (Tasks 2 and 3)

---

### Task 1: The report carries time

**Files:**
- Modify: `src/shared/time.ts` (the `PeriodTime` type moves here, with `agentTotalSeconds`)
- Modify: `src/main/time/periodTime.ts` (re-export the type from shared)
- Modify: `src/shared/costReport.ts`
- Create: `src/main/ledger/taskTime.ts`
- Modify: `src/main/ledger/workItemsCsv.ts`, `src/main/ledger/report.ts`
- Test: `src/main/ledger/report.test.ts`, `src/main/ledger/taskTime.test.ts`

**Interfaces:**
- Produces, in `src/shared/time.ts`:
  `export type PeriodTime = { activeSeconds: number; agentSeconds: Record<AgentTool, number> }` and
  `export const agentTotalSeconds = (t: PeriodTime): number` (sum over `AGENT_TOOLS`).
- Produces, in `src/shared/costReport.ts`: `CostReportRow.time: PeriodTime | null` and
  `CostReport['totals'].time: PeriodTime | null` (null: no task that still exists is in it).
- Produces, in `src/main/ledger/taskTime.ts`:
  - `noTime(): PeriodTime`, `addTime(to: PeriodTime, t: PeriodTime): void` (moved from `workItemsCsv.ts`)
  - `worked(t: PeriodTime): boolean` (any second, person or agent)
  - `countedTasks(records: Iterable<CostRecord>, q: CostReportQuery, tasks: WorkItemTask[]): WorkItemTask[]`:
    the "Billable only" rule now in `workItemsCsv` (its `used` / `usedBillable` sets): with `q.billableOnly`, a
    task with requests in the period that are all not billable is left out; otherwise all tasks.
- Produces: `costReport(records, q, names, tasks: WorkItemTask[] = [])`.

- [ ] **Step 1: Write the failing tests** in `report.test.ts` (use the file's existing record and query helpers;
  build `WorkItemTask`s by hand with `time: { activeSeconds, agentSeconds: {...} }`), one `it` each:
  - *a task's time is on its row and on every level above it*: one task record (€2) for task `t1`, and
    `t1` with 3600 person s, 7200 Claude Code s, 1800 OpenCode s. Grouped by customer, the customer, project, work
    item and task rows each have `time` equal to that; `totals.time` too.
  - *rows add their children's time*: two tasks on one work item → the work item row's `activeSeconds` is the sum.
  - *a row without a task that still exists has no time*: a bot record, a dream record and a task record whose
    task is not in `tasks` → their task-level rows have `time: null`; a parent with one timed child and one
    untimed has the timed child's time.
  - *a task with time and no request gets a row at 0*: no records, `t1` with 600 person s → one customer row,
    `requests: 0`, `costEur: 0`, `tasks: 1`, the leaf's `path.kind` is `'person'` and its label is
    `names.tasks.t1`.
  - *a task that did nothing gets no row*: no records, `t1` with all zeros → `rows` is empty, `totals.time` null.
  - *a task with requests and no time shows zero, not null*: one record for `t1`, `t1` in `tasks` with all zeros
    → the leaf's `time` is `noTime()`.
  - *billable only drops the hours of a task whose use is all own work*: `t1` has one record with
    `billable: false` and 3600 person s; `billableOnly: true` → `rows` empty, `totals.time` null. With
    `billableOnly: false` → the row has the time.
  - *billable only keeps a task with time and no request*.
  - *a task whose work item changed*: record for `t1` on work item 10, `tasks` has `t1` on work item 11 with
    600 s; grouped by work item → item 10's row has cost and `time: null`, item 11's row has `costEur: 0` and
    the 600 s; `totals.time.activeSeconds` is 600.
  - *grouped by task, two customers' tasks keep their own time*.

  In `taskTime.test.ts`: `countedTasks` for the three billable cases above, and `worked`.

- [ ] **Step 2: Run** `npx vitest run src/main/ledger` — the new tests fail (`time` undefined, `taskTime` missing).

- [ ] **Step 3: Implement.**
  - Move `PeriodTime` to `src/shared/time.ts`; `periodTime.ts` re-exports it (`export type { PeriodTime }`).
  - `taskTime.ts` as in Interfaces; `workItemsCsv.ts` uses `countedTasks`, `worked`, `noTime`, `addTime` from it
    and loses its own copies. Its output must not change (its tests stay as they are).
  - In `costReport`, after the walk over the records: for each task of `countedTasks(records, q, tasks)`, skip it
    when it has not `worked` and no task-level node exists for it at its place; otherwise walk `levels` along
    `pathOf({ ...taskPlace(t), row: { key: t.taskId, label: names.tasks[t.taskId] ?? 'A task' } })`, creating
    missing nodes (as the record walk does, with `path.kind: 'person'` at task level), add the task to `taskSet`
    and its time to the node's `time` (`addTime((node.time ??= noTime()), t.time)`), and to the totals' time.
    `acc()` starts with `time: null`; `finish` copies it.

- [ ] **Step 4: Run** `npx vitest run src/main/ledger src/main/time` — all pass. `npm run typecheck` fails only
  where renderer test fixtures build a `CostReport` without `time`; add `time: null` to those fixtures.

- [ ] **Step 5: Commit** — `Cost: the report carries each task's person and agent time`.

### Task 2: The Summary export and the handlers

**Files:**
- Modify: `src/main/ledger/report.ts` (`reportCsv`), `src/main/ipc/handlers.ts` (`cost:report`, `cost:saveCsv`)
- Test: `src/main/ledger/report.test.ts`, `src/main/ipc/handlers.part3.test.ts`

**Interfaces:**
- Consumes: `costReport(records, q, names, tasks)`, `CostReportRow.time`, `totals.time` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - `report.test.ts`, *the summary file ends with the hours*: header ends
    `…,kind,person hours,Claude Code hours,Copilot CLI hours,OpenCode est. hours`; a task line with 3600 / 7200 /
    0 / 1800 seconds ends `,person,1.00,2.00,0.00,0.50`; a bot's line ends `,bot,,,,`; `Not linked to a task`
    ends with four empty cells; `Total` ends with the totals' hours, and with four empty cells when
    `totals.time` is null. The first eight columns of every line are as before.
  - `handlers.part3.test.ts`, next to the existing `cost:saveCsv` test: a task with a connection and an active
    interval inside the query's period → `cost:report` returns a row whose `time.activeSeconds` is the
    interval's length, and `totals.time` is not null.

- [ ] **Step 2: Run** both test files — the new tests fail.

- [ ] **Step 3: Implement.** `reportCsv` adds the four cells from `row.time` / `totals.time`. In `handlers.ts`,
  the `workItemTasks(...)` call inside `cost:saveCsv` becomes a local function `costTasks(q: CostReportQuery):
  WorkItemTask[]` used by `cost:report`, the summary export and the Work items export.

- [ ] **Step 4: Run** `npx vitest run src/main/ledger src/main/ipc/handlers.part3.test.ts` — pass.

- [ ] **Step 5: Commit** — `Cost: the Summary export has person and agent hours`.

### Task 3: The Cost page

**Files:**
- Modify: `src/renderer/components/cost/CostReport.tsx`, `src/renderer/components/cost/costInfo.tsx`,
  `src/renderer/styles/app.css` (only if the table needs it at 960 × 600)
- Test: `src/renderer/screens/CostScreen.test.tsx`

**Interfaces:**
- Consumes: `CostReportRow.time`, `totals.time`, `agentTotalSeconds` from Task 1.
- Produces, in `costInfo.tsx`: `PERSON_HOURS_INFO`, `AGENT_HOURS_INFO`, `TIME_INFO`.

- [ ] **Step 1: Write the failing tests** in `CostScreen.test.tsx` (its existing report fixture):
  - *the table shows person and agent hours*: column headers `Person h` and `Agent h` after `Requests`; a row
    with 3600 person s and 7200 + 1800 agent s shows `1.00` and `2.50`; a row with `time: null` shows `–` in
    both; the "Not linked to a task" and "Not priced" rows have a `–` in both.
  - *the Time tile*: a tile labelled `Time` shows `1.00 h person` and `2.50 h agents`; with `totals.time` null it
    shows `–`.
  - *each has a help button*: buttons named `what Person hours counts`, `what Agent hours counts`,
    `what Time counts`.
  - *rows with hours and no request are a table, not the empty state*: `totals.requests: 0` and one row → the
    table is shown.

- [ ] **Step 2: Run** `npx vitest run src/renderer/screens/CostScreen.test.tsx` — the new tests fail.

- [ ] **Step 3: Implement.** Two `<td className="num">` in `Row` and in the two quiet rows, two `<th>` with
  their `HelpTip`, the Time tile after Total in `.cost-totals`. The empty state shows only when there are no
  rows and no requests (it already tests both; keep it so). Help texts, in plain words:
  - `PERSON_HOURS_INFO`: the time someone was active in the task in Shellie in the period: the window in front,
    the task on screen, the computer not idle. Work on the task outside Shellie is not in it. Only known for
    tasks that still exist; a dash means not measured.
  - `AGENT_HOURS_INFO`: the time the agents were working in the task's tabs: Claude Code, Copilot CLI and
    OpenCode added together, so two agents working at once count twice. OpenCode's part is an estimate. Bots,
    dreams and the brain are not measured. The Summary and Work items files have it per agent.
  - `TIME_INFO`: both, for the period and filters above, never added together; with Billable only on, a task
    whose AI use is all marked not billable is left out with its hours.
  - `EXPORTS_INFO`, Summary: add "and its person and agent hours".

- [ ] **Step 4: Run** `npm test -- src/renderer/screens/CostScreen.test.tsx`, `npm run typecheck`,
  `npm run lint` — pass.

- [ ] **Step 5: Commit** — `Cost: person and agent hours on the page`.

### Task 4: See it in the app, and the change note

**Files:**
- Create: `docs/changes/2026-12-15-cost-hours.md`

- [ ] **Step 1: Run the app on scratch data** (`SHELLIE_USER_DATA=<scratch> npm start`, own CDP port,
  `--use-mock-keychain`): a hand-made ledger file `usage/ledger/records-2026-12.jsonl` for two customers, tasks
  backdated with active and agent intervals in the time file, one task with time and no request. Open Cost with
  `useStore.getState().go({kind:'cost'})`.
- [ ] **Step 2: Check** dark and light at 1440 × 900 and 960 × 600: both columns at every level and grouping,
  the Time tile, the three help texts inside the window, no sideways overflow of the page. Fix the layout in
  `app.css` if the table runs off at 960 × 600.
- [ ] **Step 3: Produce the Summary and Work items files** from that ledger with the export functions
  (`npx vite-node <script>.ts`, the save dialog cannot be driven) and confirm the Summary's `Total` hours equal
  the Work items file's `Total` hours and the page's Time tile.
- [ ] **Step 4: Write the change note**: what changed, decisions, what was verified, known gaps (time only for
  tasks that still exist; bots, dreams and the brain not measured; per-session time not built).
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npm run lint`; commit — `Cost hours: change note`.
