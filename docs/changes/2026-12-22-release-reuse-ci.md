# Release runs reuse the push run's tests, and build macOS beside Windows

Part 5 of the plan "fewer failure emails, faster CI and releases" (2026-12-22), on top of the CI layout
(`2026-12-22-ci-layout.md`). The 12:00 release on 2026-12-22 (run 51042131152) took 37 min: 27 min of tests that the
push to main had already passed on the same commit, then `windows-release` (4 min), then `macos-release` (5 min).

## Spec

1. A scheduled or "Release now" run on main finds a passed `push` run of CI for its commit (waiting while one is still
   going, 40 min at most) and then skips its tests; the release jobs accept skipped tests only then. Without such a
   run it tests the commit itself, as before. A `vX.Y.Z` tag pushed by hand works as before (it always tests).
2. That wait must not hold the release queue (`windows-release` concurrency group): a job waiting in a group is
   replaced by a newer one, so a long hold could cancel another run's waiting release.
3. The version is planned once, so both release builds start at once; only the macOS upload waits for the release
   `windows-release` makes.
4. Two release runs close together must never put a build into the other's release, and neither may leave its
   commits unreleased because the other took its planned version.

## How it works

- `reuse` (no concurrency group) runs `tools/release/tested-run.mjs <sha> 40`: it lists CI's push runs for the commit
  (`actions/workflows/ci.yml/runs?head_sha=…&event=push`); a passed one gives `tested=true`, one still going is asked
  again every 30 s, and none, only failed ones, GitHub not answering or the time up give `false`. It runs whether or
  not there is a release.
- `release-needed` (in the `windows-release` queue, a few seconds) decides `app` (`needs-release.mjs`) and plans
  `tag` (`next-version.mjs`). It does not hold the queue until this run's `windows-release`, so another run can plan
  the same version in between; see the next points.
- The test jobs (`test (macos-latest, build)`, the macOS parts, `changes`) need `reuse` and run on
  `!cancelled() && tested != 'true'`; on pull requests and pushes `reuse` is skipped and they run. The Windows parts
  run on `!cancelled()` and the `changes` job's answer: without `!cancelled()` the skipped `reuse` two jobs up skipped
  them (GitHub's `success()` looks at every job further up), which the first dry run caught.
- The summing checks `test (macos-latest)` and `test (windows-latest)` run on `always()` (from #621: a cancelled run
  must leave them red, never skipped) and pass when `reuse` said `tested=true`, else only when every part passed.
- `windows-release` and `macos-release` share one condition: both summing checks passed, and a `v*` tag push or a
  scheduled/manual run on main with app changes.
- `windows-release` on main takes the next free version in the queue: `release-needed`'s plan, or, when another
  release run took that one meanwhile, the next one (noted in the step summary). Nothing is left unreleased.
- `macos-release` no longer needs `windows-release` and has no concurrency group. It builds with the planned tag (or
  the tag pushed by hand). Then `tools/release/wait-for-release.mjs <planned> <sha> 45` waits for the release of this
  commit, found by `target_commitish` (`gh release create --target <sha>`) among the newest releases, its tag checked
  to point at the commit, and prints its tag; it stops early when this run's `windows-release` ended without success.
  When that tag is not the planned one, the job builds, smoke-tests and verifies again for it before uploading.
  Timeout 90 min (was 60). "Re-run failed jobs" on it still works.
- `docs/macos-release.md` says it runs beside Windows now.

## Verified

- `tools/release/tested-run.test.ts`, `tools/release/wait-for-release.test.ts` (planned tag, a later tag when the
  planned one is another commit's, waiting, windows-release failed); `npm run typecheck`, `npm run lint`, actionlint
  1.7.12.
- Both scripts against the real repository: `tested-run.mjs` found the passed push run of main's head;
  `wait-for-release.mjs v9.9.0 <v1.219.0's commit>` found and printed `v1.219.0`.
- Twice on a throwaway branch with generated copies of this `ci.yml` (same jobs, `needs` and `if`, stub steps; the
  event and ref came from a first job, so each copy played another event), each time deleted with its runs. The
  second time, on the final layout:
  - schedule, push run passed (the real `tested-run.mjs`): tests skipped, summing checks green, both releases ran,
    and `wait-for-release.mjs` with planned `v9.9.0` found `v1.219.0` by its commit using the job token;
  - schedule, no passed push run: all tests ran, then both releases;
  - schedule, no app change, push run passed: no tests, no release, run green;
  - schedule, `windows-release` failing: the macOS wait stopped after 34 s ("windows-release ended failure");
  - tag `v9.9.9`: `reuse` and `release-needed` skipped, tests ran, both releases;
  - pull request, renderer only: Windows parts skipped, `test (windows-latest)` green;
  - pull request, part 2/6 failing: `test (windows-latest)` red, no release;
  - pull request cancelled while its parts ran: both summing checks red (failure), releases cancelled.
- This PR's own CI runs (the pull-request path of the new graph): green, 12.5 min on 2026-12-22 (51113980648).

## Expected timing

A release run on a passed commit: `reuse` and `release-needed` (seconds) then the longer of `windows-release` (about 4 min) and
`macos-release` (about 5 min, plus waiting for the release), so about 6 to 8 min instead of 37. Not measured: that
needs a real release (the next scheduled one after merging).

## Known gaps

- No real release was made with this; the first scheduled run after merging is the real test. Watch that both
  platforms' files are on the release.
- When the push run is still going, the release waits up to 40 min for it (outside the queue); a push run that then
  fails makes the release run test the commit itself, later than before.
- When another release run takes the planned version, macOS builds twice (about 5 min more). The run that made its
  release later still has the newer commits; both releases are complete.
- A job waiting in the `windows-release` group is still replaced by a newer one (GitHub keeps one waiting job per
  group); the queue is now held only for planning and releasing, a few minutes. A run whose waiting
  `windows-release` was replaced releases nothing, and its macOS job stops when it sees that; the newer run's release
  contains its commits.
- A cancelled release run whose tests were reused shows green summing checks (they pass on `tested=true`); release
  runs are on main, where those checks gate nothing.
- While `windows-release` signs and builds, the macOS job polls the API every 30 s.
