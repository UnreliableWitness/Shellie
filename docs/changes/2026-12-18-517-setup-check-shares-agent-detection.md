# The setup check and agent detection share one result

Issue #517, branch `agent/issues/517-setup-check-detects-agents-on-its-own-an`. Found by the nightly agent's review of the merges of 2026-12-13.

## What changed

Wrong: the setup check detected the agents on its own and never read or updated what `agents:detect` keeps. Every launch check, Check again and agent recheck started three more probe processes, even right after a detection. After a setup fix installed an agent, `agents:detect` still said "not found", so onboarding's Continue did not pre-tick it, and the Start agent menu, Brains settings and bot setup missed it until a forced re-detect.

Cause: `src/main/ipc/handlers.ts` wired the setup check's `detect` straight to `detectAgents`, while the cache `agentsCache` and the `agents.detected` event lived only in the `agents:detect` handler.

Fix:

- `detectAgentsCached(force)` in `handlers.ts` holds what the `agents:detect` handler did (reuse the cache unless forced, else detect, store, send `agents.detected`). The handler and the setup check both use it.
- `SetupCheckDeps.detect` takes `force`. A plain check (the launch check, `setup:check` without force) reuses the cached detection; a forced check (Check again) and the recheck of an agent line detect again, so an agent a setup fix installed is seen by every reader. The recheck after an install (`SetupFixes`) goes through that recheck.

`agents.detected` keeps its fields; it is now also sent when a forced setup check or an agent recheck detects anew.

Test: `src/main/setup/SetupCheck.test.ts` (a plain check passes force false, a forced check and a `claude` recheck pass true) and `src/main/ipc/handlers.part1.test.ts` (the launch check after `agents:detect` starts no probes; after Check again finds Claude, `agents:detect(false)` returns it found).

## Not verified

- The tests were not run against the old code to see them red (it would have taken a stash this run could not do); by reading, the old code fails both: it passed no `force` and started three probes on every check.
- The app itself, on any system. Windows (the PowerShell probe): only through CI.
