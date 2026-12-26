# The limit of a person's own plan moves work on too

On 2026-12-26 the owner asked whether Shellie falls back to another model once a daily limit is reached, and said yes to
adding the one it did not see: the limit of a plan with Anthropic or OpenAI (5 hours, a week, one model), which can be
reached while the budget in Shellie has room. Builds on `2026-12-26-who-does-the-work.md`.

## What a person sees

- A card on **Who does the work** says "At its plan's limit until 19:40", and the next one is lit. A new task goes there
  and says why: "Claude Code has reached its plan's limit, until 19:40".
- A limit for one model stops that model only: from "Claude Code · Fable" a task can go to "Claude Code · Opus".
- A bot or brain goes to its second model for what it starts by itself, or waits until the reset. Dreams wait.
- What a person starts is never held. Without another agent that is free, a task starts anyway, with a warning.

## How it works

- Nothing is asked of Anthropic or OpenAI. The pass that reads the usage every 30 seconds also reads what the agents write
  of their limits: Claude Code's own error line with `quotaLimits` (`parseLimitLine`), and Codex's `rate_limits` in
  `token_count`, full at 100% (`planSaid`). Both name the time of the reset. Bots and brains on Claude Code write the same
  files, so their limits are seen too.
- `src/shared/planLimit.ts` has the rule. A limit ends at its reset, or earlier: when Claude Code answers again, more than
  two minutes after it was refused (another account, a bigger plan), or when Codex says that its windows have room.
- It belongs to the agent, not to the budget: OpenCode with an Anthropic key does not run on the plan.
- `agentsFor` treats it as used up, `budgetStops` answers `plan`. A used-up month goes before it. Letting work go on past a
  budget does not lift it.
- When a brain's job fails because its agent is out of usage, the usage is read before the next one starts, so the jobs
  behind it wait instead of failing too. The one that met the limit is shown as failed.
- An agent a person picks opens with its first model in the order that has room (`pickedModel`).
- Kept in the budget's file (`planLimits`), so it still holds after a restart.

## Verified

- Tests with lines in the shape both agents write. The reader over the real files of a Mac: every refusal of Claude Code
  was read, with its model and a reset after it, and none that had reset still held. Codex's files there had no full window.

## Known gaps

- A card without a model does not know that it runs on the one model at its limit. Name the model on the card.
- An answer that took more than two minutes, begun before the refusal, ends a limit too early; the next refusal sets it
  again.
- Codex at its limit was never seen for real; that it writes its last count then is taken from its format.
- OpenCode's own free limit is not read. An agent already at work is not moved, and a build that is under way is not held.
- Not seen on Windows.
