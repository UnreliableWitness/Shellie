# Dreams: a link in the repository is a small file in a dream's folder

Follows `2026-12-31-opencode-protected-files.md`.

## What was wrong

A repository can hold links to other files and folders. The bots already had them as small text files in their folders. Dreams
did not: a dream's worktree had real links, so a dream could also change files outside its own folder.

## What changed

- **Every worktree of a dream is laid down with links as small files**, the repository's and the brain's. The file's text is the
  place the link leads to. The setting (`core.symlinks=false`) is now part of `unattendedConfig`, which every git command of a
  dream or a bot already used, so the bots no longer add it themselves. The copy of the brain that a look at past work reads
  has it too.
- **A link stays a link.** A dream that does not touch one leaves it as it was in every commit. When a dream does edit the small
  file, the commit has a link that leads to the new text, and you see that change in the proposal.
- **Dreams that are already open are put right.** Before an ask about a dream starts, after it ends, and on undo and redo, the
  links in the worktrees are removed, never what they lead to, and git writes them again as small files. Proposals, undo and
  redo are commits, so they stay as they were. A worktree that is made again after an ask has small files from the start.
- **After an ask that was stopped, timed out or failed, the dream's worktree is looked through on every action**, until a next
  ask ends by itself: such a run may still be writing for a moment. It is also looked through again before each ask starts.

And in the bot that repairs a build:

- On Windows, a file or folder that is only stored in another way (deduplicated, or in the cloud) is no longer taken for a link.
- A folder of the repository that was replaced by a link comes back with one git command, not one for each file in it.

Your own checkout, your tasks and terminals, and the brain's own folder are not touched: links there stay links.

## Known gaps

- **A dream can change the text of such a small file**, in the folders it may change. It is a proposal like any other: you see it
  before it goes anywhere.
- **Undo, redo and the end of an ask look through the worktree once more** than before.

## What was verified

- With real git: links to a file and to a folder outside, in the repository and in the brain, for a dream, for an ask about a
  dream that was open already (with undo and redo), for an ask about a brain page, and for a worktree made again. What they lead
  to was unchanged each time, and the commits still hold links. The tests failed before the change.
- The real OpenCode 1.19.3 on macOS with a stand-in for the model, so without an account or cost
  (`src/main/bots/opencodeLimits.test.ts`): what a dream wrote stayed in its worktree.
- Files that Windows only lists as links: with a stand-in for that listing.
- Not tried: a real Windows computer, a real model, and the running app.
