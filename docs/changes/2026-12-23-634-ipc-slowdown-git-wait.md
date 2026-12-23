# Measuring where git's time goes: git.wait.ms and git.start.ms

Issue #634, branch `agent/issues/634-many-ipc-calls-got-5-40x-slower-in-the-l`. The nightly agent saw many unrelated IPC calls (`tasks:gitSummary`, `docs:resolve`, `tasks:scanWorkspaces`, `review:watch`, `brain:*`) get 5 to 40 times slower in one day, all with the same maximum of about 21 s, while `git.ms` was not up. `main.stall` showed blocks of 1 to 5 s with `spawn` in the stack (git, editor detection, the update check).

## Why this is not a fix

The cause is not proven. One likely cause: the git helper process (`src/main/gitHost`, 2026-12-22) starts commands one after another, and on Windows a start can block for seconds, so every queued command waits that long. `git.ms` includes that wait but cannot tell it apart, and `git.slowStart` only reports the slow start itself, not who waited. Another: main was blocked by its own spawns. This change only measures, so the next fix can aim at the real cause.

## What changed

- The git host posts a new `started` message for every command, right after the process started, with how long the start took (`src/main/gitHost/protocol.ts`, `host.ts`).
- `GitHostClient` records two timing summaries in `perf`, sent with the others every 10 minutes:
  - `git.wait.ms`: from `run()` until the host's `started`. Holds the host's loading and every start queued before this one.
  - `git.start.ms`: the start duration the host measured.
  - `op` is the git subcommand as in `git.ms`; never arguments or paths.

## How to read them

- `git.wait.ms` high, `git.start.ms` low: commands queue behind a slow start. A fix would be more than one git host, or starting git without the one queue.
- `git.wait.ms` and `git.start.ms` low, `ipc.ms` high: main itself is blocked; read the `main.stall` stacks.
- `git.start.ms` high: Windows holds the start itself; why is not known.

## Known gaps

- Main still starts programs itself: editor detection (`editor:options`), the update check, and the secret scan's git (`leakScan`). Their spawns can still block main; this change does not move them.
- `ipc.ms` still does not separate time waiting for main from time in the handler.
- The nightly's query hints live in the agents' own files, which this change may not touch; it needs the new metrics added there by the owner.
- Not verified on Windows; only unit tests on macOS.
