# A dream's ask uses the shared selected-quote hook

Date: 2026-11-29. Issue #416, branch `agent/issues/416-dreamask-keeps-its-own-copy-of-the-share`.

## What changed

- `DreamAsk` (`src/renderer/components/dreams/DreamAsk.tsx`) takes its quote through `useSelectedQuote`
  (`components/ask/useSelectedQuote.ts`), the hook the brain's ask has used since #411. Its own copy of the
  selection reader, the `selectionchange` listener and the last-selection ref is gone, so a fix to how a quote is
  taken is made once.
- One small difference: a selection now outlives the focus moving to another control of the ask area (Undo, Redo,
  Show what this changed) before the box gets it. The old copy forgot the selection as soon as the focus was
  anywhere but the box. This is the rule the brain's ask already had.

## Verified

- New test in `src/renderer/screens/DreamScreen.test.tsx` (selection, focus on Undo, selection cleared, then the
  box): failed before the change, passes after. The existing quote tests pass unchanged.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Known gaps

- Not seen in the running app; Windows not run.
