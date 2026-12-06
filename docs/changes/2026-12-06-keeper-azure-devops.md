# Brain keeper, K1: what Azure DevOps answers (2026-12-06)

First pull request of `docs/superpowers/plans/2026-12-06-brain-keeper.md` (design:
`docs/superpowers/specs/2026-12-06-bots-brain-keeper-design.md`).

## The real facts (seen on `unreliablewitness/Shellie`, Basic process, 2026-12-06)

From `tools/ado/keeper-facts-check.mjs` and `tools/ado/keeper-pr-facts-check.mjs`:

- An Issue's states are `To Do=Proposed, Doing=InProgress, Done=Completed`: "closed" has no fixed name, the category
  `Completed` says it.
- A closed item has `Microsoft.VSTS.Common.ClosedDate`. WIQL filters on it to the minute (`timePrecision=true`) and
  orders by it. `NOT [System.Tags] CONTAINS '<tag>'` leaves a tagged item out.
- A pull request linked to an item shows on the item as a relation `ArtifactLink` named `Pull Request` with the url
  `vstfs:///Git/PullRequestId/<project id>%2f<repo id>%2f<pull request id>` (the `%2f` in lower case). Completing
  it adds a second relation, `Fixed in Commit`.
- A completed pull request answers `status: completed`, a `closedDate`, `lastMergeSourceCommit` (the source branch's
  tip), `lastMergeTargetCommit` (the target as it was before the merge) and `lastMergeCommit` (the commit the merge
  made on the target; with a squash its only parent is the target). So what a pull request changed is
  `git diff <lastMergeTargetCommit> <lastMergeCommit>`: both are on the target branch, also after the source
  branch is deleted.
- Completing a pull request does not close its work item by itself (it stayed `To Do`).
- `pullRequests/<id>/workitems` gives the item ids as strings.

## Left on the test project

The second script removes nothing: it left the branches `keeper-facts-base-mxbj3mnc` and
`keeper-facts-head-mxbj3mnc`, the Issue 194 and the completed pull request 8 (a pull request cannot be deleted).

## What this pull request adds

- `KEEPER_TAGS` (`brain-checking`, `brain-checked`, `brain-check-failed`) in `src/shared/botTags.ts`.
- `BotItem.closedDate`, read from `Microsoft.VSTS.Common.ClosedDate`.
- `AdoClient.keeperCandidates` and `staleKeeperClaims` (through `Tracker`): closed since a time, without the keeper's
  tags, oldest closed first, at most 20. Closed is "has a closing time"; no state name is asked for. No Triage tag
  is part of the query.
- `AdoClient.itemPullRequests`: an item's linked pull requests, each once, with `merged` and the two commits its
  change lies between. One that is gone is left out; any other failed read throws.
- Nothing uses these yet: the engine comes in K2.

## Verified

- `AdoClient.bots.test.ts` and `AzureDevOpsTracker.test.ts` against the stand-in server; typecheck, lint.
- On the real Azure DevOps: the facts above, and that a pull request is read by project id and repository id as
  `itemPullRequests` does. The new calls themselves were not run against it.

## Not known

- Whether a reopened item loses its `ClosedDate` (if it keeps it, an item reopened and never tagged would be taken
  while open; K2's run checks the item again before it claims).
- The "real discussion" count is taken from `itemComments` in K2, not here.
