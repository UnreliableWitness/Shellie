# Cost by kind of work and its exports: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Cost page and its CSVs show every kind of AI work under its project (people's tasks, bots, dreams, brain), say the kind on every line, and a new "Work items" CSV joins person time, agent time and AI cost.

**Architecture:** The ledger report (`src/main/ledger/report.ts`) stays the one place that groups records. Dream records learn their project and dream id (new and stored ones), become billable, and get a path in the report like bot runs. A kind is derived from the attribution, never stored. The new export is a second pure function beside the report that takes the time store's figures through a small reader.

**Tech stack:** Electron main (TypeScript), React renderer, Vitest. Formatter is oxfmt (`npm run lint` checks it).

**Spec:** `docs/superpowers/specs/2026-12-12-cost-by-kind-export-design.md`. Read it first; this plan argues from it.

## Global constraints

- Shellie does not calculate an invoice: no markup, rate card or price per agent hour.
- Nothing about the cost server changes: `serverRecord.ts`, `LedgerStore.isLocalOnly`, `hashOf` and what `CostSender` sends stay as they are. Dream records are never sent. No field is added to `CostRecord` itself.
- Budgets are untouched.
- Each export adds up to what the page shows for the same period and filters.
- New CSV columns go at the end of the existing files. CSV rules stay: `csvField` for every cell, byte order mark and save dialog through `saveCsv` in `handlers.ts`.
- Kinds and their labels, exactly: `person` "People's tasks", `bot` "Bots", `dream` "Dreams", `brain` "Brain", `other` "Other AI use".
- Every figure the Cost page adds or changes has an information button (owner's rule).
- Telemetry: only `cost.export` gains the value `workItems` for `kind`; update `docs/telemetry.md`.
- Checks: `npm run typecheck`, `npm run lint`, `npx vitest run --project main src/main/ledger src/main/home src/main/time`, `npx vitest run --project renderer src/renderer/components/cost`. (If the project names differ, read `vitest.config.*`.) A full `npm test` may time out on a loaded Mac; CI judges the rest.

## Review focus

Conditions the spec implies that are most likely to bite, each pinned by a test in the task named:

1. A dream whose repo was removed or has no connection: it must stay "Not linked", count in the totals once, and not throw (Task 2, Task 3).
2. A stored record with no input line (torn `inputs.jsonl`): no session, no dream fill, empty cells, still counted (Task 2, Task 3).
3. A dream or bot name a model wrote that starts with `=`, `+`, `-` or `@`: written as text in every CSV (Task 3, Task 5).
4. A work item with time in the period and no AI request, and a removed task with AI cost and no time: both get a line, with empty cells and not zeros where nothing is known (Task 5).
5. "Billable only" with a not-billable task: its cost and its time both leave the Work items file, and the file's Total still equals the page's (Task 5).

---

### Task 1: Dream records know their project and are billable

**Files:**
- Modify: `src/shared/ledger.ts` (the `dream` attribution)
- Modify: `src/main/ledger/attribute.ts` (`AttributionContext.dreamRepos`, `attribute`, new `dreamOf`)
- Modify: `src/main/ledger/LedgerService.ts` (`billableOf`, the stored-record sweep)
- Test: `src/main/ledger/attribute.test.ts`, `src/main/ledger/LedgerService.test.ts`

**Interfaces:**
- Produces: the dream attribution `{ level: 'dream'; repo: string; organization?: string; project?: string; dreamId?: string }`. `organization` and `project` are set together or not at all (the repo's connection is known); `dreamId` is set when the cwd has the folder below the repo id.
- Produces: `dreamOf(cwd: string, ctx: AttributionContext): Attribution | null` exported from `attribute.ts`, null when the cwd is not in a dreams folder. `attribute` uses it.
- `AttributionContext.dreamRepos` becomes `Map<string, { name: string; organization: string | null; project: string | null }>` (repo id to where it belongs), built in `attributionContext` from the same repo and connection lookups `RepoCtx` uses.

- [ ] **Step 1: failing tests in `attribute.test.ts`**
  - `attribute` of a record with cwd `<dreamsDir>/<repoId>/2026-12-10-2/wt/src` and a repo with a connection returns `{ level: 'dream', repo: 'shop', organization: 'https://dev.azure.com/acme', project: 'Shop', dreamId: '2026-12-10-2' }`.
  - A repo without a connection: `{ level: 'dream', repo: 'shop', dreamId: '2026-12-10-2' }`, no `organization` key.
  - An unknown repo id: `{ level: 'dream', repo: '', dreamId: '2026-12-10-2' }`.
  - The real-path variant of the dreams folder gives the same result (the existing dream test's setup).
  - `raises` still returns false for a `dream` prev.
- [ ] **Step 2: run them, see them fail.** `npx vitest run src/main/ledger/attribute.test.ts`
- [ ] **Step 3: implement** the attribution type, `dreamRepos`, `dreamOf` and its use in `attribute`. Update the type's comment: a dream is a project's cost, billable, never sent.
- [ ] **Step 4: failing tests in `LedgerService.test.ts`**
  - A new dream record is stored with `billable: true`.
  - A stored dream record `{ level: 'dream', repo: 'shop' }` with `billable: false` and an input line whose `c` is inside the dreams folder becomes, after a pass, billable with `organization`, `project` and `dreamId` filled; its level is still `dream`.
  - The same stored record without an input line is unchanged.
  - A stored dream record never appears in the store's dirty list before or after the fill (the existing "never sent" test, extended).
  - A brain record stays `billable: false`.
- [ ] **Step 5: implement.** In `billableOf` a `dream` record is billable (keep brain and `isBrainRecord` false). In the sweep, before the billable step and only when `prev.attribution.level === 'dream'` and it lacks `dreamId` or `organization`: `const a = dreamOf(input.c, ctx)`; when `a` is non-null and differs, replace the attribution. This is the one allowed change to a frozen level; say so in the comment. The sweep already runs on the first pass after an update.
- [ ] **Step 6: run the ledger tests, typecheck.** Fix other compile errors from `dreamRepos` (tests that build a context by hand).
- [ ] **Step 7: commit** "Ledger: a dream's cost knows its project and is billable".

### Task 2: What the report needs beside the records

**Files:**
- Modify: `src/main/ledger/LedgerService.ts`
- Modify: `src/main/ledger/report.ts` (`ReportNames`)
- Modify: `src/main/ipc/handlers.ts` (`reportNames`)
- Test: `src/main/ledger/LedgerService.test.ts`

**Interfaces:**
- Produces on `LedgerService`: `sessionOf(id: string): string | null` (the input line's `s`, null without one) and `taskOf(id: string): string | null` (the task a record belongs to by its input line under the current context, through `attribute.ts`'s `taskOf`; null for none or no input line).
- Produces: `ReportNames` gains `dreams?: Record<string, string>` (dream id to its first proposal's title), `sessionOf?: (recordId: string) => string | null`, `taskOf?: (recordId: string) => string | null`. `bots` stays.
- `reportNames()` in `handlers.ts` fills `dreams` from the dreams journal and proposals (read `src/main/dreams/DreamStore.ts` for how a journal entry's proposals are reached; a dream with no proposal or no journal entry has no name), `bots` from the bots' names where the handlers already know them, and the two functions from the ledger service.

- [ ] **Step 1: failing tests** for `sessionOf` and `taskOf`: a record read from a transcript answers its session id; a record with no input line answers null; a repo-level record of a task without a connection answers that task's id.
- [ ] **Step 2: implement**, run, typecheck.
- [ ] **Step 3: commit** "Ledger: session and task of a record for the report".

### Task 3: Kinds, dream and pull-request rows, and the two CSVs

**Files:**
- Modify: `src/shared/costReport.ts`
- Modify: `src/main/ledger/report.ts`
- Test: `src/main/ledger/report.test.ts`

**Interfaces:**
- Produces in `src/shared/costReport.ts`:
  ```ts
  export type CostKind = 'person' | 'bot' | 'dream' | 'brain' | 'other';
  export const COST_KIND_LABEL: Record<CostKind, string>; // the labels of Global constraints
  export type CostKindTotal = { kind: CostKind; costEur: number; requests: number; /** Bot runs or dreams; null when not counted or none is known. */ count: number | null };
  ```
  `CostReport.totals` gains `kinds: CostKindTotal[]` in the order person, bot, dream, brain, other, leaving out a kind with no request in the query's records (so with `billableOnly` a brain is absent). `CostReportRow.path` gains `kind: CostKind`.
- Produces in `report.ts`: `kindOf(r: CostRecord, names: ReportNames): CostKind` (exported): `task` is person; `repo` is person when `names.taskOf?.(r.id)` is non-null, else other; `none` is other.
- Consumes: Task 1's attribution, Task 2's `ReportNames`.

- [ ] **Step 1: failing tests in `report.test.ts`**
  - A dream record with organization, project and `dreamId: '2026-12-10-2'`, `names.dreams = { '2026-12-10-2': 'Cache the sprint read' }`: grouped by customer it sits under customer › project › "Dreams" › "Dream 2026-12-10-2: Cache the sprint read"; without a name the leaf is "Dream 2026-12-10-2"; without a `dreamId` the leaf is "Dreams". It does not add to any row's `tasks`.
  - A dream record without organization is in `notLinked*`, not in rows.
  - A bot record with organization, `bot: 'reviewer'`, `workItemId: null`: under project › "Pull requests and builds" › "Bot: <name>". With `organization: ''` or `bot: ''` it is not linked.
  - `totals.kinds` for a period with one record of each kind: five entries with their euros and requests; `count` for bot is the number of distinct `sessionOf` values among the billable bot records (two records of one session count 1; a record with no session is not counted; null when none has one), for dream the number of distinct `dreamId`s (null when none has one), null for the others.
  - With `billableOnly: true` and a not-billable brain record, `kinds` has no brain entry and the kinds' euros add up to `totals.costEur`.
  - A repo-level record for which `taskOf` answers a task is `person` in `kinds` and still counted in `notLinkedEur`.
  - `reportCsv`: header ends with `kind`; a dream line and a pull-request bot line appear with their customer and project; "Not linked to a task" and "Total" lines unchanged in meaning, with an empty kind cell.
  - `requestsCsv`: header ends with `kind,bot or dream,session,developer`; a bot line has the bot's name, a dream line its row label's name part, a task line an empty name; session from `sessionOf`, empty without; a dream name `=SUM(1)` is written as text (the test that exists for titles, repeated for this cell).
- [ ] **Step 2: run, see them fail.**
- [ ] **Step 3: implement.** In `pathOf` add the dream case (work item key `dreams`, task key `dream:<dreamId>` or `dreams`) and the bot case without a work item (work item key `bot-overhead`, label "Pull requests and builds", task key `bot:<bot>`). Keep keys prefixed by organization and project as the neighbours are. Count kinds in `costReport`'s one walk. Update the comment on `pathOf` and on `notLinkedEur` in `costReport.ts`.
- [ ] **Step 4: run the report tests and typecheck; fix the renderer's and handlers' compile errors** from the new required `kinds` (test fixtures that build a `CostReport`).
- [ ] **Step 5: commit** "Cost report: kinds, dreams and pull-request bot runs under their project".

### Task 4: Home counts a dream on its project

**Files:**
- Modify: `src/main/home/homeStats.ts:153-165`
- Test: `src/main/home/homeStats.test.ts`

- [ ] **Step 1: failing test:** a billable, priced dream record with organization and project adds its euros to that connection's cost and to the tool's cost, and does not add a task; one without an organization adds to the `null` connection, as a bot run with no connection does.
- [ ] **Step 2: implement** by widening the bot branch to `bot` or `dream` (a dream's `organization` may be undefined). Update the comment.
- [ ] **Step 3: run, commit** "Home: a dream's cost counts on its project".

### Task 5: The Work items export

**Files:**
- Create: `src/main/ledger/workItemsCsv.ts`, `src/main/ledger/workItemsCsv.test.ts`
- Create: `src/main/time/periodTime.ts`, `src/main/time/periodTime.test.ts`
- Modify: `src/shared/ipc.ts` (`cost:saveCsv` kind), `src/main/ipc/handlers.ts`

**Interfaces:**
- Produces in `periodTime.ts`:
  ```ts
  export type PeriodTime = { activeSeconds: number; agentSeconds: Record<AgentTool, number> };
  /** A task's own time between two instants: the person's active time inside the task's open periods, and each tool's agent time. Never merged. */
  export function periodTime(task: Pick<Task, 'openPeriods' | 'createdAt' | 'finishedAt'>, active: Interval[], agent: Record<AgentTool, Interval[]>, fromMs: number, toMs: number, now: number): PeriodTime;
  ```
  Use `periodsOf`, `clip` and `totalMs` from `src/shared/time.ts`, as `weekTime.ts` does; agent intervals of one tool are merged with `mergeIntervals` before counting.
- Produces in `workItemsCsv.ts`:
  ```ts
  export type WorkItemTask = {
    taskId: string; customer: string; project: string;
    workItemId: number | null; workItemTitle: string | null; workItemType: string | null;
    billable: boolean;
    time: PeriodTime;
    /** Booked at Finish inside the period; null when not booked in it. */
    bookedSeconds: number | null;
    estimate: { hours: number; source: string } | null;
  };
  export function workItemsCsv(records: Iterable<CostRecord>, q: CostReportQuery, names: ReportNames, tasks: WorkItemTask[]): string;
  ```
- Header, exactly: `customer,project,work item,title,type,person hours,Claude Code hours,Copilot CLI hours,OpenCode est. hours,booked hours,estimate hours,estimate source,cost EUR people,cost EUR bots,cost EUR dreams,cost EUR brain,cost EUR other,cost EUR total,requests,bot runs,tasks`.
- `cost:saveCsv`'s kind becomes `'summary' | 'requests' | 'workItems'`; the file is named `shellie-cost-<day>-work-items.csv`.

Rules the tests pin:
- A line per customer, project and work item; per project one line each for tasks without a work item ("No work item"), "Pull requests and builds", "Dreams" and "Brain" when they have cost; then "Not linked to a task" and "Total". Lines sorted by customer, project, then work item id, the special lines after the items.
- Hours with two decimals. A line with no task that still exists has empty time, booked and estimate cells. A task with zero seconds in the period contributes 0.
- A work item that has a `WorkItemTask` with time or a booking in the period and no record still gets a line (cost cells `0.00`, requests 0).
- With `q.billableOnly`, a task with `billable: false` leaves the file with its time, and not-billable records leave as in the report.
- The estimate is the work item's (the tasks of one item agree; take the first non-null).
- `cost EUR total` of all lines equals `costReport(...).totals.costEur` for the same arguments; the Total line states it.
- Title and names go through `csvField` (a title `=1+1` is text).

- [ ] **Step 1: failing tests for `periodTime`:** active time outside an open period is dropped; an interval across `fromMs` is clipped; two overlapping Claude intervals count once; active and agent time are not merged (10 minutes of each overlapping gives 600 and 600).
- [ ] **Step 2: implement, run.**
- [ ] **Step 3: failing tests for `workItemsCsv`,** one per rule above, with hand-made records and tasks.
- [ ] **Step 4: implement, run.**
- [ ] **Step 5: wire the handler.** In `handlers.ts` build `WorkItemTask[]` from `s.store.state.tasks`: customer and project as the report names them for a task (the task's connection; a task without one is left out of the list, its cost is already "Not linked"); time from `periodTime` with the time store's `activeIntervals` and `agentIntervals`; `billable` as the task is marked (find the flag the ledger's `isBillable` reads for a whole task; if it is per session only, every task is billable here and say so in the change note); booked from the task's `TimeBooking` when `bookedAt` is inside the period; the estimate as the Sprint page reads it for local tasks (`TimeStore.baseline` and what `timeHandlers.ts` does for `estimate`), without a network call: a work item whose estimate is not cached locally has empty cells. Extend the `cost:saveCsv` test in the handlers' tests for the new kind.
- [ ] **Step 6: typecheck, run the time, ledger and handler tests, commit** "Cost: a Work items export with person time, agent time and cost by kind".

### Task 6: The information button and the Cost page

**Files:**
- Create: `src/renderer/components/InfoButton.tsx`, `src/renderer/components/InfoButton.test.tsx`
- Create: `src/renderer/components/cost/costInfo.tsx` (the texts)
- Modify: `src/renderer/components/cost/CostReport.tsx`, its test, and the stylesheet that holds `.cost-totals` (find it with `grep -rn "cost-totals" src/renderer/styles`)
- Modify: `docs/telemetry.md`

**Interfaces:**
- Produces: `InfoButton({ label, children }: { label: string; children: ReactNode })`. A `button` with `aria-label={label}` (for example "What Billable counts"), `aria-expanded`, the Fluent information icon the app's icon set has (16 px, as the other icons are imported), and a popover `role="note"` below it holding `children`. Opens and closes on click and on Enter or Space; closes on Escape (focus back on the button) and on a click outside. Look at how `TaskBarMenu.tsx` or `NewTerminalMenu.tsx` place and dismiss a popover and follow that; no new dependency. Works in dark and light with the existing surface and border variables; never wider than 320 px; stays inside the window at 960 × 600.

- [ ] **Step 1: failing tests for `InfoButton`:** closed at first (`queryByRole('note')` null); a click shows the text and sets `aria-expanded="true"`; Escape closes and focuses the button; Enter opens; a click outside closes.
- [ ] **Step 2: implement, run.**
- [ ] **Step 3: failing tests in the Cost report's test** (extend its fixture with `kinds`):
  - Under the totals a line reads `People's tasks €301.20 · Bots €64.50 (38 runs) · Dreams €14.40 (6 dreams) · Brain €21.80 · Not linked €10.40` for that fixture; "1 run" and "1 dream" in the singular; a null count shows no brackets; an absent kind is not named.
  - The "Not linked to a task" tile's small text no longer names dreams: "outside Shellie tasks, repos only".
  - Buttons named "What Total counts", "What Requests counts", "What Not priced counts", "What Not linked to a task counts", "What the kinds are", "What the cost is", "What the exports hold" exist; opening "What the kinds are" shows text containing "dream".
  - A third export button "Export work items" calls `cost:saveCsv` with `'workItems'`.
- [ ] **Step 4: implement.** Texts in `costInfo.tsx`, plain sentences, each saying what the figure counts, what it leaves out and where it comes from. They must say at least: Total is every request in the period at list prices in euros, billable work only while "Billable only" is on; billable is people's tasks, bot runs and dreams, and not the brain, a bot's tries and asks, or sessions marked not billable; a request is one call to a model; not priced means the model has no price yet and counts as €0 until one is set; not linked is AI use on this computer that belongs to no task or project; the kinds (one sentence each); the cost column is list prices converted at the euro rate of the month, not the vendor's invoice; the three files, and that hours in Work items are the person's active time in Shellie and each agent's own working time, never merged, with OpenCode's an estimate. Put the kind line in its own element under `.cost-totals` with the info button at its end; the exports' button beside the export buttons.
- [ ] **Step 5: `docs/telemetry.md`:** `cost.export`'s `kind` lists `workItems`.
- [ ] **Step 6: renderer tests for `components/cost` and `InfoButton`, typecheck, lint, commit** "Cost page: the total by kind, a Work items export and what each figure counts".

### Task 7: See it in the app, and the change note

**Files:**
- Create: `docs/changes/2026-12-12-cost-by-kind-export.md`

- [ ] **Step 1: run the app on scratch data** (`SHELLIE_USER_DATA=<absolute scratch path> npm start`, with a debugging port of this session's own). Put hand-made ledger records in `<userData>/usage/ledger` for this month: two task records on one work item, a bot run on a work item, a bot run without one, a dream with and one without a project, a brain record; give the task some time in the time store. Check on the Cost page, dark and light, at 1440 and at 960 × 600: the rows, the kind line, every information button's text inside the window, the three exports saved and opened as text (columns, totals equal to the page).
- [ ] **Step 2: fix what the check finds,** with a test where one fits.
- [ ] **Step 3: write the change note:** the spec it followed, how it works, what was verified, known gaps (billable in Shellie exceeds a connected cost server by the dreams; old dream records without an input line stay not linked; time only for tasks that still exist; what was not run for real; Windows by CI only).
- [ ] **Step 4: full checks** (`npm run typecheck`, `npm run lint`, the two vitest projects for the touched folders), **commit**.
