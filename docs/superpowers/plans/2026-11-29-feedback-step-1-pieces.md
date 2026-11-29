# Feedback pieces, step 1: the pieces

**Spec:** `docs/superpowers/specs/2026-11-29-feedback-pieces-design.md`, step 1.

## Tasks

1. `src/renderer/components/ui/LoadState.tsx`:
   - `Loading({ text, delayMs = 400 })`: renders nothing until `delayMs`, then `<p class="load-line" aria-live="polite">`.
   - `Empty({ title, note?, children? })`: the why and the next step (children are its actions).
   - `Failed({ what, details?, onRetry?, busy? })`: `role="alert"`, "`what` could not be read." is the caller's
     sentence as given; Try again; Details toggles the raw text with Copy details (`clipboard:write`).
   - `Stale({ what, at, onRetry })`: "Showing `what` as of HH:MM. It could not be read again." + Try again.
   - `LoadState<T>({ query: { value, error, reload }, what, details?, loading?, isEmpty?, empty?, children })`:
     value null + error → Failed; value null → Loading; value + error → Stale above children; isEmpty(value) →
     empty; else children(value).
   - Tests: delay, each branch, Try again calls reload, Details shows and copies.
2. Notices merge: `notify` with the same level and message as one on screen bumps its `count` and `at` (timer
   restarts); the corner shows ×n. `Notice` gains `count?`, `at?`, `details?`. `notify(level, message, action?,
   details?)`. Tests in store and Notices.
3. `tryInvoke(run, notify, what?)`: with `what`, the notice says `what` and carries the raw text as details. Test.
4. Main's notice carries `go?: NoticeGo` (`{ kind: 'setup' | 'task' | 'done', taskId } | { kind: 'settings',
   section }`); App turns it into the action (Open setup, Open the task, Open the Done page, Open Settings). Set on
   setup failed, time not written, capture off. Tests: App maps; handlers send it.
5. Change note, telemetry unchanged (no new events).
