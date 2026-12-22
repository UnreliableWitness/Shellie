# Handler tests on an in-memory git

Part of the plan for faster CI (owner-approved 2026-12-22). The owner's ruling: real git stays, on both OSes on every PR, for the engine contract tests (the brain's exchange and merge, GitClient, fetchRepository, the platform, the end-to-end sync tests). Everything above that layer may use a fake. This change puts the IPC handler tests (`handlers.part1-8`), the bot, brain and dream handler tests, and FolderSync's scheduling tests on fakes. No app code changed.

## What changed

**An in-memory git** (`src/main/test-helpers/fakeGit.ts`). It answers the subset of git commands that the handlers and their services run: refs and branches, linked worktrees, commits with a snapshot of their files, status read from the files on disk (with `.gitignore` and `info/exclude`), counts, ranges and path filters, log formats, diffs as names, numbers and stats, simple merges, and remotes that are other fake repositories. Files are real files on disk. A worktree is a real folder with a `.git` file, and the repository's `.git` folder has HEAD, loose refs and `worktrees/<name>`. So code that reads git's files (the task scan, HEAD on disk) or watches them still works.

Anything else throws and is recorded. A test that ran a command the fake does not know fails in `afterEach`, even when the app swallowed the error, so a command that `catch(() => null)` hides cannot pass by accident. What is recorded after a file's last test fails the file in `afterAll`.

