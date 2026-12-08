# Faster startup

The owner asked to make Shellie start faster (2026-12-08, branch `faster-startup`). No spec: the work started from the `app.started` telemetry and ended with three changes to the launch and five new measurements.

What two weeks of `app.started` said (Windows, 3 installs, 56 launches, medians):

- Process start to the main window shown: 4.4 s (90th percentile 8.0 s).
- Of that, about 2.1 s passes before boot starts at all (Electron starting, the main bundle, `ready`), 1.7 s is the main window (its process and its page), and the boot steps themselves (settings, stores, handlers, terminals, usage receiver) take 0.3 s together.
- The first launch of a new version is not slower than a later one (114 launches over 30 days, split per install and version), so the two releases a day are not the cause.
- On the owner's Mac the same launch is 0.33 s of boot and 1.7 s to a visible window: there the splash's fixed 1.2 s minimum and its 200 ms fade were most of the launch.

What changed:

- **The main window starts loading at the start of boot, not at the end** (`src/main.ts`). It is created hidden right after telemetry starts, so its process and page load while the stores load, the handlers register and the terminals are picked up. Before, boot began it last, so the 0.3 s of boot steps (0.6 s at the 90th percentile) and the window's 1.7 s were one after the other.
  - The page must not reach main before main is ready. The preload (`src/preload.ts`) asks `boot:ready` (`BOOT_READY_CHANNEL` in `src/shared/ipc.ts`) once and every `invoke` waits for the answer; main answers when every handler is registered, the terminals are picked up and the usage receiver is started, which is the point where the window used to be created. After boot the answer is immediate (a reload, a window reopened from the Dock).
  - Until then the window is not `mainWindow`: it gets no events, and a join link that arrives is kept as pending and taken by the page's own `brain:pendingJoin` on mount, as before.
  - The services that started on the page's `did-finish-load` (budget, ledger, cost sender, reader, brain sync, the schedulers, the load warnings) now start when both the page has loaded and boot is ready.
  - A failed boot destroys the hidden window before the failure is shown.
- **The splash and the main window crossfade.** The main window used to wait for the splash's 200 ms fade and then fade in itself; now it fades in while the splash fades out, and the splash closes after its fade.
- **The splash is held for half a second, not 1.2 s, and only when it has painted** (`src/main/splash.ts`). `SplashReporter.done()` is now asked once the main window is ready: a splash that has not painted by then is not waited for and is closed unseen. The 8 s cap for a splash that never paints went with that (nothing waits for it any more).
- **New measurements on `app.started`**, to split the 2.1 s before boot and the window's 1.7 s on real Windows machines, which could not be measured here: `entryMs` (process start to the main bundle evaluated), `appReadyMs` (process start to Electron's `ready`), `splashMs` (boot start to the splash painted), `loadMs` (main window created to its page loaded), `gateMs` (boot start to the page's calls being answered). `windowMs` is now measured from the window's creation to its first paint and overlaps the boot steps, so the steps no longer add up to `readyMs`.

Measured on the owner's Mac (M-series, production bundles run with `electron .` on a scratch data folder with one task and a running shell tab, three runs each):

- Before: main window painted at 0.28 to 0.36 s after process start, shown at about 1.6 s (the splash's 1.2 s minimum and its fade).
- After: painted at 0.25 to 0.26 s, shown at 0.74 s. With the splash off: shown at 0.28 to 0.30 s.
- With the splash off the task list is on the page about 15 ms after the window starts to fade in (at 18 % opacity), so there is no empty first frame to see.

Looked at and left:

- Node's compile cache (`module.enableCompileCache`) for the main bundle: no gain in Electron here (the bundle evaluates in about 57 ms on the Mac either way, and nothing was written to the cache folder).
- The renderer's entry chunk is 2.1 MB (0.86 MB of Shellie's own code, xterm and its WebGL addon 0.43 MB, react-dom 0.2 MB, highlight.js 0.16 MB, yaml and zod 0.19 MB). On the Mac the whole window, process included, paints in 100 ms, so splitting it is a guess until `loadMs` and `windowMs` say how much of the Windows 1.7 s is the page and how much is starting the process.

Known gaps:

- Not run on Windows, where the slow launches are. The saving there is expected to be the 0.2 s fade plus up to the 0.3 s of boot steps (median), and whatever the splash's minimum was still holding; the next days of `app.started` will say.
- The 2.1 s before boot on Windows is untouched. `entryMs` and `appReadyMs` will show whether it is Electron itself or the main bundle.
- A launch still waits up to 3 s for the usage port when another program holds it and terminals kept running (seen here because the installed Shellie held port 4319 while the scratch app ran): the bind retries before the window is shown. Not changed.
- The 'Ready' step is still sent to the splash but is rarely seen, as the steps are paced 350 ms apart.
