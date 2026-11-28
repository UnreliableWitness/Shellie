# Stop on a brain's jobs

Date: 2026-11-29. Step 6, the last, of `docs/superpowers/specs/2026-11-28-ask-everywhere-design.md` (the owner's
sweep of thin features); plan `docs/superpowers/plans/2026-11-29-ask-step-6-stop-jobs.md`.

## What changed

- A brain's job that is waiting or under way (adding a source, a long read, a lint, a settle) has **Stop** on its
  row in Activity; a long read has it on its own row too ("Stop the long read on …").
- A stopped job reads **stopped**, not failed (not red), with "Nothing was changed." and **Try again**. A stopped
  capture stands for its source under "Needs you"; a stopped long read stays in its list with "Stopped. Nothing
  was written." and Write.
- What a stopped job had written to the brain's folder is set aside, so the next job does not commit it as an
  edit made by hand.
- A failed long read says "The last try failed." with **Show in Activity**, which opens Add (it said "see
  Activity in Add").

## How it works

- `BrainJob.status` gains `stopped`. `BrainJobRunner.stopJob(brainId, jobId)` (`src/main/brain/jobs.ts`): a
  waiting or paused job leaves the queue (a queue paused at the cap goes on once its last paused job is gone);
  the job being started or run is stopped through an `AbortController` made when it is picked, so a Stop also
  counts while it waits for the brain's lock or pulls a shared brain. Its run is ended through `runWithInput`'s
  `signal` (the process tree is killed, Windows included). Once the run's result is being kept (its state and
  commit) the job can no longer be stopped: it ends done, never "stopped" with its result kept.
- `discardJobOutput` (`brainHandlers.ts`), the runner's `discard`: the changed files among the job's output paths
  (pages, index, log, long reads, the brain's state files) go into a stash in the brain's own git, "Shellie: what
  a stopped job wrote". Nothing is thrown away: a page edited by hand while the job ran can be got back from it.
  Sources are left alone.
- A stopped settle counts as ended ("Stopped"), so it is not taken up again at the next start; Settle offers it
  again.
- IPC `brain:stopJob`. Stopped jobs leave the job list like finished ones. Telemetry action `stop-job`.

## Rulings (Claude's)

- Set aside, not thrown away: a hand edit during a run is not lost. Cost: stashes add up in a brain's git.
- The Settle view's own rows get no Stop; its jobs are stopped from Activity.
- "Show in Activity" opens Add; it does not scroll to the job's row.
- The book's sync and background passes offer no Stop.

## Verified

- `npm run typecheck`, `npm run lint`; the renderer tests and the main tests for brain, IPC and shared pass (3747
  in the last run).
- A fresh reviewer read the change: its critical finding (a first long read's new folder made putting back fail
  as a whole) and its important ones (a Stop during the commit read "nothing changed"; stopping the last job
  paused at the cap left the queue stuck; a Stop before the lock was ignored; a Stop during a pull came back; a
  stopped settle came back at the next start) are fixed, each with a test.
- In the running app on macOS, dark and light, the free OpenCode model only (before those fixes): a capture
  stopped while capturing (no page, nothing uncommitted, no commit for it) and run again; a waiting job stopped
  while another ran (never ran); a long read stopped while written (no commit); a failed long read with Show in
  Activity; Activity with stopped, failed and done rows. That check found a stopped capture shown as "not
  captured yet" instead of stopped; fixed.

## Known gaps

- The fixes after the review and the app check were not seen in the app. Windows was not run.
- Some tests were written together with their code, so not seen failing first: putting back a stopped job's
  output, a stopped long read's words.
- A brain's git keeps one stash per stopped job that had written something.
