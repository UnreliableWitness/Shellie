# git show and remote get-url misses count as expected

Issue #602, branch `agent/issues/602-git-show-and-git-remote-get-url-fail-far`.

The nightly health check saw `git show` (12.6% failed) and `git remote get-url` (1.8% failed) fail far more often than before. These are probes: `git show <rev>:<path>` for a file that is not in the revision, and `git remote get-url origin` in a folder without that remote. Their callers (the brain readers, dreams, bots, project remotes, `GitClient.remoteUrl`) already treat both as a normal answer, but `git.ms` counted them as git failing, which hides real failures.

## What changed

- `gitErrorClass` has a new class `no-remote`, for git's "No such remote". Before, it was `other`.
- In `git.ms`, `show` with class `not-found` and `remote get-url` with class `no-remote` are now outcome `expected`, not `failed`. `branch -D` keeps its expected misses. The rule is one small table of operation to expected classes.
- Every other `show` or `remote get-url` failure (an unborn HEAD, a broken repo, a timeout) is still `failed` (or `timeout`) with its class.
- No new fields: no stderr, no arguments, no repo kind are sent.

## For the nightly

Compare `show` and `remote get-url` failures from this release on only; earlier releases count the misses as `failed`. If `show` failures stay high, the rest are real and need their `errorClass` looked at.

## Not in this change

Which caller polls the most, and reducing that polling (#603, #604). `git rev-parse` and `git diff` rates are untouched.

## Not verified

Only unit tests; the effect on the telemetry is seen after the release. The `no-remote` match relies on git's English message; a localized git falls back to `other` and `failed`, as before.
