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
- **A dream never changes a link.** When it edits such a small file, or puts something in its place, Shellie puts the link back
  and names it on the dream's page, for the repository and for the brain. The same goes for an ask: the link is under "Left as
  they were". A link the dream made is removed. When links were all it changed, the journal says so. A dream is now told to
  change the file a link leads to instead, if it may. Before this, a rule added to `CLAUDE.md` could break that file where it
  is a link to `AGENTS.md`.
- **A proposal that changes a link goes nowhere.** An older dream can still have one. Add to the brain, sending the dream and
  opening it as a task refuse it, name the proposal and ask you to drop it.
- **What a dream put back in the brain is now named on its page**, as it already was for the repository.
- **An allowed folder that is a link is said so**: "This is a link to .agents/skills. Allow .agents/skills instead." You see it
  when you add the folder, and with the result of a dream. Shellie never follows the link unasked. A dream with other
  allowed folders goes on without this one; with none left it does not start, and says why. An ask does the same. `.apm` is
  no longer suggested when it is a link. When the folder it leads to is allowed already, it says so, and asks you to remove
  the link from the list.
- **A repository forgets its earlier failures when you change its folders**, whatever they were, so it dreams again by itself.
- **Dreams that are already open are put right.** Before an ask about a dream starts, after it ends, and on undo and redo, the
  links in the worktrees are removed, never what they lead to, and git writes them again as small files. Proposals, undo and
  redo are commits, so they stay as they were. A worktree that is made again after an ask has small files from the start.
- **After an ask that was stopped, timed out or failed, the dream's worktree is looked through on every action**, until a next
  ask ends by itself: such a run may still be writing for a moment. It is also looked through again before each ask starts.

And in the bot that repairs a build:

- A link of the repository that it changed is put back and named, as in a dream.
- On Windows, a file or folder that is only stored in another way (deduplicated, or in the cloud) is no longer taken for a link.
- A folder of the repository that was replaced by a link comes back with one git command, not one for each file in it.

Your own checkout, your tasks and your terminals are not touched.

What Shellie's telemetry gets:

- **A refusal that names a proposal or a folder sends a fixed sentence instead.** You still read the full one. What these
  steps log themselves of a git or disk error is only its code.
- **The same now holds for every other failed call whose reason stays on your computer** (`docs/telemetry.md` lists them). The
  fixed sentence was sent for those before too, but the full reason could go along a second time, from the app's log or from the
  notice that showed it. It is now taken out in one place, just before anything is sent, as long as it stands there as it was
  or cut off at the end.

## Known gaps

- **With only linked folders left, a dream does not start**, also when it may update the brain. It says so on the Dreams page.
- **A folder that was allowed before and is a link is only said at the next dream**, not on the setup page.
- **Undo and redo look through the worktree once more than before**, the end of an ask twice, and a dream once after each run.

## What was verified

- With real git: links to a file and to a folder outside, in the repository and in the brain, for a dream, for an ask about a
  dream that was open already (with undo and redo), for an ask about a brain page, and for a worktree made again. What they lead
  to was unchanged each time, and the commits still hold links. The tests failed before the change.
- Also with real git: a link that was edited, deleted, renamed, or replaced by a file or a folder, and a file or folder made a
  link; and allowed folders that lead to another folder, by way of a second link, outside the repository, to a closed folder,
  and in a circle.
- With the real telemetry client: of the refusals that name a proposal or a folder, and of the failures around them, no title,
  folder or file name is sent.
- The real OpenCode 1.19.3 on macOS with a stand-in for the model, so without an account or cost
  (`src/main/bots/opencodeLimits.test.ts`): what a dream wrote stayed in its worktree.
- Files that Windows only lists as links: with a stand-in for that listing.
- Not tried: a real Windows computer, a real model, and the running app.
