# Git `branch` failures: the status poll, an unguarded `branch -D`, and why a git command failed

Date: 2026-12-02. Issue #437 (seen again after #368), branch `agent/issues/437-git-branch-and-worktree-remove-still-fai`.

The nightly health check still saw `git.ms` `branch` fail for 403 of 424 calls in a day (2801 of 2930 the 13 days
before) and `worktree remove` for 33 of 46, after the #368 fix. The sessions mixed builds from before and after it.

## What changed

- **The status poll's `branch --show-current` counts like `currentBranch`.** `GitClient.summary` asks
  `branch --show-current` when HEAD is detached or the status header does not parse. It ran timed, outside the rule
  from #368, so a polled worktree that was gone or half-removed counted as a failed sample (as `branch` on builds
  before #368). It now goes through the same helper as `currentBranch`: a folder that is gone gives `HEAD` and an `ok`
  sample. Other failures still throw.
- **`deleteBranch` does nothing for a branch that is gone.** It asks `branchExists` first. Finish with Delete branch
  but not Remove worktree ran `branch -D` after `worktree prune` with no such check, so a branch already gone made git
  fail, counted a `branch` failure and threw out of Finish. All callers now get the check.
- **Failed `git.ms` samples carry `errorClass`**: `branch-in-use`, `not-found`, `ebusy`, `timeout` or `other`, taken
  from git's stderr or the fs code, never a path or name.
- **`branch` refused as `not-found` or `branch-in-use` is outcome `expected`**, not `failed`: cleanup handles both
  (a held branch is retried by the background cleanup). Everything else stays `failed`.

Nothing about when `worktree remove` or `branch -D` run, the retry timing or the dream sweep changed.

## What this means for the numbers

Compare `branch` and `worktree remove` from builds with this release on, and split failures by `errorClass`. The
`worktree remove` mean and max still cover the whole retry window as one sample.

## Not fixed

- EBUSY on `.vs` folders (Visual Studio holding the worktree) on Windows: a real held folder, already reported by
  `cleanup.deferred`; leftover folders are #381. No notice names Visual Studio.

## Not verified

- On Windows: only through CI. The effect on the live counts shows in App Insights after a release.
