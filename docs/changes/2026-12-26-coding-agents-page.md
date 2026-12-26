# Coding agents: one place to add and change them

Spec: `docs/superpowers/specs/2026-12-26-coding-agents-page-design.md`.

## What changed for a person

- **Settings › Agents and terminals › Coding agents** is one list. The top line says where new tasks go. Each agent on
  this computer has a row: whether it is ready, what it does, and Change. The others stand under "Also works with".
- **Add** walks through install, sign in and what it does, in the row itself.
- **Change** sets whether the agent goes first, takes over, or runs only when picked; its model; and signs in again. It
  also says which bots and brains run on it and which budget it is paid from.
- **A model is tried with one short question** before it is kept, also on Who does the work.
- **A new task opens one agent.** Who had several ticked keeps the one that got the task; a second one is in the task's
  + menu. The shell beside it is its own setting.
- **This computer** shows the agents as one line that leads to the list. The first-time setup has the same list.
- An agent that a person installed outside Shellie is said once, with a button to choose what it does.

## How it works

- `src/shared/agentRoles.ts` turns the settings into roles and back. It writes `defaultTerminals` and `taskOrder`, the
  same as Who does the work. New: `agentModels`, the model of an agent outside that order, used when it is picked at
  Start (`openModels`), and `agentsKnown`, the agents seen here before.
- `SettingsStore.load` brings several ticked agents back to one (`oneAgent`).
- `agents:testModel` asks one question: Claude Code and OpenCode through the tests that bots and dreams already have,
  Codex through `codex exec` in a read-only, unsaved session (`codexTest.ts`).
- A setup step can carry `again`, so an agent's sign-in runs although it is signed in.
- Settings shows This computer and Coding agents at once; the list a run was started in shows its terminal.
- The first agent a person adds goes first by itself, wherever they added it (`firstAgentAdded.ts`). Not when another one is
  ready, and not after Sign in again.
- A long list of models has "Use this one": every pick asks a question, and arrow keys must not.

## Left out on purpose

- Shellie does not update, repair or remove an agent, and does not manage an account.
- GitHub Copilot CLI cannot take over: it does not read the work item. It can go first.

## Known gaps

- Not run for real: an install or a sign-in from the new list, OpenCode's model test from it, Windows.
