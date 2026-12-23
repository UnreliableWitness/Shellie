# One release per commit, and the macOS files always on it

On 2026-12-23 two release runs of the same commit ran side by side (one started by hand, and the scheduled one 27
seconds later). Two things went wrong:

- `release-needed` said yes to both, because neither had made its release yet, so v1.225.0 and v1.226.0 came out of
  the same commit.
- The first run's macOS job saw its release while it was still a draft (its files were uploading). A draft is listed
  with its commit but has no tag, so the job stopped with an error. The second run's macOS job found the first run's
  release by the commit and added its files there, so v1.226.0 has none.

## How it works now

- `windows-release` asks `needs-release.mjs` again as its first step ("Still needed"). It holds the release queue then,
  so a release made just before is seen. If none is needed any more, its other steps are skipped and it ends green.
  A `v*` tag pushed by hand always releases, as before.
- `needs-release.mjs` also says no when the newest version already contains the commit, so an older run whose turn comes
  late does not publish older code under a higher version.
- `wait-for-release.mjs` goes by the step "Release" of this run's own `windows-release`: it takes a release only after
  that step passed, never a draft, and looks again while the tag is not visible. When the step was skipped it prints
  nothing, and the macOS job ends green without adding files.

## Verified

- `tools/release/*.test.ts`, among them `needs-release.mjs` on a real git repository.
- `actionlint` on the workflow.
- `wait-for-release.mjs` run against that day's real runs: it found v1.225.0 (both attempts) and v1.228.0, and stopped
  for a run that made no release.

## Known gaps

- Two runs side by side on GitHub were not tried again: the next time it happens is the real test.
- The macOS job of the run that turns out not to be needed still builds before it finds that out (about 4 min).
- If `windows-release` fails after publishing (a step after "Release"), running it again makes no new release, and
  its macOS job then adds nothing. Run only `macos-release` again in that case.
