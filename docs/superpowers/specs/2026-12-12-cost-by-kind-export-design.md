# Cost by kind of work, and an export a business can calculate from

Date: 2026-12-12. Brainstormed with the owner in a Claude Code session.

## Intent and why

The owner's company (a consultancy) sells fewer hours because agents do part of the work. It wants to invoice
customers for AI cost and for the work agents do, not only for people's hours. The owner's ruling: **Shellie does
not calculate the invoice.** Shellie captures what the business needs to make that calculation and hands it over
as an export. The cost server is not extended now (the owner is not sure it belongs in Shellie; other solutions
may come).

Today the Cost page's report and its two CSVs cover a person's task sessions and a bot's run on a work item well.
Dreams and bot runs on a pull request or a build disappear into "Not linked to a task", the export does not say
what kind of work a line is, and cost and time live in separate exports.

## Goals

1. Every kind of AI work on a project shows under that project: a person's task sessions, bot runs (also those on
   a pull request or a build), dreams, and the brain. The owner: dreams and pull-request bot runs count as the
   project's cost ("Yes, absolutely. That should be included").
2. The exports say what kind of work each line is, so a business can split human-led from autonomous work.
3. One export per work item with person time, agent time and AI cost together.
4. The Cost page shows the period's total split by kind at a glance.

## Non-goals

- No invoice, markup, rate card or price per agent hour in Shellie.
- No change to the cost server, its record shape or what is sent to it. Dream records stay unsent.
- No new graphs beyond the split by kind (customer trends, model mix: later, if asked).
- No new capture of output (commits, lines, pull requests merged) or of attended versus unattended agent time.

## Anti-goals

- A total that changes meaning silently. If a figure on the page starts to include dreams, the page says so.
- The exports and the page disagreeing: each export adds up to what the page shows for the same period and filters.
- Budgets changing. They count every request whatever its attribution, and stay as they are.

## Constraints

- The ledger's attribution only goes up and task, brain, dream and bot levels are frozen
  (`src/main/ledger/attribute.ts`). Stored dream records know only `repo`.
- A change of the billable rule reaches stored records through the existing sweep (as bot records did,
  `docs/changes/2026-12-07-bots-owner-decisions.md` §4), for records that still have their input line.
- CSV rules of `src/shared/csv.ts` and `report.ts` stay: formula text written as text, byte order mark, saved
  through main's save dialog.
- Telemetry stays in sync with `docs/telemetry.md`.

## Approaches

1. **Extend the ledger report and its exports (chosen).** The ledger already holds every request with its
   attribution; the report (`src/main/ledger/report.ts`) is the one place that groups it. Give dreams and
   pull-request bot runs a place under their project, add the kind to rows and CSV lines, add one per-work-item
   export that joins the time store. One source, so page, exports, Home and the timesheet keep agreeing.
2. **A separate "billing export" beside the report.** A new module that reads ledger, time store, bot runs and
   dreams and writes one big file. Rejected: a second grouping of the same records that can disagree with the page,
   which the cost work of 2026-11-29 removed on purpose ("one number").
3. **Send more to the cost server and report there.** Rejected by the owner for now.

The owner handed the how to Claude; approach 1 is Claude's pick.

## Design

### Kinds

Every ledger record has one kind, derived from its attribution, never stored:

| Kind | Attribution | Label |
|---|---|---|
| `person` | `task`, and a `repo` record whose input line names a task (a task without a connection) | People's tasks |
| `bot` | `bot` | Bots |
| `dream` | `dream` | Dreams |
| `brain` | `brain` | Brain |
| `other` | every other `repo` record, `none` | Other AI use |

A task without a connection has no customer, so its cost stays in the "Not linked" rows, but it counts as
`person` in the split by kind and in the `kind` column.

### Where records land in the report

