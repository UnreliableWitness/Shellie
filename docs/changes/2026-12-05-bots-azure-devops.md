# Bots 1 of 4: Azure DevOps reads and writes (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-design.md`. Plan: `docs/superpowers/plans/2026-12-05-bots-1-azure-devops.md`. This is the first of four changes; no bot runs yet.

## What Azure DevOps really does

Seen with `tools/ado/bot-claim-check.mjs` on `unreliablewitness/Shellie`, 2026-12-05 (items #16 and #17, closed again):

- **F1, the claim.** Two json-patches `[{op: 'test', path: '/rev', value: 1}, {op: 'add', path: '/fields/System.Tags', ...}]` sent at once: one got 200, the other **412** with `typeKey: 'TestPatchOperationFailedException'` and message `VS403351: Test Operation for path /rev failed, value 2 was not equal to test value 1.` A later patch on the old revision gets the same 412. So "another computer was first" is status 412.
- **F2.** A comment moves the revision (2 to 3). The tags after a comment must be written with a revision read after the comment.
- **F3.** Tags in a query match whole tags: `NOT [System.Tags] CONTAINS 'triaged'` and `[System.Tags] NOT CONTAINS 'triaged'` both left out the item tagged `triaged` and kept the one tagged `not-triaged-yet`.
- **F4.** `[System.CreatedDate] >= '<ISO time>'` filters to the minute, but only with `timePrecision=true` on the query call; without it Azure DevOps answers 400.
- **F5, an account that may not create a new tag:** not observed (the test account may).
