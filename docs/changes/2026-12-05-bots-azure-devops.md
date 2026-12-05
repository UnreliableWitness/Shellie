# Bots 1 of 4: Azure DevOps reads and writes (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-design.md`. Plan: `docs/superpowers/plans/2026-12-05-bots-1-azure-devops.md`. This is the first of four changes; no bot runs yet.

## What Azure DevOps really does

Seen with `tools/ado/bot-claim-check.mjs` on `unreliablewitness/Shellie`, 2026-12-05 (items #16 and #17, closed again):

- **F1, the claim.** Two json-patches `[{op: 'test', path: '/rev', value: 1}, {op: 'add', path: '/fields/System.Tags', ...}]` sent at once: one got 200, the other **412** with `typeKey: 'TestPatchOperationFailedException'` and message `VS403351: Test Operation for path /rev failed, value 2 was not equal to test value 1.` A later patch on the old revision gets the same 412. So "another computer was first" is status 412.
- **F2.** A comment moves the revision (2 to 3). The tags after a comment must be written with a revision read after the comment.
- **F3.** Tags in a query match whole tags: `NOT [System.Tags] CONTAINS 'triaged'` and `[System.Tags] NOT CONTAINS 'triaged'` both left out the item tagged `triaged` and kept the one tagged `not-triaged-yet`.
- **F4.** `[System.CreatedDate] >= '<ISO time>'` filters to the minute, but only with `timePrecision=true` on the query call; without it Azure DevOps answers 400.
- **F5, an account that may not create a new tag:** not observed (the test account may).

## What was added

- `src/shared/botTags.ts`: the tags bots use (`triaging`, `triaged`, `triage-failed`, `size-s|m|l`, `risk-low|medium|high`) and the arithmetic on them. Tags compare trimmed and whatever their case, because people type them. A size or risk that is already on an item was set by a person and is kept.
- Every listed work item carries `tags` (`WorkItemSummary.tags`; `System.Tags` is in the fields the client asks for). A Home kept from before parses with no tags.
- `AdoClient` (passed through `Tracker` under neutral names):
  - `workItemForBot(project, id)`: the item with its tags and revision; null when it is gone or has moved to another project.
  - `updateWorkItemTags(id, rev, tags)`: the tags behind `test /rev`. `'moved'` on a 412 that names the failed revision test (`VS403351`), `'gone'` on 404; a token that cannot write, throttling and any other refusal throw, so they are never mistaken for a lost claim.
  - `botCandidates(project, since, excludeIds)`: new open items with none of the three bot tags, oldest first, at most 20; filtered again on what the items say when read, and on their project. `excludeIds` are the items the asking computer is leaving alone for now, so twenty stuck items cannot hide the twenty-first.
  - `staleBotClaims(project, since, olderThan)`: items tagged `triaging` not changed since the mark.
  - `recentWorkItems(project, top)`: the most recently changed items, closed ones too, at most 200.
  - `workItemComments(project, id)`: who wrote what, oldest first.
  - `addComment` was already there; the tracker now passes it (`addItemComment`).
- The three queries send `$top`, so Azure DevOps never has to return (or refuse, above 20 000 matches) more ids than are read. Project names compare whatever their case.
- `since` goes into a query, so it must be a strict ISO UTC time; anything else throws.
- Sprint page: a triaged item shows `size m` and `risk high` after its title, muted; only medium (amber) and high (red) risk have colour. Items no bot rated show nothing.

Nothing reads or writes these calls yet except the Sprint chips: no bot runs until the next changes.

## Verified

- The real project: the script above (one winner of two claims).
- Tests: `src/shared/botTags.test.ts`, `src/main/services/AdoClient.bots.test.ts` (against the stand-in server, the 412 body as Azure DevOps sent it), the tracker table, three Sprint tests.
- The chips were looked at in a page built from the app's real stylesheets, dark and light, with a long title and in a narrow window.

## Not verified

- The chips in the running app on a real sprint (that needs a connection to Azure DevOps in a dev app); the first real look comes with the bots screens.
- An account that may not create tags (F5). If Azure DevOps answers that with something other than 401 or 403, the bot will report a plain error instead of "your sign-in may not tag".
- Windows: nothing here is platform-specific; CI runs the tests there.

## Review

One independent review of the branch: nothing critical. Fixed from it: `$top` on the queries, `excludeIds`, the case of the project name, the project check on `workItemForBot`, the 412 tied to `VS403351`, a mark that is not a date, and the Sprint styles scoped to rows with chips. Left for the runner (the next change), because they are about how it calls these: a tag write that timed out may have been applied, so the runner must read the item again before calling it a failure. Left as is: in a row with chips the title's focus ring can be cut at the cell's edge.
