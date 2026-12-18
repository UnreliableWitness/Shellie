# An agent tab that exits with Windows code 267 says the task folder is missing

Date: 2026-12-18, branch `agent/issues/526-claude-exits-with-code-267-right-after-s`. Issue #526, found by the nightly
agent in telemetry.

## What changed

- **New failure reason `invalid-cwd`** in `diagnoseExit` (`src/shared/terminalFailure.ts`). Exit code 267, or an early
  exit whose output says "The directory name is invalid", now gives the exit bar "Claude Code could not start: the task
  folder is missing" with the hint "The task's worktree folder does not exist or is damaged (a failed cleanup can leave
  this). Reopen or discard the task, then Restart." Exit code 267 counts however long the tab ran.
- `terminal.failed` can carry `reason: invalid-cwd` (`docs/telemetry.md`).

## Why

Windows error 267 (`ERROR_DIRECTORY`) is what the pty returns when the working folder does not exist. The exit bar
called it "stopped right after it started (exit code 267)" and pointed at the output, which said nothing useful. A
worktree folder half removed by a cleanup that hit `EBUSY` (#381, #498) is the likely way the folder goes missing.

## Not in this change

- The `EBUSY` cleanup that leaves the folder (#381, #498).
- Checking the working folder before the spawn.
- Reusing or cleaning up a leftover branch or folder in `tasks:create`, and its "already exists" errors.

## Verified

- `terminalFailure.test.ts`: exit 267 after 500 ms and after 60 s gives `invalid-cwd`; the Windows message does too;
  exit code 1 still gives `crashed`.
- `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The running app, and Windows (CI only).
