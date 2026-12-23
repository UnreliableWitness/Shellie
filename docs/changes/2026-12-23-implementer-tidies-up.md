# The Implementer tidies up its change before the review (a setting, off)

The Implementer has a new tick on its page, "Tidy up the change before the review", per project on this computer and off by default. With it on, the agent goes over its own change once after the build passed Shellie's check, and makes it simpler. Then Shellie checks again. When that does not go well, it goes back to the version before and has that reviewed.

## How it works

- **When.** Once per build, after the first round whose check passed and before the first review. The setting counts at that moment (`BotsSettings.tidies`, a list of bot ids; `bot:tidyOf`). It is no round of the three. With the setting off nothing extra is saved, run or shown.
- **The agent.** `tidyPrompt` (`buildPrompts.ts`), the same text for Claude Code and OpenCode; `/simplify` is not called. It goes on in the builder's session, or in a new one when that is gone. It is called as a build round is (`builderCall` in `steps.ts`), so limits, permissions, guards, masks, usage and cost are the same. The rules are the builder's own text, shared and not copied. It has 20 minutes over all its calls (`TIDY_MS`).
- **After it** (`pipeline.ts`). Nothing changed: straight to the review. Changed: the full check. Passed: the round's checks are replaced and the review reads that code. Not passed, out of time, no readable report, failed, or a limit reached halfway: back. A limit that leaves no room to begin is waited for.
- **Going back** (`tidyBack.ts`), in two steps. Right after each call Shellie keeps what the agent left: per repository the commit, the branch and a hash of each uncommitted file. It only goes back when exactly that is still there.
  1. `setAside` makes a commit of everything that would go, with an index file of its own: no file, branch or index of the task changes. That includes a file git ignores now but the checked version has. Each repository gets a ref, `refs/shellie/aside/<build>/<repository>`, and all of them are looked at before the first ref is made. Refused here, in words: a submodule that changed, an unfinished rebase, a sparse checkout, names that differ only in capitals, a file that became a folder, and whatever git cannot do.
  2. `putBack` moves the folder to the commit that was checked. Before each repository is touched, every file must be as in the ref or as in the checked version. So it can be done again after it was cut off anywhere. When git cannot finish, as with a file that a program holds open on Windows, the build waits, says that the folder is only partly back and where everything is, and tries again.
- **What is set aside stays.** Shellie never pushes these refs (it pushes a branch by its name) and never removes them: they outlive the task and its worktree. They go with the clone, or with `git update-ref -d <ref>`. The Bot tab and the run page show the files per repository, with the commands to see one, get one back or make a branch of it all.
- **A person in between.** Is anything else there, or did Shellie crash during the call so that nobody knows whose it is, then nothing is put back and what is there is checked again. While the bot tidies, the Bot tab asks not to change anything in the folder.
- **Rounds.** When nothing could be put back although only the tidying up came in between, a build may have one round more (`Tidy.free`, `roundsOf`).
- **Kept** in the optional `Build.tidy`, with no new value in an existing field: `step` stays `review`. A `tidy` that cannot be read is dropped, not the build. An older Shellie keeps the field, sees that the code is not what was checked, checks it again and reviews that.
- **On screen.** It is part of the Build row, "Tidying up the change", with its time and "at most 20 min". The log says what came of it. Its tokens and minutes count with the building, and the info icons say so when there was a tidying up. The reviewer is not told.

## Verified

- Tests: the pipeline cut off at every moment with the setting on, in both outcomes; 60 random builds, 40 of them with the setting on, with a person's commits and files in between; going back on real git repositories, cut off at every git command, with two repositories, submodules, odd file names, Windows line ends and 700 files; the whole app with a stand-in agent for each outcome; the OpenCode stand-in; old and new settings and `builds.json`.
- One real build with Claude Code Haiku on the Azure DevOps test project: it was quit and resumed while building, then tidied in the builder's session in 7 seconds with nothing to change, and was reviewed. That was before going back was rewritten; it did not go back.
- Pictures of the setting, the Bot tab and what was set aside at 1280 and 900, dark and light.

## Known gaps

- No real agent has changed something while tidying yet, and OpenCode was only tried with its stand-in.
- A file or commit a person makes while the agent is tidying cannot always be told from the agent's. When the agent names the file in its report, the build waits for the person. Otherwise it can go back with the agent's work; it is in the ref then.
- The refs are never cleaned up, so they keep their files in the clone. A file with a secret that lay uncommitted in the folder can be in one, on this computer only.
- Where Shellie does not put the folder back (names that differ only in capitals, a sparse checkout, a submodule, a file that became a folder), a tidying up that was cut off can reach the review, once everything is committed and the whole check passes.
- After a crash during the call nobody can tell whether a person worked there. Nothing is put back, and a check that fails then takes one of the three rounds.
- A file that git ignored only because of the tidying up is still there after going back. The next look finds it and the build waits for the person.
- A file that is saved in the very moment git writes the checked version can be lost: Shellie looks right before, and git itself once more at the files it knows.
- When git or the computer dies while it writes a file, that file can be half written. It is then neither version, so nothing more is put back and the build checks what is there. All of it is in the ref.
- A name with quotes and signs that a shell acts on gets no command on screen; the branch command is always there.
- A file held open on Windows was only imitated in a test; going back was not run on Windows.
- A repository the agent made inside the repository is not removed: the check finds it and a round follows.
- Telemetry does not count the tidying up. Its tokens and time are in no event.
