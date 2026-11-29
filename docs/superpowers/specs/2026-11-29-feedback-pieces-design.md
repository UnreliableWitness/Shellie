# Feedback pieces: loading, empty, failed, and notices

Date: 2026-11-29. Group 3 of the underdeveloped-features sweep. The owner picked approach 1 ("shared pieces, then
fix the worst ten") and approved the mockups ("Ok"): canvas https://claude.ai/artifact/QYitjdh5QGvs3EjqTSboGw,
page Feedback (`States`, `Notices`).

## Why

An audit of every screen (2026-11-29) found failures that read as facts (a brain's log "is empty" when it could
not be read; €0 and 0m while loading; settings "Loading…" for good), about ten errors with no way out, raw
internal text in notices, the same notice stacking every five minutes offline, and background notices that point
somewhere without a button. There are no shared pieces: twelve local empty styles, three spellings of Loading.

## Goals

- One piece for what a band shows before and instead of its content:
  - **Loading**: nothing for the first 0.4 s, then a quiet "Reading …" line (`aria-live="polite"`); figures show
    "–", never €0 or 0m.
  - **Empty**: why, and the next step (a button or a link).
  - **Failed**: in plain words what could not be read ("The log could not be read."), Try again, and Details (the
    raw text, with Copy details). A view that already showed data keeps it and says "Showing … as of 14:05. It
    could not be read again." with Try again.
- Notices:
  - **Merge**: the same level and text while the notice is up counts (×3) and restarts its timer.
  - **A button from the background**: main's notices may name where they lead (setup of a task, the task, the
    Done page, a Settings section); the renderer turns that into the button. A notice with a button stays.
  - **Plain words first**: a call site may name what it was doing; the notice says that, the raw text goes behind
    Details.
  - **Said once**: a failure shown in place with Try again adds no notice.
- Wording: "could not be read / saved / started"; never "Failed to" or "Error:". Busy buttons say what they do
  ("Saving…") and stay off until done.

## Non-goals

- Rewording all ~280 errors thrown in main. Only the places this project touches get plain words.
- Skeletons or spinners. The quiet line is the loading state.
- A notice history or centre.

## Anti-goals

- More noise: a state piece must not add notices; merged notices must not grow forever.
- Hiding a failure: nothing turns a failed read into an empty or zero value.

## Approaches

1. Shared pieces, then the worst ten (picked). 2. Pieces only, adopted when a screen is next touched. 3. Every
place at once (~60 spots). 1 fixes what is felt now and gives new screens the pieces; 3 is a slow, wide diff.

## Steps (each releasable)

1. **Pieces**: `components/ui/LoadState.tsx` (`Loading`, `Empty`, `Failed`, `Stale`, and `LoadState` that picks
   one from `{ value, error, reload }` as `useLiveQuery` returns it); notices merge, take `details`, and main's
   `notice` event takes an optional `go` target; `tryInvoke(run, notify, what?)`. Main's notices that point
   somewhere get their `go` (setup failed, time not written, capture off).
2. **Brain, Settings, Home**: Brain page keeps a loaded brain on a failed refetch (Stale); the log, history and
   wiki show Failed, not empty; settings sections Failed with Try again; Home's poll shown once in place, not a
   notice per try; PrBand Try again.
3. **The rest of the ten**: Week, SprintBand, Sprint, ChangesTab, DiffView, BrainPage, WikiRootPicker,
   AgentsSection get Try again; Stats/Budget/Cost bands and the Usage/Time panels show loading and failed; Finish
   says when review comments could not be read; Setup's "Task not found" gets a page and a way back, Retry gets
   busy, a failed step list says so; the work item picker says it once.

## Left to the builder

- Exact copy per place, within the wording rule.
- Which raw errors from main need a plain sentence at their call site.
