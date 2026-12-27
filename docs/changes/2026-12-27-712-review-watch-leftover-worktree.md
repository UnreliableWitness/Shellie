# The review watch stops asking git about a worktree that is gone

Issue #712, branch `agent/issues/712-git-rev-parse-fails-70-times-in-one-sess`.

One Windows session on 1.235.0 counted 70 failed `git rev-parse` calls (66 not-a-repo, 4 no-folder) in a day. Each one
came from a folder that was gone or no longer a worktree, most likely a leftover that cleanup only deleted after 265 attempts.
The review watch asked git for the worktree's git dir on every hold. It counted each "no" as a failure and did not remember it.

- **Guard:** `review:watch` now also needs a `.git` in the worktree folder (`watchableWorkspace(…, { git: true })`). Without
  one the review polls, as it does for a missing folder. The docs watch keeps following a folder without `.git` (a home
  without a repository).
- **Retry window:** `GitDirWatcher` remembers a target that failed to start. For 30 s it answers false again without asking
  git. Releasing a hold keeps that, because the renderer releases and holds again on every show of the review. `stopTarget`,
  `stopTask` and `stopAll` forget it.
- **Counting:** `GitClient.gitDir` counts not-a-repo and no-folder as expected in `git.ms`. It still throws.

## Known gaps

- The telemetry names no caller, so this is the most likely source, not a proven one. Other `rev-parse` callers (setupPlan
  `head`, dreamGit, brain callers) were not checked. If the nightly still shows these failures, that is a new issue.
- Only reproduced from telemetry on Windows; checked by unit tests on macOS, and on Windows only through CI.
