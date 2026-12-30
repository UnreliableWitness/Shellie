# The live view reads each file of a branch once per look

Issue #759, branch `agent/issues/759-live-branch-poll-reads-the-same-worktree`.

`readBranch` runs every 3 s for a branch a bot is building and every 12 s for up to 24 other open branches. On each look it read a changed file up to three times: a new (untracked) file once for its length, the first `LIVE.lifted` files again for their marks, and the newest `LIVE.pages` files a third time for their pages. A bot mostly writes new files, so those were the ones read two or three times, each up to `LIVE.fileBytes`.

## What changed

- `readBranch` keeps a map from path to the promise of its lines for the one call, and the untracked loop, the marks and `newest()` all read through it. Keeping the promise means reads of the same file that run at once share one read.
- The map lives for one look only, so a file that could not be read is tried again on the next poll.
- Files, marks and pages are as before. The `lstat` for each file's mtime in `newest()` stays, and `readLines` keeps its signature.

## How it was tested

A test in `src/main/live/live.test.ts` builds a worktree with two new files and a changed one, spies on `fs.promises.readFile`, and checks each file was read once, with the same pages and marks. Before the change it saw eight reads of three files.

## Not in this change

The poll intervals, the `LIVE` limits and a cache across polls.

## Not verified

Only unit tests. The app was not run, and nothing was tested on Windows.
