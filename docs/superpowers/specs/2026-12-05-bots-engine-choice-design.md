# Bots: choose the agent and the model

Owner, 2026-12-05: "I think one should be able to choose which engine and which model", and on which engines: "be consistent with the rest of the app". Adds to `2026-12-05-bots-design.md`, which fixed OpenCode as the only agent for bots.

## Why

A bot runs on a colleague's own licence. Today that licence has to be OpenCode. A colleague whose licence is Claude Code cannot run the project's bots at all, and on 2026-12-05 the free OpenCode models were out of usage for the day, which stopped every bot.

## What changes

- **The same choice as a brain has.** Step 1 of "Let this computer run the bots" becomes "Agent and model": Agent is Claude Code or OpenCode (one that is not installed cannot be picked, as in a brain's settings); Model is Sonnet, Opus or Haiku for Claude Code, or one from OpenCode's own list for OpenCode. Then Test, as now.
- **Each colleague chooses for their own computer.** The bot's job, comment and tags are the project's and do not depend on the agent. One colleague on Claude Code and one on OpenCode run the same bots side by side.
- **Changing the agent or the model needs a new test** before bots take work again, as changing the model does now.
- **The same three guarantees on both agents:**
  1. The bot may read the run folder and write only in `out/`: no commands, no web, no sub-agents, no MCP servers.
  2. The run's tokens count against the colleague's limit a day. One limit for bots, whichever agent.
  3. After every run Shellie checks which models took part; another model than the chosen one throws the run away and switches bots off on this computer.
- **The comment still says** "Triage, by Shellie" and nothing about the agent.
- **Euro limit.** Shellie has prices for Claude models, so with Claude Code the limit can be in euros as well as tokens. With OpenCode it stays tokens, as now.

## Not changing

- Dreams keep running on OpenCode only.
- GitHub Copilot CLI is not offered: the rest of the app offers Claude Code and OpenCode for unattended work, and Copilot has no known way to forbid commands and web for one run.
- Bot cost stays local only, level `bot` in the ledger (the billing question is still open).
- Existing setups keep working: a colleague who switched bots on with OpenCode stays on OpenCode with their tested model.

## Approaches

1. **A runner per agent behind one small interface (chosen).** `botCall` becomes the OpenCode runner; a Claude Code runner sits beside it. Both take the run folder and the prompt and give back tokens, the models that took part and the steps. Triage, the scheduler, claims and the screens do not know which one ran.
2. Run bots through the brain's job runner. It already speaks both agents, but it lets the agent edit the brain and loads the brain's skills; a bot must be able to do less than that, so its rules would have to be bent for bots.
3. Claude models through OpenCode. Needs an Anthropic API key or paid Copilot requests; the rule is the colleague's own subscription and no extra AI cost.

## Left to the builder

- The exact Claude Code flags for guarantee 1, read from Claude Code's documentation and proven by a test run that tries a command and a web fetch and is refused.
- Where tokens and the models of a run are read from for Claude Code (its result event), and what to do with a helper model Claude Code itself uses beside the chosen one, if it does.
- A real Triage run on Claude Code against the test project, as `realRun.test.ts` does for OpenCode. This is also the first real model answer to the triage prompt.
