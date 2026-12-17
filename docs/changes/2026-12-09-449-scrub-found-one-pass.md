# "Scrub them" scrubs every value found in one pass (2026-12-09)

Issue #449, branch `agent/issues/449-scrub-them-runs-a-full-brain-scrub-and-c`.

## Why

"Scrub them" on a Share secret check (`brain:scrubFound`, #446) called `scrubBrain` once for every value it found.
Each call walked sources/, wiki/ and reads/, read every text file, renamed, and made a 'Brain: scrub' commit, plus
a reads.json restamp commit when a long read exists. A file with five secrets meant five passes over the whole brain
and five to ten commits in the history the person and /sync look at. The `files` it returned summed the count per
value, so a file two values touched was counted twice.

## What changed

- `scrubBrain(git, brainDir, values: string[])` takes a list. Every value must still be at least `SCRUB_MIN_LENGTH`
  characters. The values and their `scrubVariants` are deduped and applied longest first, so a value that holds
  another is replaced whole and no fragment is left. It does one scan, reads and writes each text file once, renames
  each file or folder once (a name holding two values is renamed once), and makes one 'Brain: scrub' commit, with at
  most one reads.json restamp after it.
- `brain:scrubFound` makes one call for all the values found and returns the distinct files changed. It does nothing
  when nothing was found. `brain:scrub` (the manual Scrub box) passes `[value]` and behaves as before.
- A renamed file inside a folder that is renamed too (possible with one value already, more likely with several) is
  now followed through both renames: it is staged under its final path, and counted once under its old name. Before,
  the scrub staged the file's in-between path, and git refused it.

The result for the person is the same `REDACTED` text and names, from a single commit.

## Verified

- `scrub.test.ts`: two values across three files (one page holds both, one name holds the second) give one
  'Brain: scrub' commit, `files: 3`, no value left in any file, name or the commit message; a value that holds another
  becomes one `REDACTED`; a name holding two values inside a folder named after one is renamed once and committed.
  The existing single-value tests pass with `[secret]`.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Known gaps

- Git history still holds the old text; nothing here rewrites it (a shared brain still folds its unsent commits).
- Not seen in the running app, and not run on Windows.
