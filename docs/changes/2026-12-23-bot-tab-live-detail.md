# The Bot tab shows what goes on

2026-12-23. A build of the Implementer stood on "Making the task" for a long time in a big repository, and nothing told whether it made the worktree, ran the setup or ran the tests before the change. The task's Bot tab and the page of the run now say it, with the output and a log.

## What a person sees

- **Now.** The busy step says what goes on, since when (it counts) and how long it may take: making the worktree, the project's setup with the step or command that runs, starting the item, the tests before the change by repository, waiting for the agent's first word, the agent with what it did and said last, the look at the commits, the tests by repository, the reviewer, opening the pull requests. After a minute without anything new it says so, with what happens at the limit.
- **Its output.** The last lines of the setup or the tests, live, twelve in sight. It stays at the end only while the reader is there. Output of the Setup tab has "Open the Setup tab".
- **The log.** Every phase, part, round and outcome, and what the agents read, edited, ran and said, with times and durations; at most 500 lines. Open while the build goes on; Close is kept for that build (the last 20 builds). It is there after a restart.
- **So far.** Tokens, cost, minutes, and files changed with + and −. Finished steps and rounds say how long they took.

## How it works

- `src/shared/buildLive.ts` is the contract: `build:log` gives all of it, the event `build:live` what changed since. It replaces `build:line` and `BuildView.doing`.
- `buildLive.ts` (main) keeps it. `steps.ts` tells it the phases, `setupWatch.ts` the setup, `check.ts` the tests, `buildAgent.ts` the lines of the agent, `BuildStore.onSaved` the rounds and outcomes. A window gets at most two updates a second, and only while it follows.
- The log is `logs/<build>.live.jsonl` beside the run logs: the last 20 builds of a project, rewritten when it is over 2,000 lines. `builds.json` gets only the optional `setupMs`, `beforeMs` and `checkMs`.
- `outputLines.ts` draws what a command prints as a small terminal would: CRLF, colour codes and lines that are written over show as their last state.
- Output is masked over chunks and once more over whole lines before anything is cut. This computer's folders are taken out. A command of an agent is shown whole: its first line, masked, at most 200 characters. None of it goes to telemetry, the item, the brain or a pull request.
- **The setup of a bot's task has 60 minutes in all**, also over a quit; a setup that runs anew has them again. Then its processes end and the build fails like any failed setup, with the last line it printed. A person's own task has no limit. A tab that Shellie stopped itself leaves no exit code, so `taskSetup.isStopped` remembers that it was seen to end; without that the empty task would have stayed.
- A build from before this has no live log: the page shows what its agents printed, from the run logs, without times. One that ran while Shellie was updated shows both.

## Verified

- Tests: the phases in order over a quit and a new start with the app's own handlers, the limit of the setup with the process and the task gone, masks over chunks, rewritten lines, the update rate, builds without a log, and the pages for each phase.
- One real build on the Azure DevOps test project with Claude Code Haiku, across a quit, to a pull request: every phase was in the log in its order. Its items were closed and its pull request abandoned.
- Pictures of every phase at 1280 and 900 wide, dark and light.

## Known gaps

- Nothing was run on Windows.
- OpenCode was not run for real with this; its lines are covered by tests.
- Test counts are in the log only for the test tools Shellie can count. `node --test` says "they pass".
- A `git fetch` or `git worktree add` that hangs is not killed at the limit; Shellie stops waiting for it after ten seconds.
- Windows' console breaks long lines itself: a secret over such a break is not recognised. Up to two letters of the start of a value can show while the rest has not come.
- The running command of the Setup tab is known by the `$ command` line the tab prints. A tool that prints the exact next command that way moves it on too early.
