# Who does the work: the person configures the fallback and the sharing

Release 5 of `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md`, and what the owner asked for on
2026-12-26: "The fallback and loadbalancing should be configurable though so you can eg fall back from opus to Astra
etc", in "a visually strong configurator".

## What a person sees

- **AI and cost › Who does the work**: a row per kind of work (tasks, each brain, each bot), with the agents and models
  that do it from left to right. The lit card does the next piece, in the colour of the budget it is paid from. Also
  reached from Home's "Today's budget", Settings › Budgets and Go to.
- **Tasks**: up to four cards, each an agent and a model ("Claude Code · Opus", then "Codex · GPT-6.3-Astra"). In this
  order, or the one with the most left first (this was the checkbox "Share tasks between agents" in Settings). Without an
  order of their own, Shellie picks who takes over, as before; changing a card makes it their own order.
- **A brain and a bot**: a second model, tested as the first is. When a budget holds the first, what Shellie starts by
  itself runs on the second, and the run says so.
- **Try used up** on a budget shows what would happen, on this page only.
- The list "Models" on Limits and models went into this page; that tab is now called Limits.

## How it works

- `settings.taskOrder` (`src/shared/taskOrder.ts`) holds the order; `agentsFor` stays the only place that decides, and the
  page asks the same function (`taskRow`). The first card is also the agent ticked in Settings. Tick another one there, and
  that one goes in front.
- A card is taken without the "used here lately" check: the person chose it. A budget without an amount always has room.
- What OpenCode is paid from follows from its model, so one agent can stand in a row twice with two budgets.
- The model is kept on the tab (`TerminalDef.model`) and given to a **new** conversation: `--model` for Claude Code, `-m`
  for Codex and OpenCode. A conversation that goes on keeps its own model. A repository's own start command that names a
  model wins. An agent picked by hand opens with the model of its first card.
- Codex's models come from the list it keeps itself (`models_cache.json` in its folder); no sign-in file is opened.
- Bots and brains: `runsWith` in the scheduler and `insteadOf` in the brain's jobs settle the model right before a run.
  They take the second only when a budget, and nothing else, holds the first.
- Move earlier on a bot or brain swaps the two in one step (`bot:swap`, `brain:swap`) without testing them again, so a
  model that is signed out just then is not lost.
- A row lights no card for a bot or brain that will not run: switched off here, waiting for an OK, paused, its daily limit
  used, or a second model that cannot take over (`secondHold`).
- A daily limit of a bot or brain counts all its models together, so it never makes it change model.

## Left out on purpose

- The Implementer has no second model: its OK is for one model. Dreams and pictures stay on the first. So does what a
  person starts.
- Bots and brains run on Claude Code or OpenCode only. For them an OpenAI model needs an OpenCode that is signed in to
  OpenAI.
- Copilot CLI cannot be put in the tasks row: it does not get the task.

## Verified

- In a test copy of the app on macOS, with Claude's budget used up: Astra picked for Codex on the page, and a task without
  a repository opened Codex with `-m gpt-6.3-astra`; Codex named that model itself.
- The page in dark with a brain and bots, from sample data; in light with the real app.

## Known gaps

- Only Shellie's own budgets count. A provider's own usage limit is not seen; see `2026-12-26-plan-limits.md`.
- Not run for real: a bot or a brain on its second model, a task's model on Claude Code and OpenCode, Windows.
- A task's model was not tested when it is picked; it is since `2026-12-26-coding-agents-page.md`.
- When a session of Claude Code or Codex is gone, its tab starts a new one, with the model of the card.
- Reopen with another agent opens that agent with its own model.
