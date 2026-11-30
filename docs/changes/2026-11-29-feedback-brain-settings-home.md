# Feedback, step 2: Brain, Settings and Home say a failed read

Date: 2026-11-29. Step 2 of `docs/superpowers/specs/2026-11-29-feedback-pieces-design.md`; uses the pieces of
`2026-11-29-feedback-pieces.md`.

## What changed

- **Brain**:
  - `useBrainState` (`hooks/useBrains.ts`) keeps a shown brain on a failed read. The page shows "This brain could
    not be read." with Try again when it has none, and "Showing the brain as of …" over a brain it showed.
  - The log (`BrainLog`, now `useLiveQuery` + `LoadState`), history (`useBrainActivity` `failed`/`reload`) and pages
    (`useBrainPages` `failed`/`reload`) say "… could not be read." with Try again instead of "The log is empty",
    "Nothing has been added" or "No pages yet".
  - Main: `readPages` (`src/main/brain/pages.ts`) now fails when `wiki/` exists but cannot be read (no folder is
    still an empty brain), so the window can tell.
- **Settings**: Budgets, Time, Rates, Editor, Cost server, Phone and Brain home say a failed first read in place
  with Try again, no notice, instead of "Loading…" for good. Editor's "Look again" says when it fails and keeps the
  editors found when only the settings read fails. `useCostServerStatus` and `useReaderStatus` return
  `{ failed, retry }` third. `NO_SUBSCRIBE` (`useLiveQuery.ts`) for reads main never reports changes to.
- **Home**: `useHome` sends no notice (the poll added one every 5 minutes) and has `failed`: the pull request band
  says "Your pull requests could not be read." with nothing read, "Showing Home as of …" over a snapshot; a new
  snapshot clears it. A project whose pull requests failed gets Failed with Try again and details; a project Home
  could not reach gets Try again by its note.
- `Stale` shows the day when it is not today, and is busy while trying again.

## Verified

- `npm run typecheck`, `npm run lint`, renderer (2251) and brain main tests (823).
- A fresh review: its important findings fixed (a failed Look again said nothing; Home's line could stick after a
  new snapshot), and the date, busy, the doc comment, the test name.
- In the running app (macOS, dark and light): every section, Home and a brain load as before, nothing stuck. An
  unreadable `log.md` showed "The log could not be read." and Try again brought the log back, with no notice.
  Offline (a dead proxy), Refresh added no notices. That check found unreadable pages and history showing as empty
  (main swallowed the error): pages fixed after it, not seen again.

## Known gaps

- History: main's `brainActivity` still turns git errors into an empty history; unreadable history shows as
  "Nothing has been added".
- A brain whose whole folder is unreadable shows as empty; a deleted brain keeps showing with "could not be read
  again".
- Home offline: main's rebuild succeeds with each project's error, so Home's own Failed and Stale lines are for a
  rebuild that throws; offline shows the project note with Try again. The header can say "Updated just now" over
  that note.
- Brain Read and History show nothing when a later refresh fails over content they showed.
- Settings failures were not produced in the app (their reads are local).
