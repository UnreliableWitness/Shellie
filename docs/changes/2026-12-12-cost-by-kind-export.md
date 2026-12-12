# Cost by kind of work, dreams and bot runs under their project, and a Work items export

Date: 2026-12-12. Spec `docs/superpowers/specs/2026-12-12-cost-by-kind-export-design.md`, plan
`docs/superpowers/plans/2026-12-12-cost-by-kind-export.md`. Asked by the owner: the company wants to invoice AI cost
and the work agents do, and Shellie's part is to capture what that calculation needs and hand it over as an export.
Shellie calculates no invoice; the cost server is not changed.

## What changed

- **A dream is its project's cost, and billable.** A dream's ledger record now carries the organization and project
  of its repo and the dream's id (`dreamOf` in `src/main/ledger/attribute.ts`, from the worktree path
  `<dreamsDir>/<repoId>/<dreamId>/wt`). The first ledger pass after the update fills them on stored dream records
  that still have their input line, and makes them billable (the sweep in `LedgerService`; the one change a frozen
  level allows, the level stays `dream`). The setup's model test, which runs in the dreams folder without a dream,
  stays not billable. Dream records are still never sent to the cost server.
- **The report** (`src/main/ledger/report.ts`):
  - a dream sits under customer › project › "Dreams" › "Dream <id> (<repo>)" (with the name of the task made from
    it, when one was). A dream's id is unique in its repo only, so the repo goes with it everywhere (`dreamKey`);
  - a bot's run on a pull request or a build sits under its project as "Pull requests and builds" › "Bot: <name>";
  - both were in "Not linked to a task" before. A dream or run whose project is not known stays there.
- **Kinds.** Every record has a kind derived from its attribution (`kindOf`): `person` (a task; also a task without
  a connection, stored at repo level), `bot`, `dream`, `brain`, `other`. `CostReport.totals.kinds` splits the total,
  with the bot runs (distinct sessions of billable bot requests) and the dreams (distinct ids) counted.
- **Cost page:** under the totals a line "People's tasks · Bots (n runs) · Dreams (n dreams) · Brain · Other AI use".
- **Exports:**
  - Summary gains a `kind` column; Every request gains `kind`, `bot or dream`, `session` and `developer` (at the
    end, so existing sheets keep working). The session is read from the ledger's input lines
    (`LedgerService.lookup`), not stored on the record: a stored field would change every record's sent hash.
  - New **Work items** file (`workItemsCsv.ts`, `workItemTasks.ts`, `time/periodTime.ts`): a line per work item
    with person hours (active time in Shellie), hours per agent, booked hours, the estimate Shellie keeps, AI cost
    by kind and its total, requests, bot runs and tasks; then the project's lines that are no work item, "Not
    linked to a task" and "Total". Person and agent time are never merged. A work item with time and no AI request
    still gets a line.
- **What a figure is made of:** the owner's rule that every figure says what it counts. The Cost page has a help
  button (`components/ui/HelpTip.tsx`, the `?` Shellie already had) by each total, the kind line, the Cost column
  and the exports, with the texts in `components/cost/costInfo.tsx`. `HelpTip` now opens above its button when the
  text would run off the bottom of the window.
- **Home:** a dream's billable cost counts in "AI cost" and on its project, like a bot's run, without adding a task.
- Telemetry: `cost.export` has the value `workItems` for `kind` (`docs/telemetry.md`).

## Decisions made while building

- A dream's name is the name of the task made from it; proposal titles are not kept after a dream closes, so most
  dreams show their id alone.
- The kind `other` is called "Other AI use", not "Not linked": the "Not linked to a task" tile also holds a dream or
  bot run without a project, so the two figures differ and must not share a name.
- The Work items file has a `cost EUR other` column, so its kind columns add up to its total on every line.
- Shellie marks sessions not billable, never a whole task. In the Work items file, with "Billable only" on, a task
  whose AI use in the period is all marked not billable is left out with its hours; a task with some billable use
  keeps all its hours.
- The estimate is the baseline Shellie keeps per work item; Azure DevOps is not asked at export.
- Custom bots show their id in the report; ready-made bots their name.

## After the review of the whole branch

A fresh review found no critical problem and four important ones, all fixed with a test first: dreams of two repos
sharing an id counted and named as one; grouped by Task, the summary put dreams and bot runs of two customers on one
line; "Billable only" kept the hours of a task whose AI use was all own work; the tasks column counted tasks that
did nothing in the period. Also fixed: a half cent rounded differently in the Work items file than on the page, and
a removed repo's name lost when a stored dream was filled.

Left as they are (minor): dream names come from a journal that keeps the newest 100; custom bots show their id.

## After the cleanup pass (/simplify)

- One rule says where a record belongs (`placeOf` in `report.ts`: customer, project, line, row); the report's rows
  and the Work items file both follow it, and the bot-run and dream counting is one function (`countedOf`).
- A first version added its own information button; it is gone, `HelpTip` does the job.
- The dream fill is part of the general merge of a stored and a new record (`dreamFilled` in `attribute.ts`), so a
  record read again is filled in the same pass.
- The report's lookup reuses the last ledger pass's attribution context instead of building one per read.
- `WorkItemTask` lost a `billable` field that was always true; a work item's number is read by the ledger's own
  `workItemNumber` (an empty id was a work item 0 in the export).
- Not done: `TimeStore.summarize` and `periodTime` still compute a task's open active time each (outside this
  change's files); `ReportNames` still carries the two lookups beside the names; a plural helper that does not
  group thousands was not used for "1,038 runs".

## Verified

- `npm run typecheck`, `npm run lint`; the ledger, home, time, handler and Cost page tests.
- In the running app (scratch data: eleven hand-made ledger records for two customers, plus this computer's own
  transcripts as unlinked use; dark and light; 1440 × 900, 1200 × 760 and 960 × 600): the rows for dreams and
  "Pull requests and builds", the kind line, every help text inside the window (again after the cleanup pass), the three export buttons.
- The three files were produced from that scratch ledger by the same functions and read as text: columns, the
  formula guard on a title starting with `=`, and each file's total equal to the page's (€1099.55).

## Known gaps

- The save dialog cannot be driven, so the saved files and their "Saved …" notice were not seen in the app; the
  files were produced by calling the export functions on the app's ledger.
- Time in the Work items file was checked with a hand-made task in tests and in that script, not with a real task
  that had measured time. A real dream, a real bot run and the fill of real stored dream records were not run.
- With a cost server connected, Shellie's billable total is larger than the server's by the dreams.
- A stored dream record without its input line (a torn `inputs.jsonl`), of a removed repo or of a repo without a
  connection stays "Not linked to a task" and, when it has no dream id, not billable.
- Time is only known for tasks that still exist; a removed task's line has empty time cells.
- The Total tile's "in tasks · outside" line counts bots, dreams and the brain as "in tasks".
- Other screens do not explain their figures with a help button yet; they get it when next built or extended.
- Comma-separated with a dot decimal (a Belgian Excel may want semicolons); Windows by CI only.
