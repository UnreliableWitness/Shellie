# Brain: Sources and Settings pages

Date: 2026-12-13. Status: approved by the owner on 2026-12-13 ("Approved"), including approximate tokens per kind and the run log per computer.
Mocks (approved layout): https://claude.ai/artifact/4kz2SY2MMtaRfw5E8nKpuq, boards "Brain › Sources" and "Brain › Settings".
Follows `2026-12-12-azure-facts-in-brain-design.md` (step 3 of its list: the Sources view).

## Why

The brain is fed by many channels (the Azure DevOps wiki, files people add, dreams, colleagues, task sessions, the Brain keeper, Azure) and Shellie does several things to it by itself (tidy, long reads, digest). Today their state is spread over the Add view, Health, History, the Bots screen and a card in Settings › Project › Brains, and most of it is not kept at all: a wiki refresh's result is thrown away, jobs live in memory and are gone after a restart, and nothing says a job waited because the daily budget was reached.

The owner asked for a dedicated page "with rich visualisation and progress and status of all the channels 'into' the brain so that it can be followed up on", approved its mock, and asked for the brain's settings "similarly worked out".

## Goals

- One page that answers, per channel: is it set up, did it run, when, what did it bring in, does it need me.
- One page that answers: who does this brain's work, what does it cost per day, what does Shellie do by itself here and what did that do this week, who shares it.
- Both survive a restart: what they show is recorded, not remembered.
- Every figure says what it is made of (`HelpTip`, the owner's rule of 2026-12-12).

## Non-goals

- Reading repositories, "merged work", the map, feature pages: later steps. Their two "not set up" rows in the Sources mock are **left out** until those steps exist.
- Three figures from the Settings mock, dropped with the owner's agreement (2026-12-13): "would have run N times" for a switched-off automation, "tasks that read the brain / most read page", "opened on the phone".
- No new automation, no change to what any job does, no change to the cost ledger's records or to what is sent to the cost server.
- No new AI cost: both pages only read what is recorded.

## Anti-goals

- A page of numbers that are wrong or silently empty. A figure with no record behind it is not shown; a figure that only covers this computer says so.
- Commit noise in a shared brain: the new record must not make a commit per run.
- A second place for the same switch: each control lives on exactly one page.
- A busier brain. The pages are two more tabs; nothing new appears on Read, Ask or Add (quiet-shell rule).

## Approaches

1. **Two views inside the brain, each a list with a detail panel (chosen).** Sources and Settings join Read / Ask / Add / Explore / History. A row per channel or setting with a status dot, a 14-day strip and its last result; clicking a row shows its story, figures, choices and actions on the right. The owner approved the Sources mock and the split ("Sources: what flows in; Settings: how the brain works").
2. One "Status" page for everything. Fewer tabs, but twenty rows of two different kinds, and the per-source choices and the brain-wide choices get mixed.
3. Keep the card in Settings › Project › Brains and add status lines to it. Cheapest, but the card is already the screen the owner called not worked out, and status of one brain does not belong two levels deep in app settings.

## What has to be recorded first: the run log

Found in the code (2026-12-13): `BrainJob` has no token fields and jobs are kept in memory only (50 per brain); a `RefreshResult` is returned and dropped; the activity list is derived from the last 150 commits and leaves out wiki refreshes, dream adds, keeper records and every run that changed nothing; a job paused at the budget is recorded nowhere. The 14-day strips and most "this week" figures therefore need one new record.

**A run log per brain, per computer**: an append-only file in Shellie's data folder (not in the brain's folder, so it makes no commits), one line per finished run:

- `at` (end time), `channel` (one of the rows below: `wiki`, `files`, `dreams`, `team`, `sessions`, `keeper`, `azure`, `tidy`, `longreads`, `digest`, `pictures`, `ask`, `settle`, `other`),
- `outcome`: `changed` | `nothing` | `failed` | `waited` (stopped at the budget) | `stopped` (by the person),
- `counts`: a small map of plain numbers the channel knows (pages added/changed/removed, files captured, findings fixed, resources changed, changes received/sent),
- `startedAt` and `sessionId` (null for runs with no agent), from which the run's tokens are worked out when asked,
- `byHand`: whether the person started it.

