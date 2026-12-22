# Release runs reuse the push run's tests, and build macOS beside Windows

Part 5 of the plan "fewer failure emails, faster CI and releases" (2026-12-22), on top of the CI layout
(`2026-12-22-ci-layout.md`). The 12:00 release on 2026-12-22 (run 51042131152) took 37 min: 27 min of tests that the
push to main had already passed on the same commit, then `windows-release` (4 min), then `macos-release` (5 min).

## Spec

1. A scheduled or "Release now" run on main finds a passed `push` run of CI for its commit (waiting while one is still
   going, 40 min at most) and then skips its tests; `windows-release` accepts skipped tests only then. Without such a
   run it tests the commit itself, as before. A `vX.Y.Z` tag pushed by hand works as before (it always tests).
2. The version is picked once, in `release-needed`, and both release builds start at once; only the macOS upload waits
   for the release `windows-release` makes.
3. Two release runs close together must never put a build into the other's release.

## How it works

- `release-needed` (still in the `windows-release` queue) gets two steps. `tools/release/tested-run.mjs <sha> 40`
  lists CI's push runs for the commit (`actions/workflows/ci.yml/runs?head_sha=…&event=push`): a passed one gives
  `tested=true`; one still going is asked again every 30 s; none, only failed ones, GitHub not answering or the time
  up give `false`. It runs whether or not there is a release: a run that skips its tests is green only on a commit
  CI passed, so the agents' "is main green" rule (`mainState`, which counts every CI run on main's commit) is not
  fooled. When there is a release, `tools/release/next-version.mjs` gives `tag`.
- The test jobs (`test (macos-latest, build)`, the macOS parts, `changes`) need `release-needed` and run on
  `!cancelled() && tested != 'true'`; the summing jobs too, so on a reused run they are skipped, not red. On pull
  requests and pushes `release-needed` is skipped and the tests run. The Windows parts got `!cancelled()` as well:
  without it the skipped `release-needed` two jobs up skipped them (GitHub's `success()` looks at every job further
  up), which the dry run below caught.
- `windows-release` and `macos-release` share one condition: the summing jobs passed, or `tested == 'true'`; and a
  `v*` tag push, or a scheduled/manual run on main with app changes.
- `windows-release` on main checks that `release-needed`'s tag is still the next version (it waits in the release
  queue, and another release run may have taken it meanwhile); if not it stops, and the changes go out with the next
  release.
- `macos-release` no longer needs `windows-release` and has no concurrency group (a group's waiting job is replaced
  by a newer one, which would leave a release without its macOS build). Its version is `release-needed`'s tag, or the
  tag pushed by hand. Before `gh release upload`, `tools/release/wait-for-release.mjs <tag> <sha> 45` waits until the
  release exists and checks that its tag is this run's commit; it stops early when this run's `windows-release`
  ended without success. Timeout 90 min (was 60). "Re-run failed jobs" on it still works: the release is there.
- `docs/macos-release.md` says it runs beside Windows now.

## Verified

- `tools/release/tested-run.test.ts`, `tools/release/wait-for-release.test.ts`; `npm run typecheck`, `npm run lint`,
  actionlint 1.7.12.
- Both scripts against the real repository: `tested-run.mjs` on main's head (8975c8a) found push run 51069493780;
  `wait-for-release.mjs v1.219.0` passed with that release's commit and refused main's head.
- A throwaway branch with seven generated copies of this `ci.yml` (same jobs, `needs` and `if`, stub steps; the event
  and ref came from a first job, so each copy played another event), run once and deleted with its runs:
  - schedule, push run passed (the real `tested-run.mjs`): tests and summing jobs skipped, both releases ran, macOS
    got `v9.8.0` from `release-needed`, `wait-for-release.mjs` passed and refused as above with the job token;
  - schedule, no passed push run: all tests ran, then both releases;
  - schedule, no app change, push run passed: nothing ran, run green;
  - schedule, `windows-release` failing: the macOS wait stopped after 63 s ("windows-release ended failure");
  - tag `v9.9.9`: tests ran, both releases, macOS got `v9.9.9` (this case found the `success()` skip above);
  - pull request, renderer only: Windows parts skipped, `test (windows-latest)` green;
  - pull request, part 2/6 failing: `test (windows-latest)` red, no release.

## Expected timing

A release run on a passed commit: `release-needed` (seconds) then the longer of `windows-release` (about 4 min) and
`macos-release` (about 5 min, plus waiting for the release), so about 6 to 8 min instead of 37. Not measured: that
needs a real release (the next scheduled one after merging).

## Known gaps

- No real release was made with this; the first scheduled run after merging is the real test. Watch that both
  platforms' files are on the release.
- When the push run is still going, `release-needed` holds the release queue for up to 40 min; a push run that then
  fails makes the release run test the commit itself, later than before.
- A release run that lost its version to another run fails red (by design, nothing is released twice); its changes go
  out with the next release.
- While `windows-release` signs and builds, the macOS job polls the API every 30 s.
