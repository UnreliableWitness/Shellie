# A /sync gets an hour, not ten minutes

Asked for: the owner's share of the DXP brain (a whole Azure DevOps wiki) waited on its /sync for over ten minutes.

## Why

Every brain job but `write` was cut off at 10 minutes (`JOB_TIMEOUT_MS`, `jobs.ts`). A /sync reads every source
captured since the last one into the wiki; the first over a whole wiki runs longer, so it failed at 10 minutes each
time, Try again started it over, and a share waiting on it never went.

## What changed

`sync` jobs get `SYNC_TIMEOUT_MS`, an hour. Captures and the other jobs keep 10 minutes, `write` 20.

## Verified

`jobs.test.ts` (the timeout each kind is run with), typecheck, lint. Not run against the DXP brain.

## Known gaps

- An hour is a guess at a guard, not measured; a sync that needs more still fails.
- A sync cut off leaves what it had written uncommitted in `wiki/`; the next /sync starts with it there (as before).