Some things are refused rather than guessed:
- **Push options** it does not model (`--dry-run`, `--no-verify`, …).
- **Ignore files** it does not read: a `.gitignore` below the top folder, or `core.excludesFile`.
- **Git the app starts itself** in a fake repository. The leak scan (`secrets/leakScan.ts`) is the one case: it spawns git directly and turns a failure into "unchecked". `spawn`, `execFile`, `execFileSync` and `spawnSync` of `git` in a fake repository now throw and are recorded, so such a test fails instead of passing on "unchecked". (`gitRun.ts` and the git helper process of #616 are reached only through `GitClient.runGit`; dreams and the wiki go through GitClient too.)
- **Git in the fake repository of an ended test** (a watcher or timer that runs late). It gets a "fake repository of a test that has ended" error and never goes to real git; every fake repository's folder is remembered for the file's lifetime.

**How a test file uses it** (`src/main/test-helpers/useFakeGit.ts`, imported by `handlersHarness.ts` and by the bot, brain and dream handler tests):

- The fake replaces the point where GitClient starts git (`runGit`), not `run`. In a fake repository the fake answers; everywhere else real git does. This also covers GitClients an app module makes for itself, such as the one `ShellieConfig` uses for a repository's default branch.
- The kept answers of #614 and #624 (`gitAnswers.ts`) stay in the way, as in the app. They stamp git's files, so the fake writes them as git does: HEAD, loose refs and `config` (settings and remotes) through a lock file renamed into place, a new inode each time. So the handler tests also check that a ref moved by one handler is seen by the next read. One handler flow also stays on real git from create to Finish ("handlers: finish with a brain"): branch, worktree and refs move with real git there, and the kept answers read them after.
- While the fake is on, `makeRepo`, `commitFile`, `addOrigin` and `git(...)` from `test-helpers/gitRepo.ts` make and change fake repositories. A brain scaffold is made by the real `scaffoldBrain` on the fake.
- Real git for a test is opt-in. `realGitFor('describe or test name', …)` at the top of a file covers whole describes, and also the file's own hooks that make repositories. `realGit()` at the start of a test covers that test from there on.

**FolderSync's scheduling tests on a fake exchange** (`folderSyncHarness.ts`, `FolderSync.test.ts`, `FolderSync.calm.test.ts`). Each file mocks `./exchange`, so `syncFolder` is a spy that runs the real exchange unless a test gives it a result:

- `IDLE` is a whole `SyncResult` that tests spread with the fields that matter.
- `sends` sends what is unsent only when FolderSync's `mayStillSend` allows it, so hold, scrub and "unchecked" stay FolderSync's own decisions.
- `exchanges(l)` counts `syncFolder` calls.
- `lastAsked(l)` gives the options of the last call, so tests can check `me`, `skip`, `marker` and `signal`.

Checks of status, heldReason, heldFile, waiting, missing, wholeError, dirtySince, failedSince, events and the record are unchanged. Where a test counted change files only to know that a sync ran, it now checks the `syncFolder` call. `FolderSync.losses.test.ts` stays fully real: a loss needs two real exchanges, so the fake saved 3% there, and it would have needed a copy of the exchange's loss logic.

## Git processes and time

Git processes per file were counted with a PATH shim. Times are one run of each file, before (origin/main) and after, back to back, on the same Mac; CPU is user plus system time, git included. The FolderSync times come from a separate run, with the three files side by side. The botHandlers and brainHandlers times were taken before one describe and one test there went back to real git; their git counts are from after.

| File | Git before | Git after | Wall before | Wall after | CPU before | CPU after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| handlers.part1 | 1,162 | 66 | 14.5 s | 2.5 s | 14.8 s | 3.0 s |
| handlers.part2 | 2,415 | 88 | 29.7 s | 5.5 s | 34.9 s | 8.9 s |
| handlers.part3 | 644 | 0 | 13.7 s | 5.4 s | 9.4 s | 2.0 s |
| handlers.part4 | 3,345 | 817 | 82.1 s | 28.3 s | 58.8 s | 12.3 s |
| handlers.part5 | 661 | 25 | 8.8 s | 1.6 s | 8.9 s | 2.1 s |
| handlers.part6 | 1,096 | 135 | 17.0 s | 6.2 s | 18.5 s | 8.0 s |
| handlers.part7 | 1,368 | 329 | 19.3 s | 6.0 s | 20.1 s | 6.8 s |
| handlers.part8 | 253 | 0 | 3.8 s | 1.1 s | 3.9 s | 1.3 s |
| botHandlers | 2,434 | 50 | 29.2 s | 3.7 s | 25.8 s | 2.5 s |
| brainHandlers | 2,810 | 2,011 | 39.9 s | 27.4 s | 42.4 s | 27.8 s |
| dreamHandlers | 3,820 | 3,664 | 44.7 s | 45.3 s | 41.9 s | 42.6 s |
| FolderSync | 1,349 | 992 | 37.9 s | 14.5 s | | |
| FolderSync.calm | 1,320 | 857 | 56.8 s | 31.0 s | | |
| FolderSync.losses | 2,905 | 2,905 | | | | |
| **Total** | **25,582** | **11,939** | | | | |

On CI, per-file times on the Windows runner. Before is main at ff4b7f76 (run 51124255134), after is this PR's first run (51131489113). Each figure is one run, beside other files, so it moves with what shares the runner: dreamHandlers and FolderSync.losses did not change, and moved by 83 s and 15 s.

| File | Windows before | Windows after |
| --- | ---: | ---: |
| handlers.part1 | 113 s | 56 s |
| handlers.part2 | 408 s | 226 s |
| handlers.part3 | 77 s | 22 s |
| handlers.part4 | 282 s | 75 s |
| handlers.part5 | 82 s | 27 s |
| handlers.part6 | 234 s | 176 s |
| handlers.part7 | 103 s | 50 s |
| handlers.part8 | 37 s | 23 s |
| botHandlers | 193 s | 13 s |
| brainHandlers | 302 s | 125 s |
| dreamHandlers | 205 s | 288 s |
| FolderSync | 68 s | 69 s |
| FolderSync.calm | 118 s | 55 s |
| FolderSync.losses | 241 s | 226 s |
| **Total** | **2,463 s** | **1,431 s** |

What still costs time on Windows in handlers.part2 and part6 is mostly real PowerShell for the terminals, not git.

What is left:

- **brainHandlers.** Mostly "a Teams folder" (the folder exchange) and "refresh" (the wiki mirror is a clone).
- **dreamHandlers.** Five describes whose subject is the dream's git: proposals are commits that git cherry-picks, compares and applies as patches.
- **handlers.part4.** Pushes with a leak scan, PR drafts (their prompt holds git's own log and diff), and a brain at Finish.
- **FolderSync.losses.** The real exchanges that make a loss.

## What moved to the fake, and which real-git tests cover it

| Behaviour the handler tests no longer run with real git | Real-git tests that cover it |
| --- | --- |
| Worktree add/remove/prune, branch checks, default base, summary, finish summary, push and fetch, remote branch | `services/GitClient.test.ts`, `GitClient.ownGroup.test.ts` |
| Task setup: worktree from the base, copy, `info/exclude`, agent config files, apm restore | `services/SetupRunner.test.ts` |
| Adding a repository, its default branch | `services/RepoRegistry.test.ts`, `services/ShellieConfig.test.ts` |
| Finish removing a worktree with real git | `services/worktreeCleanup.test.ts` ("still deletes uncommitted files and unpushed commits…", its one real-git test; its retries run on a mock there too), and the real "handlers: finish with a brain" describe |
| Kept git answers (refs, config, HEAD) | `services/gitAnswers.test.ts`, `gitAnswers.share.test.ts` |
| Changes view (log, name-status, numstat) | `review/reviewGit.test.ts`, `review/ReviewService.test.ts` |
| Bot pages as committed, team pause | `bots/committed.test.ts`, `bots/pages.test.ts`, `bots/teamPause.test.ts` |
| A brain's commits, take back, answers per HEAD, scaffold | `brain/share/BrainSync.test.ts`, `brain/share/keeper.test.ts`, `brain/share/share.test.ts`, `brain/takeBack.test.ts`, `brain/atHead.test.ts`, `brain/scaffold.test.ts`, and the real-git tests in brainHandlers ("commits a job's output…", the shares). `brain/brainCommits.test.ts` runs no git. |
| The folder exchange: skipping, timeouts, `dirty`, a keeper's start, sending and reading | `brain/share/folder/exchange.test.ts`, `changeFiles.test.ts`, `simulation.test.ts` |

Tests that stay on real git, each with the reason in a comment next to it:

| Area | Tests on real git |
| --- | --- |
| Handlers | "handlers: finish with a brain" (a whole task from create to Finish); "prDrafts:write (headless)"; the leak-scan tests, including "refuses a branch it cannot check (no base, or git failing)", whose second half needs git to fail on an unknown base only (`secrets/leakScan.ts` streams a diff from a git process of its own) in part4, part5 and "handlers: leak watch"; clones (a kept clone, the wiki mirror, `shellie use` from a remote); a push held by a hook |
| Bots | "adding a bot and its job" |
| Brain | "commits a job's output…"; "a Teams folder"; "refresh"; a stopped job's stash; leaving a shared brain; templates on a shared brain; three shares, which run the leak scan |
| Dreams | "a dream result", "dream:diff and dream:file", "sending a dream", "asking for a change to a proposal", "the brain side of a dream", and two more that cherry-pick |
| FolderSync | "says ok … when it sent and read", the fill of an emptied folder, held for a possible secret, the scrub, two installs writing index.md, the stop that ends a read in flight, a sync under way that sends nothing after the stop, and all of `FolderSync.losses.test.ts` |

## Verified

- Each touched file passes on macOS, run file by file in parallel batches, with the same number of tests as before.
- `npm run typecheck` and `npm run lint` pass.
- CI passed on Windows (six parts) and macOS (two parts) on the first run.
- Assertions are unchanged, apart from the FolderSync changes described above. Several `new GitClient().branchExists(...)` checks in the handler tests had been answering false for a repository real git could not read. They now ask the fake, so a `toBe(false)` there can fail again.

## Known gaps

- **The fake is a model of git, not git.** A handler change that needs a command it lacks fails loudly with "git commands the fake does not know"; extend the fake, or put the test on real git. A model that answers wrongly is not caught; the real-git tests above are the reference.
- **Windows.** Nothing was run on Windows locally; CI passed there. The fake writes paths with `/` as git does, and a removal that Windows refuses (a held folder) fails with git's "Permission denied".
- **Not modelled:** a nested `.gitignore`, `core.excludesFile` (both refused), the user's own global ignore file, merge conflicts, renames, hooks, bundles, clones, stashes, patches, binary files (text only), and commit dates other than now.
- **FolderSync's fake exchange.** Two behaviours are now covered only by the exchange's own tests or by FolderSync's checks before the exchange:
  - the exchange's own marker check (FolderSync refuses a gone, foreign or newer folder before it calls the exchange);
  - the change file of a redo commit landing in the folder. This only applies if the losses file is ever converted; today it stays real.
- **Dream handler tests are unchanged in cost.** Putting them on a fake would need cherry-pick and patch support in the fake, or a mock of `dreamGit`.
