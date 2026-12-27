# The rules for staged ways live in shared code

Issue #713, branch `agent/issues/713-main-decides-ways-that-go-in-by-themselv`.

Main decided which staged ways go in by themselves (`src/main/brain/ways/byItself.ts`) and counted the Ways tab
(`brain:ways:count`) with `reviewRows` and `clash` from the renderer's `reviewRows.ts`, next to the look screen's tick
helpers. A change made for the screen could silently change what main writes to the brain.

- `ReviewRow`, `reviewRows`, `clash` and `lookOrder` moved, as they were, to `src/shared/waysReview.ts`. Main and the
  renderer import them from there.
- The screen's tick and row-state helpers (`Ticks`, `firstTicks`, `RowState`, `hasWords`, `rowStates`, `tickRow`) stay in
  `src/renderer/components/brain/ways/reviewRows.ts`, which does not re-export the moved code.
- `src/shared/waysReview.test.ts` holds the moved tests, a few direct `clash` and `lookOrder` cases, and a check that no
  file main or shared runs imports from `src/renderer` (tests may still borrow the renderer's fixtures).

Nothing changes for users: no rule, row order, tick or by-itself decision changed, and no telemetry.

## Not verified

- The app was not run; the move is covered by the unit tests and typecheck only. Not checked on Windows.
