# A stall says whether the window was seen and the screen locked

Issue #731, branch `agent/issues/731-main-process-stalls-1-5-s-with-almost-no`, from the spec triage wrote on the issue.

What the nightly agent found (2026-12-28): on Windows the main process stopped for about 1.5 s at a time (p50 1566 ms, worst 2337 ms) with a `(idle)` stack and about 16 ms of CPU, 25 times in one day on 1.236 to 1.238 against 3 in the 13 days before. It waited; it did not compute.

**The cause is not known.** The code shows no blocking call on those paths. The watchdog calls any heartbeat that is 1 s late a stall, and only a powerMonitor `suspend` holds it back. A pause that is not a sleep, such as a locked screen, a minimized or covered window that Windows throttles, or a short power-state change, is counted as a stall too.

What changed: `main.stall` now carries the window's and the computer's state at the end of the stall (`src/main/diagnostics/stallState.ts`, wired in `src/main.ts` next to the watchdog's suspend and resume):

- `windowState`: `focused`, `visible` (shown, not focused), `minimized` or `hidden`.
- `screenLocked`, with `lockedS` (seconds since the lock) while it is locked; from powerMonitor `lock-screen` and `unlock-screen`.
- `onBattery`: powerMonitor's `isOnBatteryPower()`.
- `sinceResumeS`: seconds since the computer last woke from sleep, once it has slept.

A read that fails leaves its field out; the event is never held back. The threshold and the suspend logic are unchanged. `recent` already lists the last IPC calls and git commands that started before the stall, so that was not extended.

How to read them: idle stalls that come mostly with `minimized`, `hidden`, `screenLocked` or a small `sinceResumeS` are the machine pausing the app, not the app blocking; the ones with `focused` are worth chasing, through `recent` and the profile in the stalls folder.

Tested: Vitest for the state read (`stallState.test.ts`), plus `npm test`, typecheck and lint.

Known gaps:

- Nothing is fixed yet; this only tells the two kinds apart.
- Windows behaviour (throttling, whether `isVisible` is true for a minimized window, the lock events) is checked only by CI, not run locally. A minimized window is reported as `minimized` whatever `isVisible` says.
- The state is read when the stall ends, not when it started.
