# An Azure read writes what changed into its commit

Date: 2026-12-18, branch `agent/issues/520-history-rebuilds-each-azure-read-from-a`. Issue #520, found by the nightly
review of the day's merges.

## What changed

- **The read says what changed.** `readAzure` (`src/main/brain/azure/read.ts`) runs `describeChanges` per environment
  with the files it read before and the files it is about to write, and puts the lines in the commit body. The
  subject stays `Brain: Azure read`, so History still knows a read by it.
- **History reads the body.** `brainActivity` adds `%b` to its one `git log` and takes an Azure read's lines from it.
  A read that touched only the overviews still says "checked Azure, nothing changed".
- **Gone:** the unified-diff parser, the `git show --unified=1000000` per read commit, the 400-file cap ("too many to
  list") and the in-memory cache of what each read changed.

## Why

The lines were built in History, which only has git, so each read's before and after files were pulled back out of
its patch: a git process per read commit (up to four at once) the first time History opened and again after every
restart, a hand-written patch parser and a cache. The read already holds both versions when it commits.

The body holds only resource names that are already in the committed files, so a shared brain sends nothing new.
`describeChanges` keeps at most seven lines per environment, so the body stays small.

## Not in this change

- Reads made before this change have no body: History shows them as "read Azure" with no lines.
- Files an earlier, cut-off read left uncommitted and a later read commits get no lines (that read did not compare
  them).
- The wording of the lines. No telemetry events changed.

## Verified

- `read.test.ts`: a first read's body names the new resources per environment, a second the removed and changed ones,
  each under its own environment; an overview-only read has no body; the subject is unchanged.
- `activity.test.ts`: lines come from a multi-line body with `--name-status` lines after it (the pages are still read);
  an overview-only read has empty lines; a read without a body that changed a resource has none; no `git show` runs.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The running app, and Windows (CI only).
