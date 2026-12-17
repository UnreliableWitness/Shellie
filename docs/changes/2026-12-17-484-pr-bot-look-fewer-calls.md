# The pull request bot's look makes fewer Azure DevOps calls

Issue #484, branch `agent/issues/484-pr-bot-look-makes-2-azure-devops-calls-p`. Found by the nightly agent's review of the merges of 2026-12-07.

## What changed

Wrong: every look (at most every 5 minutes) asked Azure DevOps for the versions and then the statuses of each open pull request, one after the other, for up to 50 pull requests and for each pull request bot. Most answers were the same as on the look before.

Cause: `lookPrs` in `src/main/bots/pr/pr.ts` kept nothing between looks, and asked for the statuses before checking whether the newest version was quiet long enough.

Fix:

- `BotPr` has a `head`: the source commit Azure DevOps names in `lastMergeSourceCommit`, read in the same call that lists the open pull requests. Null when it names none.
- `lookPrs` takes an optional `seen` map (`PrSeen`). When a pull request's head is the one an earlier look saw, it reuses the newest version found then and does not ask for the versions. A version is kept only when its own head is the pull request's head, so a push whose version Azure DevOps does not list yet is asked again on the next look. When the head is null it asks every time. Pull requests no longer open are dropped from the map. `startBots.ts` keeps one map per project and bot, in memory only: after a restart the first look asks for everything again.
- A version not quiet at 0 reviews is not quiet at more (`prQuietMs` only grows), so the look skips it before asking for its statuses.

What is reviewed, and when, is unchanged. Statuses are still asked for every quiet version, since reviews and claims change them without a push. `find()`, which a run uses before it claims, still reads fresh data.

Test: `src/main/bots/pr/pr.test.ts` (no statuses call for a 2-minute-old version; one versions call for two looks on the same head, a new one after the head moves; a null head asked each time) and `AdoClient.bots.test.ts` (`head` read from `lastMergeSourceCommit`). The first two seen red.

## Not verified

- Against a real Azure DevOps server: that `lastMergeSourceCommit` and an iteration's `sourceRefCommit` name the same commit, as the tests assume. If they never matched, nothing would be kept and the look would make as many calls as before (the statuses skip still holds).
- Windows: only through CI.
