# One card per agent (2026-12-26)

Branch `agent-tools`. The owner wants "free tool choice" to be one of Shellie's two selling points, beside invoicing, and OpenAI's Codex CLI as the next agent. What Shellie knew about an agent was spread over lists and `kind === 'opencode'` checks. This change puts it in one place first. Nothing changes for users. The design for Codex itself is `docs/superpowers/specs/2026-12-26-codex-design.md`.

## How it works

- `AGENTS` in `src/shared/agents.ts` has one card per agent: its names, colour, install command and hint, its choice in a task's setup, how its tokens are counted, whether it is **briefed** (starts with the work item and the brain), how it **signals** that it waits (`terminal`, `plugin` or `bell`), and how a session is resumed. `AgentId`, the labels, the install commands, the tool names and the tool colours come from it.
- Screens and setup go over the cards: New task's boxes, the + menu, the default tabs, Get started's sentence, the setup summary, the tabs a task opens.
- `isBriefedKind` replaces the checks for "Claude Code or OpenCode" that meant "this tab starts with the task". `perTool` replaces the hand-written zeros per tool.
- `src/main/tasks/agentLaunch.ts` has a launcher per agent (`launchers`). OpenCode's rules and briefing, which stood in seven places of `start`, are its launcher's `context`.
- Names that are stored (`claude`, `copilot-cli`, `openOpencode` and so on) did not change, and a test holds them.

## Left as it was

- Bots, dreams and brain work keep their own choice of Claude Code or OpenCode (`BrainAgent`, `BotAgent`): running without a person needs limits that are proven per agent.
- Send to in Docs still prefers a Claude Code or Copilot tab over an OpenCode one. That looks like an oversight, and changing it is visible.
- New task says "Start Copilot CLI with the task", though Copilot is not told about the task. The Codex release corrects that.

## Verified

- All tests, the type check and lint.
- In a throwaway copy, a card for Codex was added: the type checker then named the places that need something of their own. What it does not name is listed in the Codex design.
- Not run in the real app, and on Windows only by CI.
