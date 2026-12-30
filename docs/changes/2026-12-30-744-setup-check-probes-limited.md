# The setup check runs two probe programs at a time (2026-12-30)

Issue #744, branch `agent/issues/744-main-stalls-5-s-in-first-minute-inside-s`. After #650 the nightly agent still saw main stall for 4 to 5 s in the first minute on Windows (1.236, 1.239, 1.240), inside `execFile` < `setup:check`, with almost no CPU: main was waiting on the probes' programs. The check started all of them at once: git, git identity, Node and npm, the agents' sign-ins and the Azure CLI.

## What changed

- The setup check's probes run at most two programs at once (`PROBE_LIMIT` in `src/main/setup/SetupCheck.ts`, with `limiter` from `src/main/async.ts`); the others wait in order. The report is the same; only the start times change. A program that outlives its time limit (one that keeps its output open after the kill) gives up its place when the limit is up, so it cannot hold up the rest; its probe still waits for it as before.
- Rechecks of one line go through the same places.
- Each probe that ran a program is timed: `setup.probe.timing` with `probe` (the check id only) and measurement `ms`, from its first program's start to its result. Copilot's sign-in (a file) and the connections (a web call) run no program and send none.
- Agent detection (`d.detect`) is shared with `agents:detect` and spawns through the same `runProbe`, so the check hands it its probe places as a runner (`detect(force, run)`): a detection the check starts runs its four programs in the same two places. A detection that another screen started, or joins, is not limited. `SETUP_CHECK_DELAY_MS` and the cached report are unchanged.

## Known gaps

- Why a spawn blocks for 5 s on Windows is still not proven (Windows Defender scanning a program on first start is a guess). Whether the limit helps has to be checked in Windows telemetry after release; a later stall means reading the `setup.probe.timing` events.
- An agent's 10 s sign-in limit starts when the probe's first program gets a place and starts (`ProbeDeps.started`), not while it waits in the queue, so slow first starts ahead of it cannot make a sign-in "could not be checked". Time spent waiting is not limited by it; the programs ahead have their own limits.
- Not verified on Windows; only unit tests on macOS. Caching probe results across launches, the 20 s delay, and the `runGit` and Squirrel `spawnUpdate` stalls are not in this change.
