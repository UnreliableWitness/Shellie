# The Build page counts changes with a lean call (2026-12-25)

Issue #659, branch `agent/issues/659-build-page-polls-the-full-review-files-l`. The nightly agent saw that the Build page's "So far" line asked for the whole Changes listing (`review:files`) every 30 s while a bot builds, and the summary's per-repo file counts asked for it once more, only to show three numbers. That listing hashes every file, scans the diff for stored values, reads the commits, counts uncommitted paths and reads the collapse globs, per worktree, in main, while the build itself is using git.

## What changed

- New channel `review:counts` (`ReviewService.counts`, `countChanges` in `reviewGit.ts`): per repo, `{ workspaceId, files, added, removed }` for All changes, from `git diff --name-status` and `--numstat` against the base plus the untracked files' lines. No hashes, submodule looks, secret scan, commits or collapse. A repo that is missing or fails is left out, as the hooks did with a repo that had an error.
- One hook, `useChangedCounts`, asks it; `useChangedSoFar` (So far / In all) sums it and `useChangedFiles` (the summary's "shop-api: 3 files") maps it per repo. The numbers shown are the same; tests check `countChanges` against summing `listFiles` in every scope.
- The 30 s tick, the busy guard and the hidden-window skip stay as they were.

## Known gaps

- `SoFar` and `Changed` still each ask once per stamp (their stamps differ); lifting the call into one shared place was left out as too invasive for this fix.
- `useChangedFiles` now also skips a count while the window is hidden and keeps its last numbers when a count fails (it used to clear them); it counts again on the next stamp.
- `review:files`, `review:count` and the Changes tab are unchanged. No telemetry events change.
- Not verified on Windows or in the running app; only unit tests on macOS.
