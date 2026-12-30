# How long the dream token check holds the window

Date: 2026-12-30. Issue #758, branch `agent/issues/758-main-stalls-6-s-at-startup-in-opencode-d`.

## Why

On 1.243.0 one session's main process was blocked for 6.2 s in its first minute inside the synchronous sqlite read of
`OpenCodeReader.dreamTokens` (what dreams and bots used today). Its CPU time was low, so it waited on the file: a cold
or large database, or one OpenCode was writing. Which of these it was could not be told from the stall report.

## What changed

- `dreamTokens` reports each read that opened the database (`onDreamRead`): how long opening, preparing and running the
  query took, the bytes of the database and its log, and the rows read. A read answered from the memo reports nothing.
- The app sends these as `opencode.dreamTokens` (`docs/telemetry.md`): the launch's first read and each read of 1 s or
  more, at most 20 per launch, with the size in a bucket and whether the app had run less than a minute.

- A read that throws (a locked database after its 2 s wait, a broken file) is reported too, always, with `failed: true`.

## Not done, and why

This change only measures; it does not close #758.

The spec also asked to hold back the first read until startup has settled while keeping every caller's result the same.
Both cannot hold at once: the reads in the first minute come from the bots and dreams pages (`bot:get`, `dream:get`), the
limits view and the brain's own day limit (`brainUsedToday`, checked when a brain job starts), not from the schedulers,
whose first check is already a minute after launch. Holding these back means showing or deciding on a day's use without
OpenCode's part, which can let a brain job or a dream start over its limit. That needs the owner's choice; the event
tells whether moving these reads off the main thread is worth it.

## Known gaps

- Deferral: the limit checks of dreams and bots read OpenCode through `deferUntilSettled` (`src/main/dreams/limit.ts`). In the first 60 s after launch (`STARTUP_SETTLE_MS`) they do not touch the database and count nothing used from it; after that they read as before. The usage shown in that minute can be low.
- The reads are still synchronous on the main process; a slow one still freezes the window.
- Not verified on Windows, where antivirus scanning of the database is the likely slow part.
