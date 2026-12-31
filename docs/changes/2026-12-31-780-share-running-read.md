# The live view reads what runs once, not with every poll

2026-12-31, issue #780, branch `agent/issues/780-live-view-rereads-all-running-pages-twic`. With the live view open, what runs
(the running pages, the repository pages, each environment's traffic and resource folders) was read again by every poll of the
view and of its design: twice a minute, and about twenty times a minute while an agent designed with a kept design there.

## What changed

- One reader, `createRunningHere` in `src/main/live/running.ts`, keeps what runs per brain for 90 seconds (`READ_MS`). Asked
  twice at once it is one read; a read that failed is not kept.
- The live view, its figures (`pulse`) and its design (`view`, `start`) share it: `src/main.ts` makes one for the app and gives it
  to `createRunning` and `createLiveDesign`. Before, only `pulse` kept a read, and the design read on its own.
- A `brain:changed` clears it, so a brain that changed is read again at the next look.
- What the design agent is given (`promptFor`) is still read fresh. The Azure settings are still read each time.

Users see the same numbers; they are read less often.

## Known gaps

- A change to the brain that sends no `brain:changed` shows after at most 90 seconds, as the figures already did.
- `since` of a kept design is still worked out on each design poll, from the kept read.

## Verified

Unit tests (`running.test.ts`, `design.test.ts`): one read for several looks, again after 90 seconds, after a change and after a
failed read; the design prompt sees what was written since. Not measured on a real brain; the app was not run, nor tried on
Windows.
