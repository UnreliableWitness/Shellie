# Health sweep of the codebase

The owner asked for a healthy codebase. No spec. The start (2026-12-25, `main` at #658): CI green, typecheck clean, no `any`, no skipped tests, no TODOs, no vulnerable runtime dependency; 28 lint warnings; seven open health issues waiting for the owner; and CI's one retry per test hiding which tests are flaky. The work was done by agents side by side, each on its own files.

## What changed

**A leftover worktree folder is deleted again (#498).** When a process holds a file in a worktree (Windows), the first `git worktree remove --force` fails with "failed to delete … Permission denied" and git drops the worktree's registration all the same; every later try can only say "is not a working tree". Cleanup tried again every 3 minutes, and deleted the folder by hand only inside `<repo>.worktrees`. Project tasks live in `<data>/workspaces/<project>/tasks/<task>/<repo>`, so their folders were never deleted, even after the holder let go: 125 to 151 failed git calls in one session.

- `src/main/services/worktreeCleanup.ts` (`isLetGo`): what git left of a task's worktree is deleted by hand, without asking git. Only for a real folder (never a link) that is, with links followed, exactly `<root>/workspaces/<project>/tasks/<task>/<repo>`, that git let go of, and that is not and does not hold a checkout the repository lists. Any doubt is a no, and the folder stays a leftover as before.
- `src/main/services/GitClient.ts` (`goneGitDir`, `gitLetGoOf`): git let go of a folder when it surely has no `.git` entry, or a `.git` file naming a worktree folder of this repository that is surely gone (git stops deleting at the first entry it cannot delete, which can come before the `.git` file).
- `worktreeRemove` asks git once. The 5 s backoff never took effect with real git: its second try got "is not a working tree" after 50 ms. `removeTree` still waits for short locks; a folder still held is deferred to the background retry, which now does delete.

**Git failures in telemetry mean failures.** On Windows `rev-parse`, `config`, `hash-object` and `diff` "failed" hundreds of times per session with class `other`.

- `src/main/telemetry/perf.ts`: classes `no`, `not-a-worktree`, `not-a-repo`, `no-folder`, `bad-revision`, `permission`; `ebusy` also covers git's "failed to delete …: Permission denied" and "Directory not empty". The silent exit 1 of `rev-parse`, `config`, `diff` and `merge-base`, `hash-object` of a vanished file, and `rev-parse --show-toplevel` outside a repository are `expected`.
- Three pollers no longer ask what can only fail: `workspaces/resolve.ts` skips a repository whose folder is gone, `brain/share/onDisk.ts` answers "no head" for a folder in no repository, `review/reviewGit.ts` hashes only what is a file.

**The nightly agent's queries (#564, #516, #498)**, `tools/agents/nightly-telemetry.mjs`: the failing setup step is read from `failedStep` (it read `kind`, always empty) with first runs counted apart from retries; an exception's `reason` is kept and ends its signature; two new queries, `git-failures` (by error class) and `worktree-cleanup` (how deferred cleanups ended). Run against the real data: setups on 1.195/1.196 fail at the `apm` step (6 of 8 and 3 of 8 first runs).

**Flaky tests fixed at the cause**, from the test reports of 33 CI runs:

- `ComputerTodos.tsx`: a real fault. Clicking Download disables, then replaces, the focused button; Chromium then drops the focus to the body without an event, so the heading never got the focus when the card went. The card now remembers that the focus was in it. (Retried in 7 of 32 Windows runs.)
- `brain/share/folder/exchange.ts`: `sameAsLine` left a git process running in the brain folder when its twin failed (`Promise.all`); both are awaited now.
- Tests only: `openCode.test.ts` (1,201 inserts in one transaction), `BuildPage.test.tsx` and the two `BrainWays` tests (wait for what is drawn later), `ontology/validate.test.ts` (1,000 against 16,000 pages, bound 80× where linear is 21× and quadratic 256×).
- `tools/ci/retried.mjs` and a step in `ci.yml`: the job summary lists the tests that needed their second try, with the first error.

**Lint at zero, and it stays there.** The 28 warnings are fixed; `.oxlintrc.json` has `denyWarnings`, so a warning fails `npm run lint`. One fix changes output: the OpenCode plugin's event filter was written to disk as `/^(permission|question)./` (any character); it is a literal dot now.

**Dead code** (from a knip report): 13 functions and types nobody used are gone, 8 dead re-exports, and 220 exports used only in their own file are no longer exported. `src/shared/` was left alone. The dev dependency `@electron-forge/plugin-auto-unpack-natives` was in no config and is removed; `ws` and `semver` in the lockfile are past their advisories.

**Words.** The update card said "Terminals close"; they keep running since 2026-12-04. `docs/telemetry.md` (the `brain-join` screen, GitHub requests, the classes above), `docs/agents.md` (verifier is live), `docs/macos-release.md` and `docs/windows-checklist.md` (releases are scheduled, the update card, no cost fields in Azure DevOps) say what the code does.

## Verified

- `npm run typecheck`, `npm run lint` (zero warnings; fails with an unused import added).
- `npm test` on macOS: 17,522 pass; 2 watcher tests (`GitDirWatcher`, `handlers.part2` "asks git for the summary again") failed in the loaded full run, as they did before any change, and pass alone.
- The worktree behaviour of git 2.54 was reproduced with a folder made undeletable (`chmod 555`), also as a test with real git.
- The nightly script ran read-only against the real App Insights: all 13 queries answer.
- The focus fault was reproduced in jsdom (300 repeats) and Chromium's behaviour probed in the app's own Electron.

## Known gaps

- Nothing of the worktree fix ran on Windows with a really held file. Look after release for one `ebusy` row per held folder and no `not-a-worktree` rows in `git-failures`.
- The retried-tests step has not run on Actions before this change's own CI.
- Still flaky, not looked at: `laneInApp.test.ts`, `lane.test.ts`, `fetchRepository.test.ts`, `terminalHost/client.test.ts` (EPERM), `ShareGit.test.tsx`, and the macOS watcher tests under load.
- `npm audit` still names `image-size` under `@electron-forge/maker-dmg` (build tool, no fix available).
- `tools/ci/test-timings.json` looks stale: Windows part 3 takes 603 s on average, part 5 314 s.
- A leftover whose repository folder is gone is still asked about at every retry.
- Fixtures that nothing used were removed (`newerBuilding`, `botsOn`): those two states may have no screen test.
- Not done, the owner's call: transitive packages imported directly (`rolldown`, `@electron/get`, `hast`/`mdast` types, `@electron-forge/shared-types`) are not listed in `package.json`; CLAUDE.md still names `shellie start <workitem>` (no such command), "7 mockup screens" and no OpenCode terminal.
