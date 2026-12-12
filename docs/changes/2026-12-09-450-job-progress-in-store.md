# A brain job's steps live in the store, next to Ask's

Issue #450, branch `agent/issues/450-brain-job-progress-adds-a-second-progres`. Found by the nightly review of #448.

## What changed

- **One channel**: main sends a running job's steps on `ask:progress` under `brainJobKey(jobId)` (`brain-job:<id>`,
  `shared/askProgress.ts`), like the brain's and the dreams' asks. The `brain:jobProgress` event is gone.
- **Kept in the store**: App's one `ask:progress` listener writes them to `askProgress`. `useJobProgress` (one listener
  and one copied Map per running Activity row and per Share card) is gone; LiveStep and the Share card's SyncLine read
  their job's key. A row or card that mounts mid-run shows the latest step at once instead of waiting for the next.
- **Dropped when the job ends**: `useBrainState`, on each `brain:get` answer, calls the store's `dropJobProgress` with
  the brain's jobs that are not running. Nothing to drop leaves the state as it was.
- `stepCount` stays in `jobProgress.ts`. What the steps say and main's once-a-second throttle are unchanged.

## Verified

typecheck, lint, the whole Vitest suite. New cases: the store drops ended jobs' keys and keeps running jobs, `brain:`
and `dream:` keys; `useBrainState` drops ended jobs' steps; an Activity row shows a stored step on its first render;
the Share card shows the latest step after it is closed and opened again mid-run.

## Not verified

- Not run in the app, nor on Windows.
- Steps of a job whose brain page is never opened again stay in memory until the app restarts (no `brain:get` for it).
  They are small: at most 40 steps per job.
