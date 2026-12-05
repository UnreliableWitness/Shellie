# Bots: Claude Code or OpenCode, and the model, per colleague (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-engine-choice-design.md` (owner: "one should be able to choose which engine and which model", "be consistent with the rest of the app").

Until now a bot could only run on OpenCode. Step 1 of "Let this computer run the bots" is now "Agent and model": Claude Code or OpenCode, as a brain's settings offer them, then Sonnet, Opus or Haiku for Claude Code or a model from OpenCode's own list. Each colleague chooses for their own computer; the job, the comment and the tags are the project's and do not change.

## How it works

- **One string.** `BotsSettings.model` holds the agent and the model together: an OpenCode `provider/model`, or `claude-code:sonnet`. "Tested" stays one comparison (`testedModel === model`), the scheduler and triage did not change, and a colleague already set up on OpenCode keeps their tested model. Helpers in `src/shared/bots.ts`: `botAgentOf`, `claudeModelOf`, `claudeBotModel`, `isBotModel`, `botModelLabel` ("Claude Code · Sonnet").
- **The Claude Code runner** (`src/main/bots/claudeBot.ts`) starts `claude -p` in the run folder with only the tools Read, Glob, Grep and Write, permission mode `dontAsk`, no MCP servers, no skills or commands, and none of the person's own or the project's settings or hooks. What it may do is a settings file written beside the run folder (`claudeBotSettings`): read the run's two folders, write in `out`. The one settings source left on is the run folder's own `.claude`, and a run folder that has one is refused. It shares the stop, time-out and four-quiet-minutes handling with the OpenCode runner (`botProcess`).
- **What a run used** comes from the result line Claude Code prints when it ends (`modelUsage`): tokens per model, priced with Shellie's own table. A run that is stopped or runs out of time is counted from the messages it did print. A result that names no model is a failed run: nobody could say which model answered or what it cost. A model in that list that is not the chosen one throws the run away and switches bots off, as with OpenCode.
- **The limit a day** is one for both agents: OpenCode's use from its database plus a count per day of what Claude Code runs reported, kept in the bot store apart from the runs (`claudeDay`; the run list keeps only the newest 200 and loses a try that is thrown away). The limit can be in euros whenever Shellie has a price for the model, which it has for Claude's three; a run of a model without a price counts as over a euro limit.
- **The test** of a Claude Code model is one small call in the same locked-down setup (`testClaudeBot`).
- **Steps while it runs** ("Reading the brain: wiki/retry.md") are read from Claude Code's lines as from OpenCode's (`progress.ts`).
- `agentCall` picks the runner from the model; the engine and the real-run test both go through it.

## Verified

- **The lock, for real** (Claude Code 2.1.337, Haiku, 2026-12-05): the run read its work item, searched its own folder and wrote `out/report.json`; a write in the work folder and a read, a grep and a glob outside the run's folders were refused; it had no shell or web tool to ask for. Its result named one model.
- **A real Triage run on Claude Code** against `unreliablewitness/Shellie` (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/realRun.test.ts`, five times, the last after the cleanup pass): claimed, ran in about 20 seconds, posted the comment and the tags. 78 099 tokens, €0.0047, nothing dropped from the report. This is the first real model answer to the triage prompt. It also showed that the claim tags stayed on the item: fixed in `2026-12-05-bots-tags-replace.md`.
- `claudeBot.test.ts` (15 tests, a fake Claude Code as a real process: flags, result, another model, no result, quiet, stop), the limit with Claude Code runs, the step words, `bot:test` for both agents, the setup screen (Claude Code by default when it is installed, its three models, a tested choice, another agent is not a tested choice).
- The new step looked at in a browser with the app's styles, light and dark.

## What the review found

A fresh review of the branch, before it was a pull request:

- **A search could leave the run folder.** The allow list named `Glob` and `Grep` without a path, and a rule that names only a tool allows it everywhere. Checked for real: with those two rules the run printed a file outside its folder and lines of `/etc/hosts`; without them the same grep, glob and read were refused, and searches inside the folder still worked. A work item is written by anyone with access to Azure DevOps, and what a bot reads can end up in a comment, so this was the one that mattered. The rules are gone and a test fails if a rule without a path comes back.
- A result without `modelUsage` passed as "the chosen model alone, nothing used": now a failed run.
- The day's Claude Code use was summed from the run list, which keeps 200 runs and drops a thrown-away try: now a count of its own.
- A stopped or timed-out Claude Code run counted nothing: now counted from what it printed.
- The settings went as JSON on the command line with an empty `--setting-sources` value; neither survives Windows PowerShell with an npm-installed Claude Code. Now a file and the value `local`.
- An agent that is not installed could be picked; now it cannot, as the design says.

Not changed, on purpose: a colleague whose Claude Code is set up with an API key or another provider runs bots on that, as every other Claude Code run in Shellie does. "On your Claude Code licence" means whatever their Claude Code bills.

## Cleanup pass

Four cleanup reviews (reuse, simplification, efficiency, right depth) after the pull request was opened:

- The per-day count and the run's own report are named for what they are (`reported`, `onUsed`), not for Claude Code: OpenCode's use is pulled from its database, an agent that reports its own use pushes it. Only the runner says `claude`.
- A run's use is counted from its messages as the lines arrive; the whole output is no longer kept a second time for the case that the run does not end.
- The agent names and list come from the brain's (`BRAIN_AGENT_LABELS`), the default agent from `defaultBrainAgent`, the real-path pair from `folderPaths`; the screen's model derivation is two values instead of five.
- Gone: the `used` a call returned beside saying it through `onUsed`, the unused `WENT_QUIET`, a label that was built and then stripped again.

Left, on purpose:

- One table per agent (run, test, model known, has a price) instead of the four places that ask which agent it is; with it, "Test" would go through the engine and count against the day. A change of its own.
- The shared process code (`botProcess`, `BotCallFailed`) still lives in `opencodeBot.ts`; moving it touches imports outside this change.
- The pricing loop "euros are unknown once one model has no price" exists three times (dreams, bots' database read, here), and the token mapping of a Claude Code usage block twice (the transcript reader, here).
- The "which agents are on this computer" effect and the "(found)" option are copied from a brain's settings; a shared hook would touch five screens.

## Known gaps

- **Windows.** The permission rules name absolute folders; their form for a Windows path (`//C:/…`) is a guess and has not run there. A wrong form refuses the report (the run fails with "no report"), it does not open anything up.
- Not checked: whether a `CLAUDE.md` inside a checked-out repo of the run folder is loaded as instructions. The repos are the team's own, and the bot reads them anyway.
- A user-data folder whose path holds `(`, `)`, `[` or `*` is not escaped in the rules; the run would fail with "no report".
- A euro limit leaves no room on a day that also had OpenCode use without a price (a free model in the morning, Claude Code with a euro limit in the afternoon): it waits until the next day or until the limit is set in tokens.
- **What the comment looks like.** The real answer was correct and every line pointed at something real, but it is five paragraphs. Whether that is "one comment, less is more" is the owner's to judge; the format is the engine's, not this change's.
- Claude Code itself was never seen to use a second model in a run; if a version starts doing that for small side tasks, bots switch themselves off with "another model answered".
- The cost ledger should see a Claude Code bot run as a bot's cost, since it knows bot runs by their folder; that was not looked at.
- Dreams still run on OpenCode only.
