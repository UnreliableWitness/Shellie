# Overlapping Teams looks share one scan

Issue #576, branch `agent/issues/576-teams-guides-scan-onedrive-folders-and-r`. Found by the nightly simplify review. No change users can see, apart from less work while a Share or Join guide is open.

## What changed

While a Teams guide is open, the guide (every 3 s), `useTeamBrains` (every 60 s) and `shareWait` (after a sync) each ask main for `brain:teams:look`. Every look ran `tasklist` and walked up to 2000 folders under each OneDrive root, also when another look was still running.

`shareInFlight(fn)` in `src/main/brain/share/folder/teams.ts`, next to `gitOnce`, keeps the promise of the look that is running. A call made while it runs gets that same promise; once it settles (answer or failure), the next call runs a new look. `brainHandlers.ts` wraps `lookAtTeams(teamsDeps())` in it for `brain:teams:look`.

Results are not kept after they settle, on purpose: the guide's re-check after an action and `shareWait` after a sync must see the folder as it is now.

## Tests

`teams.test.ts` covers `shareInFlight`: two calls while one runs make one call and get the same answer, a call after it settles runs again, a failure reaches every waiting caller and the next call tries again. The `brain:teams:look` tests in `brainHandlers.test.ts` pass unchanged.

## Known gaps

The guides, `useTeamBrains` and `shareWait` still poll on their own timers, so looks that do not overlap still each do the full scan, and `tasklist` still runs once per look. Merging the renderer polls into one store and caching whether OneDrive runs are left for later. No telemetry changes.

## Not verified

Not run in the app, and not run on Windows, where OneDrive and `tasklist` are real.
