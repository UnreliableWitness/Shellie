# Azure DevOps developer tools

`seed-test-items.mjs` is a developer tool for the owner's test organisation, not app code. It creates three Issues, one Task and one child Task (under the first Issue, so the sprint page shows nesting) in the current sprint of a project, and skips any item whose title already exists, so it is safe to rerun. It reads the PAT from the macOS Keychain entry (account `shellie`, the given service) and never prints it. It writes to Azure DevOps, as the app does for a work item's state, estimates, pull requests and, for bots, tags and comments.

```
node tools/ado/seed-test-items.mjs <organizationUrl> <project> <keychain-service>
```

`bot-claim-check.mjs` shows what Azure DevOps really does with the calls a bot's claim rests on: two tag patches behind the same revision test sent at once (exactly one may win), whether a comment moves the revision, and whether a query can filter on tags and on creation time to the minute. It creates two Issues, closes them again and tags them `bot-claim-check`. It exits 0 only when the race had one winner. What it showed on 2026-12-05 is in `docs/changes/2026-12-05-bots-azure-devops.md`; run it again when the claim code changes.

```
node tools/ado/bot-claim-check.mjs <organizationUrl> <project> <keychain-service>
```
