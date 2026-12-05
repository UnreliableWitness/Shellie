# Bots: Claude Code or OpenCode, and the model, per colleague (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-bots-engine-choice-design.md` (owner: "one should be able to choose which engine and which model", "be consistent with the rest of the app").

Until now a bot could only run on OpenCode. Step 1 of "Let this computer run the bots" is now "Agent and model": Claude Code or OpenCode, as a brain's settings offer them, then Sonnet, Opus or Haiku for Claude Code or a model from OpenCode's own list. Each colleague chooses for their own computer; the job, the comment and the tags are the project's and do not change.

## How it works

- **One string.** `BotsSettings.model` holds the agent and the model together: an OpenCode `provider/model`, or `claude-code:sonnet`. "Tested" stays one comparison (`testedModel === model`), the scheduler and triage did not change, and a colleague already set up on OpenCode keeps their tested model. Helpers in `src/shared/bots.ts`: `botAgentOf`, `claudeModelOf`, `claudeBotModel`, `isBotModel`, `botModelLabel` ("Claude Code · Sonnet").
- **The Claude Code runner** (`src/main/bots/claudeBot.ts`) starts `claude -p` in the run folder with only the tools Read, Glob, Grep and Write, permission mode `dontAsk`, an allow list of "read the run folder, write in `out`", no MCP servers, no skills or commands, and none of the person's own settings or hooks (`--setting-sources ""`). It shares the stop, time-out and four-quiet-minutes handling with the OpenCode runner (`botProcess`).
- **What a run used** comes from the result line Claude Code prints when it ends (`modelUsage`): tokens per model, priced with Shellie's own table. A model in that list that is not the chosen one throws the run away and switches bots off, as with OpenCode.
- **The limit a day** is one for both agents: OpenCode's use from its database plus what the day's Claude Code runs reported (`botLimit`'s `claudeUsed`). The limit can be in euros whenever Shellie has a price for the model, which it has for Claude's three; a run of a model without a price counts as over a euro limit.
- **The test** of a Claude Code model is one small call in the same locked-down setup (`testClaudeBot`).
- **Steps while it runs** ("Reading the brain: wiki/retry.md") are read from Claude Code's lines as from OpenCode's (`progress.ts`).
- `agentCall` picks the runner from the model; the engine and the real-run test both go through it.

## Verified

- **The lock, for real** (Claude Code 2.1.337, Haiku, 2026-12-05): asked to do seven things, the run read its work item, wrote `out/report.json`, was refused a write in the work folder and a read of `/etc/hosts`, and had no shell or web tool to ask for. Its result named one model.
- **A real Triage run on Claude Code** against `unreliablewitness/Shellie` (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/realRun.test.ts`, twice): claimed, ran in about 20 seconds, posted the comment and the tags. 78 099 tokens, €0.0047, nothing dropped from the report. This is the first real model answer to the triage prompt. It also showed that the claim tags stayed on the item: fixed in `2026-12-05-bots-tags-replace.md`.
- `claudeBot.test.ts` (11 tests, a fake Claude Code as a real process: flags, result, another model, no result, quiet, stop), the limit with Claude Code runs, the step words, `bot:test` for both agents, the setup screen (Claude Code by default when it is installed, its three models, a tested choice, another agent is not a tested choice).
- The new step looked at in a browser with the app's styles, light and dark.

## Known gaps

- **Windows.** The permission rules name absolute folders; their form for a Windows path (`//C:/…`) is a guess and has not run there. A wrong form refuses the report (the run fails with "no report"), it does not open anything up.
- **What the comment looks like.** The real answer was correct and every line pointed at something real, but it is five paragraphs. Whether that is "one comment, less is more" is the owner's to judge; the format is the engine's, not this change's.
- A Claude Code run that fails or is stopped before its result line counts no tokens against the limit.
- Claude Code itself was never seen to use a second model in a run; if a version starts doing that for small side tasks, bots switch themselves off with "another model answered".
- The cost ledger should see a Claude Code bot run as a bot's cost, since it knows bot runs by their folder; that was not looked at.
- Dreams still run on OpenCode only.
