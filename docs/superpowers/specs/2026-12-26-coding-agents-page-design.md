# Coding agents: one place to add and change them

Approved by the owner on 2026-12-26 from a drawing: "Yes for a user it should be easy to add and edit the available
coding agents", then "its okay go ahead".

## Why

Installing an agent led nowhere. This computer installed it and signed it in; the choice to use it was a tick box in
another part of Settings; who takes over and which model was on a third page. An agent installed later changed nothing.

## What Shellie is responsible for

It finds the agents, offers their maker's own install and sign-in (only on a click, in a terminal the person sees),
tests that a model answers, and decides which agent does what. It does not update, repair or remove an agent, and does
not manage an account.

## The page

Settings › Agents and terminals › Coding agents, and the same list as a page in the first-time setup.

- The top line says where new tasks go: "Claude Code · Opus, then Codex · GPT-6.3-Astra".
- A row per agent on this computer: ready or signed out, what it does, Change. The others are under "Also works with".
- An agent that is not ready shows three steps: install, sign in, say what it does.
- Change: for new tasks (goes first, takes over, only when I pick it), the model, the bots and brains on it, what it is
  paid from, sign in again.
- A model is tried with one short question and kept only when it answers. This holds on Who does the work too.

## Rules

- Both pages write the same settings: `defaultTerminals` (the agent that goes first) and `taskOrder`. `agentModels` is
  new: the model of an agent that is outside the order, for when a person picks it.
- One agent per new task. Who had several ticked keeps the one that got the task. A second one: the task's + menu.
- GitHub Copilot CLI does not read the work item. It can go first (who has only that one keeps it), never take over.
- This computer shows the agents as one line that leads to the list. Set up everything still installs one.
- An agent that appears on the computer is said once, with a button to choose what it does.

## Approaches looked at

1. One list in Settings (chosen): one place, and the deep links stay.
2. Everything on Who does the work: that page is about order and budgets, and would grow an installer.
3. Keep the pages and link them: the smallest change, but the person still walks three pages.
