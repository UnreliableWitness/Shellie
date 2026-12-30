# What blocks the app, in telemetry

The owner saw the app hang shortly after its first start on 2026-12-22: the window could not be dragged or maximized. They asked for the problem to be looked into and for more to be reported. No spec: the work started from Application Insights.

What the telemetry says about Windows (60 days to 2026-12-22):

- The main process is blocked once in the first ten minutes of many launches, for about 5 s. In reports from the first ten minutes since the stall watchdog shipped, the longest delay was under 1 s in 77, between 4.7 and 5.5 s in 53, and rarely anything in between. After launch, 5 s is rare.
- In launches with that delay, the stretch in which nothing at all was recorded typically starts about 3.3 s after `app.started` and lasts a little over 5 s.
- The macOS sessions (7) have none of it.
- It is not the update check: most of these launches had no update to fetch at that moment.
- It became more common with Electron 45.4.1 (17 of 27 launches; 7 of 28 on 45.3.2, 5 of 41 on 45.0.0). It also happened before, and the app changed in the same days, so this proves nothing.

**The cause is not known.** A length that constant suggests a call that waits for a timeout. The watchdog (`2026-11-09-main-stall-watchdog.md`) records what the main process does in a stall, but only in a file on that computer, so telemetry could say that the app froze and not on what.

What changed:

- **`main.stall`**: the watchdog now also reports each stall of 1 s or more: the call stack that held the main process longest (`src/main/diagnostics/stallStack.ts`), the CPU time used meanwhile (waiting or computing), the IPC calls and git commands that ran or had just started (`PerfStats.activity`), the time since the start, and the window's moves and resizes. It is sent at once. The profile itself stays on the computer.
- **`renderer.stall`**: the same for the page, from Chromium's long animation frames: a frame that blocked it for 1 s or more, with the function that did it.
- **The watchdog no longer reports itself.** Restarting its profiler blocks the main process. Four of the five profiles on the owner's Mac were such restarts (1.1 to 5.7 s), saved as if the app had stalled, and each of those could start the next restart. That time is now left out, and sent as `watchdogMs` on `app.health`.
- `window.unresponsive` and `window.responsive` also count window moves. The nightly agent reads the new events (`stall-causes`).

How to read a `main.stall`: a stack that names a function says where to look. `(program)` with a `cpuMs` near 0 is Electron or Windows waiting by itself; then `recent` says what was asked of it just before. The production bundle is minified: build the tag of that version and look up the line and column in `.vite/build/main.cjs`. Since #731 it also says whether the window was minimized or the screen locked, to tell a paused machine from a block (`2026-12-29-731-stall-window-state.md`).

Verified on the owner's Mac: production bundles sending to a stand-in ingestion server. A deliberate 2.5 s block of the main process arrived as `main.stall` with the blocking function in `stack` and `cpuMs` 17; a 1.8 s busy page arrived as `renderer.stall` with its function. The nightly query runs against the real resource.

Known gaps:

- The freeze is not fixed; the first launches of this version on Windows should name what to fix.
- A stall is reported when it ends. An app that is killed while frozen reports nothing.
- The watchdog starts when the window is shown, so a stall before that shows only in the timings of `app.started`.
- The profiler's restart every 10 minutes still costs about 0.1 s on the Mac, and probably about 0.3 s on Windows; `watchdogMs` will say.
- Not run on Windows.