- **Dream**: under its repo's customer and project, as a row "Dreams" at work item level, with a row per dream
  below it. A dream has no title of its own: the row says "Dream <id>" (the id is `<date>-<n>`), followed by its
  first proposal's title when the dreams journal still knows it ("Dream 2026-12-10-2: Cache the sprint read").
  Dream records carry `organization`, `project` and `dreamId` on their attribution (optional fields, from the
  repo's connection and the worktree path `<dreamsDir>/<repoId>/<dreamId>/wt`). The sweep fills them on stored
  dream records that still have their input line; the level stays `dream`, so the frozen rule holds for levels
  and this is the one allowed fill. Dream records are never sent, so the sent hash is not touched. A record
  that cannot be filled (no input line, repo gone, no connection) stays "Not linked".
- **Bot run with no work item** (a pull request, a build) whose connection is known: under its customer and
  project, as a row "Pull requests and builds" at work item level with "Bot: <name>" below it. A run with no
  connection or an unknown bot stays "Not linked".
- Task, bot-on-work-item and brain rows stay as they are. Rows that are no task still do not add to the task count.

### Billable (Claude's call, see "Calls made")

A dream record becomes billable, like a bot's run: it is agent work on the customer's project, and the page's
default filter is "Billable only", so a not-billable dream would be hidden from the overview the owner asked for.
Brain stays not billable. Dream records are still never sent to the cost server (`serverRecord` unchanged).
Stored dream records become billable through the sweep.

Places that read billable cost and what they do: the cost report and CSVs include dreams (above); Home's "AI cost"
tile and its per-project split count a dream on its project, like a bot run, without adding a task; task chips, the
Week page and the timesheet are per task and leave dreams out; budgets unchanged.

### Cost page

Under the four totals, one line splits the period's total by kind, in the report's current filters:

```
Total €412.30    Billable €380.10    Requests 9,214    Not priced 12
People's tasks €301.20 · Bots €64.50 (38 runs) · Dreams €14.40 (6 dreams) · Brain €21.80 · Not linked €10.40
```

A kind with nothing in the period is left out; with "Billable only" on, Brain and other not-billable parts are not
in the line (as they are not in the total). Runs are counted as distinct bot runs with a record in the period,
dreams as distinct dream ids; a bot run is a distinct session id among the billable bot records (tries and asks
are not billable and do not count). When no id is known for a kind's records the number is left out.

The page says what changed where a figure grows: the kind line itself names Dreams, and the Billable total's
hint reads "tasks, bot runs and dreams". Home's "AI cost" tile gets no note. With a cost server connected, the
billable total is now larger than what the server holds by the dreams; that difference is accepted and written
in the change note's known gaps.

### What a figure is made of (owner's rule, 2026-12-12)

The owner: a new or extended screen always has an information icon by its figures, so the person can read what the
hours or tokens are made of. "It should always be clear for the user what they're looking at."

(As built: Shellie already had `HelpTip`, a `?` button with a popover, which is used instead of a new component; it also opens on hover.) The design as written: Shellie has no such control yet. This work adds one shared component: a small information button that opens a short
text on click and on keyboard focus plus Enter (not hover only), closes on Escape, and is named for screen readers
("What Billable counts"). The Cost page gets one on:

- each of the four totals (what Total, Billable, Requests and Not priced count, and what they leave out);
- the kind line (what each kind is: a person's task sessions, a bot's runs, dreams, the brain, not linked; that
  tries and asks of a bot and the brain are not billable);
- the report's cost column (list prices and the euro rate, priced when the request was made);
- the export control (what each of the three files holds, and that hours in "Work items" are the person's active
  time and the agents' own time, with OpenCode's an estimate).

The texts are plain sentences, kept beside the component that shows them. Other screens get the icon when they are
next built or extended, not in this work.

### Exports

**Every request (existing CSV)** gains columns, added at the end so existing sheets keep working: `kind`,
`bot or dream` (the name, empty otherwise), `session` (the tool's session id), `developer`. The session id is
not stored on the record: a stored field would change every record's sent hash and re-send the whole ledger, and
would reach the cost server. The export joins it from the ledger's input lines (`Input.s` in `inputs.jsonl`);
a record without an input line has an empty cell. Customer and project are filled for dreams and pull-request bot runs as placed above.

**Summary (existing CSV)** gains a `kind` column; its lines for dreams and bot rows follow the report's rows.

**Per work item (new CSV, "Work items")**: for the report's period and filters, a line per customer, project and
work item (plus one line per project for "Pull requests and builds", "Dreams", "Brain", and one for tasks without
a work item), with:

- work item id, title and type; customer; project
- person time: the person's active seconds on its tasks in the period, in hours (two decimals). Active, not the
  Week page's realistic time, which already merges agent time and would count agent hours twice beside the
  agent columns
- agent time per tool (Claude Code, Copilot CLI, OpenCode est.), in hours, same period
- booked hours (booked at Finish in the period), as the timesheet says it
- estimate in hours and its source, when known
- AI cost in EUR split by kind: people, bots, dreams, brain, other (only on "Not linked"); and the total
- requests; bot runs; tasks

Time comes from the time store for the tasks on the line and falls inside the period by day. A work item with
time in the period but no AI request still gets a line. "Billable only" leaves out the time of tasks marked not
billable, as it leaves out their cost. Time is only known for tasks that still exist: bot, dream and brain lines
and removed tasks have empty time cells, not zero. It ends with
"Not linked" and "Total" lines so cost adds up to the page.

The Cost page's export control offers the three files.

### Telemetry

`cost.export` gains the new file as a value of its existing property; no new event. `docs/telemetry.md` updated.

## Calls made (Claude's, for the owner to correct)

- Dreams become **billable**. The owner said they count as the project's cost; whether a customer is invoiced for
  them is the business's choice, made in the spreadsheet with the `kind` column.
- Dream records are still **not sent** to the cost server.
- New columns go at the **end** of the existing CSVs.
- The kind line on the page is text, not a chart.
- The information icon opens on click or Enter, not on hover alone, and only the Cost page gets it in this work.
- Old dream records get their project and dream id from the sweep, where the input line still exists.
- The session id is joined from the input lines at export, not stored on the record.
- Person time in the export is active time, not realistic time.
- A task without a connection counts as People's tasks in the split, though it has no customer.

## Left to the builder

- Names of types and functions, how `ReportNames` carries repo, dream and bot names, the exact column headers.
- How the per-work-item export reads time per day (the Week page's reader or the time store directly).
- Tests, the change note in `docs/changes/`, and a check in the running app with scratch data.
