# Editor detection waits for the launch setup check (2026-12-24)

Issue #650, branch `agent/issues/650-main-process-stalls-5-s-in-the-first-min`. The nightly agent saw main stall for 4.6 to 5.1 s in the first minute on Windows, inside `spawn`, from editor detection (`editor:options`) and the launch `setup:check`. cpuMs was about 62, so main was waiting on the spawns, not running JS.

## What changed

- The first editor detection waits until the launch setup check has finished, or 45 s after start, whichever comes first (`launchQuiet` in `src/main.ts`, passed as `editorsQuiet` to the handlers and as `whenQuiet` to `EditorService`). The two no longer start their programs (vswhere, `reg.exe`, the setup probes) at the same moment.
- Until then the editor menu shows no editors. Opening the menu detects again at once (as before, #94), without waiting.
- Each program detection runs is timed: `editor.detect.timing` with `binary` (file name only), `ok`, and measurement `ms`. It shows whether one program is the slow one.
- The in-memory cache stays as it was; no disk cache.

## Known gaps

- Why the spawns are slow is not proven (Windows Defender scanning a program on first start is a guess). The timing events are there to tell.
- The setup check's own probes and its 20 s delay are unchanged, as are the `runGit` and Squirrel `spawnUpdate` stalls from older sessions.
- Not verified on Windows; only unit tests on macOS.
