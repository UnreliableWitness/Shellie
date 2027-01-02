# What Codex may do, changed per task

Design: `docs/superpowers/specs/2027-01-02-codex-access-design.md`. Follows `2027-01-02-codex-resume-own-level.md`.

## What a person sees

With a Codex tab in front, the task bar has a button: **Codex: Normal**, **+ Network** or **Full access**. Another choice restarts the task's Codex tabs on their conversation, and asks first when Codex is busy. The button is amber while access is full. It is for that task only, and Finish puts it back to Normal.

An own Codex command that says what Codex may do wins. The button then shows that and leads to the setting.

## How it works

- `Task.codexAccess`, absent for Normal. `tasks:setCodexAccess` stores it and starts the running Codex tabs again with `codex resume <id>`.
- Network puts `network.enabled` in the task's permissions, so the secret files stay closed. Full starts Codex with `-c default_permissions=:danger-full-access`.
- `src/shared/codexAccess.ts` reads what an own command says, for the launcher and the button alike.
- **Each Codex tab keeps what its Codex was really started with** (`TerminalDef.codexRuns`, written at every start). The button and the switch go by that, not by what was chosen: after the repository's command changed, or a Restart that crossed a switch, the button never says Normal over a Codex that has more.
- Finish stops a Codex that was given more than normal, also when the tabs are kept: a done task has no button.

## Verified

In the real app on macOS with Codex 0.180.0, a stand-in for the model and throwaway data: one conversation went from Normal to Full access, + Network and back with the button, and Codex wrote down the right level for each turn. Seen in Calm and Loud, light and dark, and at 960×600.

## Known gaps

- Normal keeps to the person's own Codex settings: when those open the network, Normal has it too. The menu says so.
- An own command with `--profile` is not amber, though that profile may give full access: Shellie does not read it. The menu shows the command.
- When Shellie cannot write the task's Codex file, a new conversation starts with the person's own settings, as before.
- An older Shellie drops what a tab was started with. After going back and forth between versions, a Codex that kept running could show as Normal.
- **`/resume` typed in Codex brings back the access that conversation had**, also when that was full and the button says Normal. Shellie cannot see it happen.
- With two Codex tabs in one folder, Codex asks which conversation to go on with.
- A tab where nothing was typed yet goes on with the folder's last conversation, as Restart does.
- Chromium needs full access on macOS: with only the network open it stops at its start (Codex 0.180.0).
- Not tried on Windows with the real Codex.
