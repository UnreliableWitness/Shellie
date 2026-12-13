# The brain's run log

Step 1 of "Brain › Sources and Settings": a record of every run a brain does on this computer, which the 14-day strips and the "this week" figures of the coming Sources and Settings pages read. Nothing is visible yet. Spec: `docs/superpowers/specs/2026-12-13-brain-sources-and-settings-design.md` (the run log section); plan: `docs/superpowers/plans/2026-12-13-brain-run-log.md`.

## How it works

- **One file per brain** in Shellie's data folder, `<userData>/brain-runs/<brainId>.jsonl` (`src/main/brain/runLog.ts`), never in the brain's folder, so it makes no commit and is not shared. One JSON line per finished run: `id`, `brainId`, `channel`, `outcome`, `startedAt`, `at` (end), `sessionId`, `byHand`, `agent`, `counts` (`BrainRunSchema` in `src/shared/brainRuns.ts`).
- **Channels**: wiki, files, dreams, team, sessions, keeper, azure, tidy, longreads, digest, pictures, ask, settle, other. **Outcomes**: changed, nothing, failed, waited (stopped at the daily budget), stopped (by the person).
- **Kept 90 days.** Older lines are dropped when the file is next written (at most once a day per brain) and never read. A second line with the same id replaces the first when read. All calls for one brain go through one queue, and a write that fails is reported with `console.error`, never thrown into the job, refresh, read or sync it logs.
- **Who writes** (`src/main/brain/runRecorder.ts`, `recordRun`):
  - Brain jobs, when they end (done, failed, stopped) and once per day while paused at the budget (`waited`). The channel comes from the job's kind (`channelOfJob`: capture files, lessons sessions, tidy and lint tidy, write longreads, and so on; a sync is `wiki` when a refresh queued it, else `files`). A done job whose result is "Nothing to re-evaluate" or "nothing to tidy" is `nothing`. A job that ends after its brain was deleted is not logged (the recorder drops any run of a brain the store no longer has), so a deleted brain's log does not come back.
  - **`byHand`** means a person's own action started the run, not Shellie by itself; it is not the background lane. A job carries it when queued with `byHand` (`BrainJob.byHand`): Run now (and the book job it queues in the background), adding files or text with capture, Tidy, Write, Settle and its Retry, removing a source (its retract), and the sync Share asks for. Shellie's own jobs are not by hand: the scheduler's digest, the sync and pictures job after a refresh, the lint after a capture, settles from the settle hooks, lessons at task finish, picture follow-ups, automatic tidy and long reads, the book pass, and note captures and pick-ups after a pull. A job queued again after a clash keeps its `byHand` and `cause`. When the person asks for a job that is already waiting or running (Tidy, Write, Settle, Run now's book job, Share's sync), nothing new is queued and the pending job is marked by hand (`markByHand`).
  - **`agent`** says an AI agent ran for the run: true for every brain job that ended (done, failed, stopped, or turned failed after a clash) and for an Ask that was answered, failed or stopped; false for the wiki refresh, Azure reads, syncs with colleagues, dreams, keeper answers and every `waited` line. A line written before it was kept reads as false.
  - The wiki refresh (`brain:refresh`): changed or nothing, with added, changed, removed and pictures counts; by hand unless the scheduler or task setup ran it. A brain with no wiki chosen logs no refresh (the page shows it as not set up).
  - The Azure read (by hand when the button started it), the sync with colleagues (`team`: a pull that received something, a push with how many it sent; a failure once per day and direction; by hand only from Sync now), a dream's brain part once every proposal is added or skipped, a keeper proposal answered (accepted changed, declined nothing), and Ask (an answer changed nothing; also waited and stopped).
- **Tokens and euros per run** are not stored: `brain:runs` reads them from the cost ledger each time (`withTokens`, `src/main/brain/runTokens.ts`). A run with a session gets its brain's records of that session; runs sharing a session (Ask resumes one) split them by start time. Only a run whose agent ran (`agent` true, outcome not `waited`) takes records, whatever its channel. Such a run without a record of its session (a failed or timed-out job has none, and the ledger may no longer know an old one) gets the brain's records with no session claimed between its start and two minutes after its end; so a refresh's sync that failed, logged on `wiki`, keeps its tokens, while the refresh line itself never takes a job's. A record no run takes stays unassigned (the page's "other").
- **`brain:runs`** (`src/shared/ipc.ts`, handler in `brainHandlers.ts`) gives a brain's runs of the last 90 days, sorted by their end (`at`), oldest first, each with `tokens` and `costEur`, and `since` (the earliest `at`, null with none). It waits for the ledger to have loaded. An unknown brain throws "Unknown brain".
- **Deleting a brain** (also leaving a shared brain with "delete") removes its log. Archiving keeps it.
- The readers the pages will use are in `src/shared/brainRuns.ts`: `dayStrip` (one mark per local day, worst news first), `weekRuns` (today and the six days before), `sumCounts`.

## Verified

- `npm run typecheck`, `npm run lint`, and the full `npm test` (8415 tests, renderer included) pass after the final review's fixes.
- In the dev app (fresh data folder, own debug port, mock keychain) on 2026-12-13: connected the Azure DevOps test project, created a brain on its project wiki, called `brain:refresh` twice over the debug port, as the Refresh button does (the button itself was not clicked). `brain:runs` gave two `wiki` runs, the first `changed` (added 5), the second `nothing`, both by hand, 0 tokens. The brain's file held those two runs; the brain's `git log` had only "Brain created" and the refresh's own mirror commit, and the log file is not in the brain's folder. Deleting the brain removed the file. No agent job ran (the brain's capture-after-refresh and tidy options were off; the app ran under one minute; no `claude` or `opencode` process was started by it).
- The daylight-saving test for `dayStrip` sets `TZ=Europe/Brussels` at run time and checks the offset first; vitest's worker honours it.

## Known gaps

- The run log is per computer: a colleague on a shared brain does not see this computer's runs, and a reinstall or a new computer starts empty.
- The strips start empty and fill from the day this ships; nothing is rebuilt from git.
- Capture and tidy runs carry no counts (the job tells nothing countable); a pull records that something was received, not how many commits.
- A failing sync with colleagues is one line per day and direction, so the number of failures is lost (the day still shows failed).
- A job replayed after a clash is logged once, under its new job: the first run's line keeps the outcome it ended with.
- Only the job at the head of the queue logs `waited` when the budget stops it; the jobs queued behind it are not counted.
- While signed out of Azure, the hourly read can add up to 24 failed Azure lines a day.
- A dream's run starts at the press that closed its brain part, not when the dream began.
- Task setup's wiki refresh counts as not by hand. Other person's actions that start a pull or push (a scrub of a held brain, a hand-over or take-over) log it as not by hand; only Sync now is.
- Tokens are approximate for runs matched by time window, and when the ledger no longer knows a record's session (its input line is gone) the record falls back to the window.
- Never seen for real: job, Azure, sync, dream, keeper and Ask runs (tests only, to keep to no extra AI cost), and anything on Windows.
