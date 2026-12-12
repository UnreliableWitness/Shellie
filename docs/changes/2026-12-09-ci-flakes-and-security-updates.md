# CI: the tests that failed now and then, and the security updates Dependabot could not make

Asked for: all CI and CD pipelines pass.

## What was red

On 2026-12-09 `main` and both releases of the day (v1.172.0, v1.173.0) were green. Two things failed again and again:

- **CI on `main` and on pull requests, about one run in ten since 2026-12-05**, each time on a test the change never
  touched, and green on the next run.
- **Dependabot's security updates** for `tar`, `glob` and `dompurify`, on every run: all three come in through other
  packages, and the fix needs a version those packages do not ask for (`fix_unavailable`).

## The tests

| Test | Seen | Cause | Fix |
| --- | --- | --- | --- |
| `terminalHost/launch.test.ts`, a half copy leaves nothing behind | Windows, 12-05 and 12-06 | `mapLimit` threw at the first failed copy while the other copies went on; `ensureHostCopy` then removed the temp folder under them, which Windows refuses, so the folder stayed | `mapLimit` starts no new call after a failure and throws once the running ones have ended; the removal retries and never hides the copy's own error |
| `terminalHost/client.test.ts`, a launch longer than `connectTimeoutMs` | Windows, 12-06 and 12-07 | the host had 250 ms to listen after the launch returned | 950 ms (wait 1000 ms, launch 1200 ms) |
| `bots/scheduler.test.ts`, one run at a time | macOS, 12-07 | a fixed 20 ms wait for the run to start | waits until the run has started; the same in the try, ask and sleep tests |
| `brain/jobs.test.ts`, keeps at most 50 jobs | macOS, 12-06 | `waitFor`'s 1 s for 55 jobs in a row | 15 s |
| any test or hook, timed out at 60 s | Windows, 11-06, 12-07 and 12-09 | the runner stands still: on 12-09 no test file ended for three minutes and a 0.8 s test without git timed out | on Windows CI a failed test gets one more try (`retry` in `vitest.config.mts`) |

The `mapLimit` change is also a small fix in the app: a failed copy of the terminal host's runtime no longer goes on
copying the rest (some 100 MB) and no longer leaves its temp folder.

## The security updates

- **dompurify** (runtime, under `mermaid` and `monaco-editor`, which pins 3.4.17): an `overrides` entry in
  `package.json` gives 3.5.1.
- **tar** (build only, under `@electron/rebuild` › `node-gyp`): tar 8 changed how `extract` is called, so node-gyp 12
  cannot run on it. The override is on `node-gyp` (13.2.0, the first on tar 8), which brings tar 8.1.6.
- **glob** (build only): `@electron/asar` 4.3.4 already has 14.0.7. What is left is glob 7.2.3 under
  `electron-winstaller` and the deb maker (through `@electron/asar` 3 and `rimraf` 2). glob 7 has no fixed release and
  its callers cannot run on glob 14, so there is nothing to update to. The alert (medium: an absolute `ignore` pattern
  is skipped when the folder's path has braces in it) stays open until the owner dismisses it or those packages move.

## Verified

- The touched test files, typecheck and lint on macOS.
- `electron-rebuild -f -o node-pty` with an empty header cache: node-gyp 13.2.0 downloaded and unpacked the Electron
  45.5.0 headers with tar 8.1.6 and built node-pty.
- CI on the pull request (macOS make and smoke test, Windows installer and smoke test) for the rest.

## Known gaps

- The retry hides a test that fails once in a while on Windows for a reason of its own; the report still marks it
  ("retry x1"), nobody is told. Why the runner stands still is not known.
- node-gyp 13.2.0 came out on 2026-12-09, the day it was taken: inside the rule that security updates skip the 7-day
  wait, but younger than anything else in the lockfile.
- The overrides stay until `monaco-editor` and `@electron/rebuild` ask for these versions themselves; Dependabot does
  not remove them.
- The Dependabot runs for `glob` keep failing while its alert is open.
