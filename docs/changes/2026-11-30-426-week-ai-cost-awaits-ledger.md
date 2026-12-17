# Week's AI cost waits for the ledger

Date: 2026-11-30. Issue #426, branch `agent/issues/426-week-s-ai-cost-per-task-callback-5-s-cac`.

## What changed

- `time:week` asks for the week's AI cost once, through an async `aiByTask(bounds)` that returns a map of task id to
  per-day cost, and looks each task up in it. It replaces the per-task synchronous `aiPerDay(taskId, bounds)`.
- `aiByTask` in `handlers.ts` reads the records through the shared `ledger()` accessor, so it waits for the ledger's
  load. One walk over the records per request, same filters as before (task level, billable, priced, in the week).
  The 5 s `weekCostMemo` cache is gone.
- Week refetches on `ledger:changed` as well as `time:changed` (same 5 s throttle).

## Why

Opened right after launch, Week read the ledger before it had loaded: the AI cost column showed €0 and tasks with
only AI cost that week were missing, and nothing refetched when the ledger came in or prices changed. Figures,
prices, the ledger format and the Week layout are unchanged.

## Verified

- New tests: `time:week` asks once for several tasks and puts each task's days on its row; a late answer still
  lands, and a task with only AI cost gets a row; the handler waits for `ledgerReady` before reading; Week reads
  again on `ledger:changed`. The handler and Week tests failed without the fix.
- `npm run typecheck`, `npm run lint`, `npm test` (one unrelated failure in `LoadState.test.tsx`, a clock-format
  test this change does not touch).

## Not verified

- Not seen in the running app, nor on Windows.
