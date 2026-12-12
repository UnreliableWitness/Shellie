# The pause right after launch

The owner saw the screen hang for a moment after a fresh launch (2026-12-12, branch `fix/launch-pause`; the launch was the first of 1.180.0 after an update from 1.122.0). No spec: the work started from that launch's telemetry and a profile of the main process on a copy of the owner's usage data (83,408 cost records in 55 MB).

What the launch showed:

- Home's two figures (AI cost, Time) and the task list's cost waited about 1.0 s on the real launch (`home:stats` 1034 ms, `usage:costs` 1026 ms), longer than the window took to appear (0.87 s). Home showed dashes and then jumped when the figures came. Both calls wait for the cost ledger to load.
- On the copy, with the files already in the disk cache, the same calls took 375 ms. Of the load, reading the files was 16 ms, parsing 80 ms and hashing every record 267 ms. The hashes are only used to know which records the cost server has not accepted yet, and to see that a record read again did not change.
- Closing the splash held the main process for 87 to 105 ms in every run, about 200 ms after the main window started to fade in. Nothing the page asked main was answered in that time.

What changed:

- **A ledger load no longer hashes the records** (`src/main/ledger/LedgerStore.ts`). `LedgerService` starts `prepareHashes()` once its own loading is done and does not wait for it: it hashes 500 records at a time and lets other work run in between. A hash that is needed before that (a record read again, the count of records waiting for the cost server) is worked out when asked.
- **The splash is destroyed, not closed** (`SplashReporter.close` in `src/main/splash.ts`). It has faded out by then and its page has nothing to do on unload.

Measured on the owner's Mac (production bundles run with `electron .` on a scratch data folder holding a copy of the usage data, the installed Shellie running beside it, three runs each):

- `home:stats` and `usage:costs`: 368 to 383 ms before, 90 to 107 ms after. The figures are on the page 0.36 to 0.38 s after the process starts, well before the window is shown at 0.92 to 0.94 s.
- The pause as the splash closes: 87 to 105 ms before, none after (the longest the main process is held during a launch is now about 50 ms).
- The page itself had no long task in any run, before or after.

Known gaps:

- Not measured on the launch that showed it: a first launch after an update, with nothing in the disk cache, where the same calls took 1.0 s. The hashing is gone from that wait, but the share of reading 55 MB from a cold disk is unknown, so the figures can still come after the window there. `ipc.ms` for `home:stats` on the next update will say.
- The ledger still parses every month file at every launch (80 ms here). It grows with use; loading the current month first would be the next step.
- With a cost server connected, the first pass of the sender can ask for the unsent records before the hashes are prepared, and then hashes what is left in one go (up to 0.27 s for this ledger, once per launch). Before, that time was always spent, in batches, ahead of the first figures.
- Not run on Windows.
