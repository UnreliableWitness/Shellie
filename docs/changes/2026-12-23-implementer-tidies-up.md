# The Implementer tidies up its change before the review (a setting, off)

The Implementer has a new tick on its page, "Tidy up the change before the review", per project on this computer and off by default. With it on, the agent goes over its own change once after the build passed Shellie's check, and makes it simpler. Then Shellie checks again. When that does not go well, it goes back to the version before and has that reviewed.

## How it works

- **When.** Once per build, after the first round whose check passed and before the first review. The setting counts at that moment (`BotsSettings.tidies`, a list of bot ids; `bot:tidyOf`). It is no round of the three. With the setting off nothing extra is saved, run or shown.
- **The agent.** `tidyPrompt` (`buildPrompts.ts`), the same text for Claude Code and OpenCode; `/simplify` is not called. It goes on in the builder's session, or in a new one when that is gone. It is called as a build round is (`builderCall` in `steps.ts`), so limits, permissions, guards, masks, usage and cost are the same. The rules are the builder's own text, shared and not copied. It has 20 minutes over all its calls (`TIDY_MS`).
- **After it** (`pipeline.ts`). Nothing changed: straight to the review. Changed: the full check. Passed: the round's checks are replaced and the review reads that code. Not passed, out of time, no readable report, failed, or a limit reached halfway: back. A limit that leaves no room to begin is waited for.
- **Going back** (`tidyBack.ts`). Right after each call Shellie keeps what the agent left: per repository the commit, the branch and a hash of each uncommitted file. It only goes back when exactly that is still there. What was not committed is committed first, then `git reset --keep` goes to the commit that was checked; that refuses to write over changed files. The log names the commit with what was put back. No stash: the stash list is shared by all worktrees.
- **A person in between.** Is anything else there, or did Shellie crash during the call so that nobody knows whose it is, then nothing is put back and what is there is checked again, as the pipeline does after any change since a check.
- **Kept** in the optional `Build.tidy`, with no new value in an existing field: `step` stays `review`. A `tidy` that cannot be read is dropped, not the build. An older Shellie keeps the field, sees that the code is not what was checked, checks it again and reviews that.
- **On screen.** It is part of the Build row, "Tidying up the change", with its time and "at most 20 min". The log says what came of it. Its tokens and minutes count with the building, and the info icons say so when there was a tidying up. The reviewer is not told.

## Verified

- Tests: the pipeline cut off at every moment with the setting on, in both outcomes; 60 random builds, 40 of them with the setting on, with a person's commits and files in between; going back on real git repositories; the whole app with a stand-in agent for each outcome; the OpenCode stand-in; old and new settings and `builds.json`.
- One real build with Claude Code Haiku on the Azure DevOps test project: it was quit and resumed while building, then tidied in the builder's session in 7 seconds with nothing to change, and was reviewed.
- Pictures of the setting and the Bot tab at 1280 and 900, dark and light.

## Known gaps

- No real agent has changed something while tidying yet, and OpenCode was only tried with its stand-in.
- A file or commit a person makes while the agent is tidying cannot always be told from the agent's. When it names the file in its report, the build waits for the person. When the call ends without a report, the file is put aside in the commit that the log names. That commit is on no branch, so git may remove it after some weeks, or sooner when the task is removed.
- After a crash during the call nothing is put back. When the check of what is there fails, that takes one of the three rounds.
- A repository the agent made inside the repository is not removed: the check finds it and a round follows.
- Telemetry does not count the tidying up. Its tokens and time are in no event.
