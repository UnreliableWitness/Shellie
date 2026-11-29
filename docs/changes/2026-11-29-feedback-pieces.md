# Feedback pieces: loading, empty, failed, and notices

Date: 2026-11-29. Step 1 of `docs/superpowers/specs/2026-11-29-feedback-pieces-design.md` (owner's approach 1,
mockups on the canvas's Feedback page); plan `docs/superpowers/plans/2026-11-29-feedback-step-1-pieces.md`.

## What changed

- `components/ui/LoadState.tsx`: `Loading` (nothing for 0.4 s, then a quiet line), `Empty` (why, and the next
  step), `Failed` (plain words, Try again, Details with Copy details), `Stale` ("Showing … as of 14:05. It could
  not be read again."), and `LoadState`, which picks one from `useLiveQuery`'s `{ value, error, reload }` and never
  shows a failure as empty. No screen uses them yet: steps 2 and 3 do.
- `useLiveQuery`'s `reload` reads again without clearing the value it has (Try again on Stale keeps the data).
- Notices:
  - The same level, words and target while a notice is up count (×3, ×99+) and restart its timer.
  - `notify(level, message, action?, details?)`: the raw text behind Details. `tryInvoke(run, notify, what?)`: with
    `what`, the notice says that and keeps the raw text as details.
  - Main's `notice` event takes `go` (`{ kind: 'setup' | 'task', taskId }` or `{ kind: 'settings', section }`);
    the window makes it the button (Open setup, Open the task, Open Settings), keyed by target. Set on Setup
    failed, the time not written on finish, and AI usage capture off.
- Telemetry: a repeat of a notice that is still up is not sent again (`docs/telemetry.md`).

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2233), main and shared tests (3752).
- A fresh review: its two important findings fixed (Try again on Stale threw the data away; two tasks' notices
  with the same words merged into one button), and the telemetry doc, a count screen readers can read, a cap.

## Known gaps

- Not seen in the app: nothing uses the state pieces yet, and the notice changes were not run for real.
- Main's `go` is tested for the time notice only, not for setup and capture; App's `task` target is untested.
- Notices with a button (setup failed, capture off) no longer time out; before, they cleared after 10 to 12 s.
- Copy details gives no feedback when the clipboard refuses. Failed uses `role="alert"`: several bands failing at
  once announce each.
- `Loading` stays hidden if its delay drops to 0 after mounting.
