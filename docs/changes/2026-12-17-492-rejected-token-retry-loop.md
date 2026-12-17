# A rejected Azure DevOps token no longer makes work item types and Home ask again and again

Issue #492, branch `agent/issues/492-rejected-ado-token-makes-workitems-types`. Found by the nightly agent in telemetry: one session made 21 failed `workItems:types` calls and 17 `home.failed` 'unauthorized' events in a day.

## What changed

Wrong: with a rejected token (401), work item types were requested again after every failed call, and Home rebuilt every 5 minutes, each time refused again.

Cause: main sends `connections:changed` after every failed ADO call (status only). The window then ran `useWorkItemTypes.prune`, which dropped every failed load, also of connections that still exist. That wiped the 60 s retry wait, so the next `load` (Home's effect on each snapshot, SprintBand) asked main again, failed, and main broadcast again. Home's 5-minute poll and focus refresh did not look at the connection status.

Fix:

- `prune` (`src/renderer/workItemTypes.ts`) drops only connections that are gone and keeps failed loads, so the wait holds.
- A failed load of a connection whose status is 'unauthorized' is not retried after the 60 s either; it waits for `forget`.
- New `forget(connectionId)`: the `connections:changed` handler in `App.tsx` calls it when a connection's status changes to 'ok' or 'unknown' (main sets 'unknown' when a new token is saved), so a fixed token loads the types again at once.
- `useHome` skips the 5-minute poll and the focus refresh while every connection's status is 'unauthorized'. A manual Refresh still rebuilds. Home's in-place "refused the token" row stays the one message; no new notice.

Test: `src/renderer/workItemTypes.test.ts` (prune keeps the failed load and no second call; prune of a gone connection drops it; forget loads again; no retry after the wait while unauthorized, a retry when not) and `src/renderer/hooks/useHome.test.tsx` (no poll while all tokens are rejected, a poll while one works). Seen red before the fix.

No telemetry event changes.

## Not verified

- Not run in the app against a real Azure DevOps with an expired token; not tried on Windows.
- A `connections:changed` with a new status does not refresh Home by itself (an existing test holds that status-only broadcasts do not refresh, to avoid a loop); after a token fix Home's poll and focus refresh resume, and Refresh works at once.
- No change in main: the teams and connectionData calls are only cut by Home no longer polling.
