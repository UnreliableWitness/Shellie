# Simplify pass over the agents page, the settings layout and the offers

A cleanup of #698 to #701; nothing moved and no setting changed.

- **Less work when Settings opens.** Every section is on the page at once, so the Coding agents section read all projects' bots and started OpenCode for its models even when another section was open. Bots are read once the section is seen (`useSectionHidden`), and an agent's models once its card is open (`useModelsOf`).
- **One place for a rule or a sentence:** the category of a work item's state (`categoryIn`), the "up next" items (`useUpNext`), who may take over a task (`canTakeOver`), how an agent stands on this computer (`agentStand`), the "capture is off" sentence (`captureOffText`), and what is particular about one agent (its card in `src/shared/agents.ts`).
- **Two small fixes found on the way:** Try again after a failed "Sign in again" did nothing, because the retry forgot it was a second sign-in; and testing a Codex model says "Codex was not found" also when Windows words it differently.

Left as it is: with no order set, Settings lists every agent that may take over, while "Who does the work" shows only the next one. Both are true; which one to show is the owner's choice.
