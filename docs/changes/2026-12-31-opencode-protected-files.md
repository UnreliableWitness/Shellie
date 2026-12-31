# Bots and dreams: files that start programs, and git's own files, are looked after

Asked by the owner. Follows `2026-12-31-codex-bots.md`, which did the same for Codex.

## What was wrong

Some files in a repository start a program by themselves, or say what an agent may do: `.npmrc`, `.envrc`, `.vscode/`,
`.devcontainer/`, `.mcp.json` and the like. Claude Code never changes these in a run without a person, and Shellie holds Codex
to the same list. OpenCode has no such list, and Shellie gave it none. The bot that repairs a failed build reads a build log,
which can carry hostile text, so on OpenCode such a file could end up in a fix. A person still saw it in the diff before it
went anywhere.

## What changed

- **OpenCode refuses them during the run.** The rules of the repair bot now name every file and folder of the list, at any
  depth (`neverWrite` in `dreamEnv`). Reading them is allowed, as before.
- **Shellie puts them back after the run, whichever agent ran** (`isFixProtected`). At any depth and in any case, also in
  look-alike letters that the disk reads as the same name, and when the name was made a link. When the repository itself has
  such a name as a link, what it leads to is put back too: who changes `conf/npmrc` changes `.npmrc` when that is a link to it.
  The same goes for a link inside a protected folder, and for a folder on the way that is a link.
- **Links the run made are removed**, whatever their name, before anything is put back, and the folder they lead to is left
  alone. The repair names them under "Left as they were" and in its notes. When links are all it made, the run fails and says so.
- **There is one list**, `CLAUDE_PROTECTED`, now in `src/shared/claudeProtected.ts`. OpenCode's rules, Codex's tools and the
  check after the run all use it.
- **You see it where you saw it for the pipeline's files**: under "Left as they were" on the fix, and in the run's notes. When
  such files are all the bot changed, the run fails, and says which files they are and what the bot gave as its reason. Both
  sentences, and what the bot's page says it never does, now also name files that start programs by themselves.
- **The bot says when a fix needs such a file.** Its instructions, on every agent, now tell it to leave the file as it is, and
  to say in its reason which file it is and what should change, so a person can do it. That goes for the pipeline's files too.

Not changed: what the other bots may do, the Implementer's builders (they have rules of their own and your OK), and `.github`.

### Git's own files

Git takes settings from files in the folder it runs in. So before Shellie runs git in a worktree that a bot, a dream or an ask
about a dream could write in, it now makes sure that these files are as git made them (`src/main/services/gitFiles.ts`), for
every agent. That goes for the worktree's `.git` file, for the repository it shares, and for settings of its own: only those
that git copies from your repository, as with a sparse checkout, may be there.

- **Repairs of a build, dreams and asks about a dream**: after each run, also one that failed or was stopped, the repository's
  and the brain's worktree are checked first. When git's files differ, or there is another repository inside, git does not run
  there. The folder is removed without git, and the run ends with "The run changed git's own files, so nothing of it was kept".
  After an ask, the dream's worktree is made again from its branch, so its proposals stay as they were.
- **The worktrees the bots read and keep between runs** (`placeRepo`): the same check, and a fresh copy when it fails.

On OpenCode, bots, dreams and asks are now also refused git's own files during the run, in every letter case. And OpenCode's
snapshots, language servers and formatters are off in every run without a person (`UNATTENDED`): nothing of Shellie's used them.

Your own terminals and tabs, the brain's terminal included, work as before.

## Known gaps

- **A repair that needs such a file is left to a person.** A wrong registry in `.npmrc` is one. If the bot changes other files
  as well, the fix holds only those.
- **OpenCode's rules do not hold everything.** On macOS they tell upper from lower case, so `.NPMRC` is not refused there. What
  gets past them during the run is looked for afterwards: files on the list are put back, and changed files of git end the run.
  Both happen after the run, not at the moment of the write.
- **A link's target is only put back**, not refused during the run.
- **`.codex` and `.agents` are not put back.** They are not on Claude Code's list. Codex itself is refused there.
- **Dreams do not have the list of files that start programs.** They have rules of their own, and a person reads a dream's
  proposals before they go anywhere. Only git's own files are closed to them.
- **A dream's worktree is looked through once after each run**, and once after Shellie starts. That takes about a third of a
  second for 90,000 files on a Mac; other actions on the dream do not wait for it.
- **The list can grow**, and nothing tells us: see `claudeProtected.ts`.

## What was verified

- Unit tests with a row for each name: OpenCode's rules (as macOS and as Windows match them) and the check after the run, both
  separators, upper case, and names that look alike but stay writable. Runs of the bot with real git: files put back, links,
  and a fix that needs such a file.
- The real OpenCode 1.19.3 on macOS, with a stand-in for the model and folders of its own, so without an account or cost
  (`src/main/bots/opencodeLimits.test.ts`, which only runs when asked for): each name was refused at the root, deeper, by its
  whole path and through `..`; the files beside them were written; a patch with one such file was refused as a whole;
  `.NPMRC` was written and then put back.
  Git's own files were refused in all eight letter cases, and OpenCode made no snapshots.
- For git's own files: tests that record every git command and see none in a changed folder before it is gone, for a run that
  ended well, failed and was stopped, in the repository's and the brain's worktree, and for a folder left by an earlier start.
  The same for kept worktrees. With real git: a worktree of another repository, one that names another repository's folder as
  shared, settings of its own, and a sparse checkout, which still works.
- Links to an empty folder, to a folder of the worktree and to one outside it, seen on macOS; the same tests make junctions on Windows:
  the link is gone and named, and the files behind it are unchanged.
- Not tried: the real OpenCode on Windows (its documentation says that case does not count there), and a real model.
