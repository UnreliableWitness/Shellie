# Brain history reads only the new commits

Issue #726, branch `agent/issues/726-brain-history-rereads-600-commits-with-f`.

Brain Home's history got slower every week and was asked for more often: every new brain commit threw the kept list
away, and the next read ran `git log -n 600 --name-status` again to keep 150 entries. The ways of working make more
brain commits since 2026-12-24, so this happened more and more (brain:activity's mean rose to 1.5 s, git log calls to
about 9,000 a week).

## How it works

`src/main/brain/activity.ts` still keeps one list per brain folder at its HEAD (`keptAtHead`). Next to it, it keeps the
last list made and its HEAD after HEAD moves. When HEAD moved and the new one comes after the old one
(`git merge-base --is-ancestor`), only `old..new` is read, its entries go in front of the old ones and the list is cut to
its limit. The long 600-commit read is left for the first read, a rewritten history (reset, amend, squash), another
reader or limit, and a brain with no HEAD. `forgetBrainActivity` drops both.

The renderer is unchanged: `useBrainChanged` already waits 200 ms and never reads twice at once.

## Verified

`src/main/brain/activity.test.ts` on real git repositories: one appended commit reads only `old..new` (no `-n`) and gives
the same list as a fresh full read; the list is cut to its limit; after a reset the long read runs again and is right; a
housekeeping commit leaves the list as it was.

## Known gaps

- After a series of incremental reads the list may hold entries from further back than the 600-commit window a fresh
  read covers, so it can be longer than a fresh read's when most commits are housekeeping.
- The kept list lives in memory: the first read after a restart is still the long one.
- Not measured in the app yet; success is brain:activity's mean under 200 ms and far fewer git log calls than
  brain:activity calls.
- Not run on Windows.
