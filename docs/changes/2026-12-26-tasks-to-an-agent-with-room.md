# Tasks go to an agent with room

Release 4 of `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (approved by the owner on 2026-12-26).

## What a person sees

- When today's share of your own agent (the one ticked in Settings › Agents) is used, a new task starts on the agent with
  the most euros left today. You are told: "Started on Codex: Claude has used today's share."
- Before the click: the button says "Start on Codex" with the reason, the Sprint page and New task say it above, and
  Home's "Today's budget" says who gets new tasks and who is next.
- The start menu says what each agent has left. An agent picked there, or ticked by hand in New task, is never changed.
- When no agent has room, you are warned and the task starts on your own agent. A budget never keeps you from starting.
- On the task, for as long as it exists: at the agent's tab (on hover) and in its Usage tab, "On Codex, because Claude
  had used its share for the day."
- Settings › Budgets has **Share tasks between agents**, off at first. On: every new task goes to the agent with the most
  left, not only when your own has nothing.

Nothing changes for who has no monthly budget with an amount. Who has one agent with a budget is told when its share
is used, and starts as before.

## How it works

- `agentsFor` in `src/shared/roomToday.ts` is the only place that decides. It gets `agents:room`: the agents found on this
  computer, the budget each is paid from and what that has left today (`src/main/budget/agentRoom.ts`).
- A task moves only to an agent that gets the task and the brain (so not Copilot CLI), has a budget with an amount, and
  **was used on this computer in the last 30 days**. That last one stands in for "signed in": Shellie does not open the
  files where agents keep their sign-in.
- An agent's budget is what its tasks on this computer were paid from in the last seven days; what bots and other programs
  used does not count. More than one: it is never moved to, and never left either. No task this week: the usual one
  (Claude, Copilot, OpenAI); OpenCode has none.
- With several agents ticked, nothing moves while one of them has room, also when tasks are shared; once all
  are used, the one with room takes the place of them all. Copilot CLI stays ticked beside the agent that
  takes over.
- Start asks again at the click, so the answer can differ from what the button said a moment before; the notice then says
  what happened. If the question fails, the task starts as it always did.
- The reason is kept as `setup.agentMoved` on the task. An older Shellie ignores it.

## Known gaps

- An agent that was not used on this computer in the last 30 days is not taken, however much room it has. The warning
  names it and says to choose it once.
- On Home the reason stands in "Today's budget" and at the button on hover, not at every row of Up next.
- An agent that was used lately but is signed out since is still taken; it then asks to sign in in its tab.
- Reopening a finished task does not look at the budgets: it goes on with the agent it had. Reopened with another one,
  the reason goes.