Written at the single place each kind of run ends: the job runner when a job reaches a final status or is paused at the cap, the wiki refresh, a sync with colleagues that moved something, an Azure read, a dream that wrote to the brain, an accepted or declined keeper proposal, an Ask. Kept for 90 days. Days before the log existed show as "nothing" in the strips, and the page says "Recorded since <date>" until 14 days exist.

**Tokens per run.** The cost ledger stays as it is. Found in the builder check: a stored `CostRecord` has no session id, so a run's tokens are the brain-attributed ledger records whose time falls between the run's start and end. This is approximate: an Ask or a wiki refresh can overlap a job, and ledger records arrive a little late. So per-kind figures are shown as "about", day totals always come from the ledger itself (`ledgerToday` and its like) and stay exact, and what could not be placed shows as "other". The owner accepted "about" (2026-12-13). Found while planning: `LedgerService.lookup().sessionOf(recordId)` gives a record's agent session while its input line is known, so a run is matched by its session first and by time only when that gives nothing; tokens are worked out when the page asks, not when the run ends, so late records are counted.

**Where a run ends** (from the builder check; each needs its own hook, and one small lock of its own guards the appends, since not all of these are queued jobs):

- Jobs: `finished()` in `jobs.ts` (three exits), plus the paused-at-budget exit, which does not call it (`waited`). A job later turned to failed by `failJob` is logged once, as failed. A job held back for skills is not a run.
- Job kind to channel: `capture` → `files`; `sync` → `files`, or `wiki` when the "capture after a wiki refresh" switch started it; `lessons` → `sessions`; `tidy` and `lint` → `tidy`; `write` → `longreads`; `digest`, `pictures`, `settle` → their own; `retract` → `other`.
- Wiki refresh: `refresh()` in `brainHandlers.ts`. Its early returns (archived, busy) are not runs; a lock error is `failed`.
- Azure: `readAzure`. Colleagues: the builder finds the one place a pull or push completes and logs only when something moved or it failed. Dreams, keeper proposals and Ask: each in its own service.
- `counts` holds what the channel already knows (a refresh's added/changed/removed, an Azure read's changed/new/removed). Capture and tidy report none today; their rows then show runs and outcome only, and the builder adds a count only where the job's result already has it.

**Shared brains.** The log is this computer's. On a member's computer, a channel that runs on the keeper's Shellie shows "Runs on <keeper>'s Shellie", its last result as far as the brain's own history shows it (History's entries), and no strip. The owner accepted this (2026-12-13).

## Sources page

View `sources` in the brain screen; deep link `focus: 'sources'` with an optional channel. Header: counts of channels up to date / running now / needing you / not set up, and "Refresh all" (starts every channel that can be started and is not running; no agent job is started by it except captures the person already asked for elsewhere, so it starts only: wiki refresh, sync with colleagues, Azure read; one that cannot start, such as Azure while signed out, is skipped and its row says why).

Rows, in three groups as in the mock:

| Row | State comes from | Needs you when | Detail panel: choices and actions |
|---|---|---|---|
| Azure DevOps wiki | `lastRefreshAt`, run log (`wiki`), page and picture counts from the brain's files | the last refresh failed; no wiki chosen | wiki and start page; Refresh now |
| Files and notes you add | Health's `uncaptured`, picture counts, run log (`files`) | files wait to be captured | Capture N files; Add files |
| Dreams | dreams journal (`closed.brain`), run log (`dreams`) | never | Open dreams |
| Colleagues | `BrainSharing` (status, last pull and push, waiting to send), members, keeper | held, unreachable, signed out, a conflict to settle | Sync now; the sharing controls stay on Settings |
| Task sessions | run log (`sessions`), lesson pages counted from the brain's files | never | the existing per-task choice is unchanged |
| Work items and pull requests | `brain/keeper.json` open proposals, run log (`keeper`) | proposals wait | Review N proposals (opens Bots) |
| Azure | `AzureStatus`, `azureLast`, progress event, overviews | signed out, `az` missing, skills below 17, a failed read | the whole Azure section that is in Settings today (environments, Read now, Stop, Open) moves here |

A row not set up shows the hollow dot and one line saying what setting it up gives. "Needs you" is one sentence and one button, as in the mock. Progress (Azure, the picture pass, a running capture) shows as a bar with "n of m" in the panel and "reading now" on the row. The bottom band "What Shellie does with what comes in" keeps four tiles: waiting to be captured, pictures described, tidied this week, agent tokens today.

