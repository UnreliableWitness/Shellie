# Secret scans find the same git as GitClient

Issue #434, branch `agent/issues/434-secret-scans-still-spawn-bare-git-so-off`.

#431 taught `GitClient` to find Git for Windows when it is not on PATH, but the secret scans stream `git log -p` and
`git diff` through their own `spawn` and still started `git` by its bare name. On those machines GitClient worked and
the scan could not start, so a task push, a brain push and a brain share were refused as unchecked.

## What changed

- `src/main/secrets/leakScan.ts`: `diffStreamHits` (behind `branchLeaks`, `treeSecretFiles` and `unsentSecretFile`)
  runs `gitCommand()` from `services/gitBinary.ts`, the git GitClient runs.
- When that git cannot start (ENOENT) in a folder that exists, the scan rejects with `GIT_MISSING`, the same words
  GitClient uses; a missing folder still says "could not start". Pushes are still refused when the scan cannot run.
- The `git` option stays, for tests that force a failing or hung git.

## Verified

- Unit tests: `diffStreamHits` runs the git `gitCommand()` returns (a stub script off PATH) and returns its hits; an
  ENOENT with an existing folder rejects with `GIT_MISSING`, with a missing folder it does not. Full test suite,
  typecheck and lint.

## Not verified

- Not run on a Windows machine with Git for Windows off PATH (the stub-script test is skipped on Windows).
- The task and dream push still show their "unchecked" refusal rather than the scan's error text (on purpose: git's
  output could hold the lines it was reading), and a brain push held by a failed scan shows "unchecked". The
  `GIT_MISSING` text reaches the person where the error is shown as is (brain share).
