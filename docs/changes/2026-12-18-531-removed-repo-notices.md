# Removed repos no longer cause "Unknown repo" notices

Issue #531, branch `agent/issues/531-ipc-calls-throw-unknown-repo-for-a-repo`. Found by the nightly agent in telemetry: `Unknown repo <id>` on `secrets:status`, `repos:copyEntries`, `repos:config` and `tasks:reopen`, right after a repo was removed.

## What changed

Wrong: after a repo was removed, screens still holding its id kept asking about it, and each answer was a raw "Unknown repo <id>" error notice.

Cause: `RepoRegistry.get` throws for an id that is gone, and tasks and workspaces keep the ids of removed repos by design. The read-only handlers used `get`. `useRepoConfig` and the repo's Secrets & environment page fetched again on every `repos:changed`, including the one sent by the removal itself.

Fix:

- `secrets:status` and `repos:copyEntries` use `repos.find` and answer empty for a removed repo (an `empty` status; no entries, no suggestions).
- `repos:config` still throws. An empty config would need a base branch and setup that only the repo's folder can give, so the renderer skips the call instead: `useRepoConfig` reads the repo list that `repos:changed` carries and, when its id is gone, drops the cache entry and sets null without asking.
- `SecretsEnvCategory` skips its reload on a `repos:changed` that no longer lists its repo.
- `tasks:reopen` says "The repo of this task was removed from Shellie; add it again to reopen the task" when it needs the path of a removed repo. A kept worktree of a removed repo still reopens as before, because the path is only asked for when a folder must be made again.

Mutating channels keep throwing "Unknown repo".

Test: `handlers.part1.test.ts` (read-only channels after removal), `handlers.part2.test.ts` (reopen after removal), `useRepoConfig.test.tsx` (no fetch, no notice). Each seen red first.

## Not verified

- Not run in the app, and not on Windows.
- Which screen made the 08:45 burst is not known. `SecretsCategory` and `SecretsScreen` are covered by the main-side fix, not by a renderer skip.
- `useRepoConfig` still asks once on mount for an id that is not a repo any more. Its error notice can still show there.