## Settings page

View `settings` in the brain screen; the ⋯ menu's "Brain settings" opens it. Header: things on / off / needing you, and today's tokens against the budget.

| Row | Switch | Figures (this week, from the run log unless said) | Choices and actions |
|---|---|---|---|
| Agent and model | none | runs by kind (bar), failed runs | agent, model (the OpenCode model control as today) |
| Daily budget | none | tokens per day for 14 days against the budget line (ledger), today by kind (run log, rest "other"), runs that waited for the next day | the budget |
| Tidy small findings | `tidyByItself` | findings fixed, taken back, tokens | Open Health |
| Capture after a wiki refresh | `syncAfterRefresh` | captures run, pages waiting now | Capture now |
| Long reads | `writeLongReads` | written, brought up to date, tokens | Open reading list |
| Weekly digest | `weeklyDigest` | last digest, digests in the last 8 weeks | Open last digest; Write one now |
| Send to my phone | `sendToPhone` | pieces sent | Phone settings (only offered when a phone is connected or it is on, as today) |
| Brain's index in task.md | `contextInTaskMd` | index size in lines | Open the index |
| Agent may read the brain folder | `addDirForClaude` | none | none |
| Sharing | none | changes received and sent, people with their last sync where known | the existing `SharingControls` (invite, hand over, leave) |
| Skills | none | this brain's version, the newest, what waits on an update (from the readiness helpers) | Update skills (the existing diff and Apply) |
| Name and folder | none | pages, sources, pictures counted from the files | name, Open folder, Archive, Delete (with the existing hand-over and confirm steps) |

A switch whose job runs on the keeper's Shellie shows "Runs on <keeper>'s Shellie" instead of the switch, as today. The rule that a switch that does nothing is not offered stays (long reads below skills 10, phone without a phone).

Bottom band "What Shellie will do next, by itself": a time only where one is knowable (wiki refresh and Azure: last run plus a day, or plus an hour after a failure; digest: Monday). Tidy, long reads and pictures say "when there is something to do". The line "Only while Shellie is open" stays.

## What moves

- The brain's card in Settings › Project › Brains becomes one line per brain (name, project, folder) with "Open settings", plus Restore for an archived brain. Create a brain and Join a shared brain stay there.
- The Azure section moves from that card to Sources › Azure.
- `AutoRuns` in the Add view (where "tidy by itself" is switched today) becomes a link to Settings › Tidy; Health stays in Add.
- Nothing else in Read, Ask, Add, Explore or History changes.

## Constraints

- Renderer reads through IPC only; the run log is written in main, behind the same per-brain queue that already serialises a brain's work.
- All figures per brain; the log file is named by brain id and removed when the brain is deleted.
- Window 960 × 600 must work: below the two-column width the detail panel goes under the list (the mock wraps this way).
- Dark and light; the status dot is never the only signal (each row also says its state in words).
- Telemetry: views opened and switches changed as counts only; `docs/telemetry.md` is updated. No channel names beyond the fixed list, no figures.
- Wording as in the mocks: plain sentences, no "sync"/"lint" job names on screen.

## Order of building

1. The run log and its readers (per-day strips, week figures, tokens per run); nothing visible yet except that Daily budget data exists.
2. The Sources page, with the Azure section moved into it.
3. The Settings page, with the card in app Settings reduced to a line.

Each step is its own pull request and ships by itself.

## Claude's calls (the owner can overrule any of these)

- The run log is per computer, not in the shared brain: a commit per run would bury the brain's history. Cost: a member does not see the keeper's runs as a strip.
- The two "coming" rows (Repositories, Merged work) are left out until they exist, though the approved mock shows them.
- "Refresh all" starts no agent job.
- The 14-day strips start empty and fill from the day this ships; no attempt to rebuild the past from git.
- The settings card in app Settings is reduced, not kept in parallel.
- The run log holds 90 days.

## Left to the builder

- The file format and name of the run log, and how runs are matched to ledger records (session id or time window).
- Component structure; whether the strip and bars become shared components (`DailyBars` in `BudgetBand.tsx` and the bots week strip exist but are not exported).
- Exact wording of each row's "needs you" sentence, in the mock's style.
