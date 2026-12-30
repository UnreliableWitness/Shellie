# A bot on Claude Code no longer blames OpenCode

Found by the simplify pass of 2026-12-30. When Claude Code was not on the computer, or ended badly, a bot that runs on it said "OpenCode (opencode) was not found" or "OpenCode stopped". The process part both agents share left out which agent it ran. It now says "Claude Code was not found" and "Claude Code stopped".

`runReason` (`src/main/agents/endRun.ts`) no longer has a default agent, so the type checker asks every caller for it. No code reads these sentences; a bot is switched off for them as before.

Reasons already stored with old runs keep their old words.
