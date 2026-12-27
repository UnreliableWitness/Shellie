# Each test run has a temporary folder of its own (2026-12-27)

Tests make thousands of temporary folders and not every one is taken away by its test. On the owner's Mac 393,000 of them
had piled up in just under eight days. Listing the temporary folder took 35 seconds there, so tests that do so ran out of time.

- `tools/ci/ownTemp.mjs` is vitest's `globalSetup`. A run makes `st-<process>-…` in the temporary folder, and the tests
  find it as their temporary folder (`TMPDIR`, on Windows `TEMP` and `TMP`). It goes when the run ends.
- A run that was stopped halfway leaves its folder. The next run takes it away, as its process is gone.
- On CI nothing is taken away: those computers are thrown away.
- It changes nothing in the app. A test need no longer clean up for the computer's sake, only for its own.

Known gaps: `node-compile-cache` stays in the temporary folder itself, as node makes it before the run has its own.
