# The Bot tab shows what goes on

2026-12-23. A build of the Implementer stood on "Making the task" for a long time in a big repository, and nothing told whether it made the worktree, ran the setup or ran the tests before the change. The task's Bot tab and the page of the run now say it, with the output and a log.

## What a person sees

- **Now.** The busy step says what goes on, since when (it counts) and how long it may take: making the worktree, the project's setup with the step or command that runs, starting the item, the tests before the change by repository, waiting for the agent's first word, the agent with what it did and said last, the look at the commits, the tests by repository, the reviewer, opening the pull requests. After a minute without anything new it says so, with what ends it and when: the whole setup after 60 minutes, `git worktree add` after 5, the tests after 30, an agent that says nothing after 10 (also before its first word).
- **Its output.** The last lines of the setup or the tests, live, twelve in sight. It stays at the end only while the reader is there; for one who scrolled up the shown lines stay as they are. A progress bar moves, also in the tests. Output of the Setup tab has "Open the Setup tab".
- **The log.** Every phase, part, round and outcome, and what the agents read, edited, ran and said, with times and durations; at most 500 lines. Open while the build goes on; Close is kept for that build (the last 20 builds). It is there after a restart.
- **So far.** Tokens, cost, minutes, and files changed with + and −. Finished steps and rounds say how long they took. A setup that was cut off has a time too, but is called done only when it is (`BuildView.setUp`).

## How it works

- `src/shared/buildLive.ts` is the contract: `build:log` gives all of it, the event `build:live` what changed since. It replaces `build:line` and `BuildView.doing`.
- `buildLive.ts` (main) keeps it. `steps.ts` tells it the phases, `setupWatch.ts` the setup, `check.ts` the tests, `buildAgent.ts` the lines of the agent, `BuildStore.onSaved` the rounds and outcomes. A window gets at most two updates a second, and only while it follows.
- The log is `logs/<build>.live.jsonl` beside the run logs: the last 20 builds of a project, rewritten when it is over 2,000 lines. Only this user can read it (mode 0600), and it goes when the task is discarded. `builds.json` gets only the optional `setupMs`, `beforeMs` and `checkMs`.
- `outputLines.ts` draws what a command prints as a small terminal would: CRLF, colour codes and lines that are written over show as their last state. `setupWatch.ts` looks there for the row `$ <command>`, so it also knows a command that Windows' console draws with a move of the cursor.
- `runWithInput` has `lineStates`: `onLine` is then also given each state of a progress bar. Only the tests of a build ask for it; what is counted is still the whole line.
- Output is masked over chunks and once more over whole lines, with what the mask holds back drawn in, before anything is cut. Behind a masked value nothing stays on its line: it could be the end of a longer one. This computer's folders are taken out. A command of an agent is shown whole: its first line, masked, at most 200 characters. None of it goes to telemetry, the item, the brain or a pull request.
- **The setup of a bot's task has 60 minutes in all**, also over a quit; a setup that runs anew has them again. Then its processes end, also one that ignores the hang-up (`TerminalManager.end`; `killTree` is only a hang-up on macOS), nothing more is copied (from what was, the stored secrets are still taken out), no tab is opened, and the build fails like any failed setup, with the last line it printed. A person's own task has no limit. A tab that Shellie stopped itself leaves no exit code, so `taskSetup.isStopped` remembers that it was seen to end; without that the empty task would have stayed.
- A build from before this has no live log: the page shows what its agents printed, from the run logs, without times. One that ran while Shellie was updated shows both.
- **The files a setup copies from a person's own folder**, for every task: an entry behind a link in the worktree is left out, with a line in the setup's log, and stored secrets are taken only out of the files that were copied, not out of what the branch has beside them.

## Verified

- Tests: the phases in order over a quit and a new start with the app's own handlers, the limit of the setup with the process and the task gone, masks over chunks, rewritten lines, the update rate, builds without a log, and the pages for each phase.
- One real build on the Azure DevOps test project with Claude Code Haiku, across a quit, to a pull request: every phase was in the log in its order. Its items were closed and its pull request abandoned.
- Pictures of every phase at 1280 and 900 wide, dark and light.

## Also: closing a terminal on Windows

Since v1.225.0 the terminal host waits up to three seconds for an exit code that Windows tells late. It did so for a terminal that Shellie closed itself too, whose code may never come, and who closed it gave up after the same three seconds. Finish and Discard could take seconds longer, and the task of a setup that was ended after its 60 minutes could stay. A terminal that is closed is not waited for any more (`killed` in `src/main/terminalHost/host.ts`), and `KILL_WAIT_MS` is five seconds, for the hosts of v1.225 and v1.226 that still run.

## Known gaps

- No real build was run on Windows; the automatic tests run there.
- OpenCode was not run for real with this; its lines are covered by tests.
- Test counts are in the log only for the test tools Shellie can count. `node --test` says "they pass".
- The `git fetch` of a setup has no time limit of its own, for a person can be signing in. One that hangs is not killed at the 60 minutes; Shellie stops waiting for it after ten seconds.
- On Windows a progress bar of the tests shows as lines under each other: PowerShell makes a line of each state.
- Tests that print dots on one line, without a line end or a CR, still count as silence until that line ends.
- The logs of what the agents printed (`runLog.ts`, for all bots) have the usual file mode, and go by the "last 40" rule only.
- A secret over a line that Windows' console broke itself is masked too, after a line end and after a move of the cursor. The end of a value that is drawn before its start shows until the start comes. Up to two letters of the start of a value can show while the rest has not come.
- The running command of the Setup tab is known by the `$ command` line the tab prints. A tool that prints the exact next command that way moves it on too early. A Setup tab that is made taller than 30 rows and then drawn again on Windows can show a row in another place here: a command can then begin again in the log, or be there twice.
