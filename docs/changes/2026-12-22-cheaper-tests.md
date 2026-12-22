# Cheaper tests: the same tests, fewer git processes

Part 3 of the plan for faster CI (owner-approved 2026-12-22): keep every test, cut what they cost. About 80% of the time of the main project's tests went into starting real `git`, about 100 ms a process on the Windows runner; much of it was the same setup made again for every test. No app code changed.

## What changed

**Repositories built once per test file and copied** (`src/main/test-helpers/gitTemplate.ts`). A template is a folder a `build` function makes the first time a file asks for it; every later ask copies it (`fs.cp`), rewrites each absolute path git wrote into it (a remote's url, a worktree's gitdir, FETCH_HEAD; as is, with `/` and escaped as in a config file), and runs one `git update-index --refresh` per worktree (a copied file is not the one the index saw: `git reset --keep` took it for an edit). A copy that still names the template throws. Templates go when the file's tests end (`afterAll`).

- `makeRepo` (6 git calls, about 300 uses in 91 files): 1.
- The server-and-two-clones setup of `merge.test.ts` and `BrainSync.test.ts` (16 calls before each of 122 tests): 3.
- A brain's scaffold (5 calls) where it is setup: `handlersHarness`, `brainDream`, the folder tests' `machineIn`, and `brainHandlers.test.ts` through `vi.mock('./scaffold')` (`test-helpers/brainTemplate.ts`). A folder that already holds files gets the real scaffold; `scaffold.test.ts` and the rest keep the real one.
- The folder tests' starter (`starterIn`: 5 calls and the start of the shared folder, about 25) and joiner (`joinerIn`: about 27), copied while the folder is as the starter left it (a join only reads the folder; its files, sizes and times are compared), else made for real.

A copy has the template's commits, so every repo of a file starts at the same SHA. Before, commits made in the same second had the same SHA as well; no test relied on them differing (the whole main project passes on macOS).

**FolderSync's tests in three files** (`FolderSync.test.ts`, `.calm.test.ts`, `.losses.test.ts`, setup in `folderSyncHarness.ts`): one file of 816 s on Windows could not be spread over the runner's parts. The 8 s and 5 s fixed waits became `settled`: wait until the syncer has no send waiting and its git has been still for a second (at most 20 s); a sync that follows itself never settles, so the checks are as strict.

**Flakes.** `validate.test.ts`'s linear-time check takes the best of 7 runs and allows 12 times (linear is 4, quadratic 16; it failed at 8.4). `GitDirWatcher`, `reviewHandlers` and `DocsWatcher` tests write until the watcher reports (FSEvents can miss what happens before it really listens), and the commit-once test stages first so `git add` and `git commit` cannot fall in two debounce windows. `linkHooks.test.ts` was fixed by #617.

## Measured

Git processes per file, counted with a PATH shim (macOS, current main against this branch):

| File | Before | After |
| --- | ---: | ---: |
| merge.test.ts | 2,910 | 1,726 |
| BrainSync.test.ts | 1,803 | 1,065 |
| exchange.test.ts | 7,249 | 4,789 |
| brainHandlers.test.ts | 4,308 | 3,598 |
| dreamHandlers.test.ts | 4,755 | 3,820 |
| handlers.part2.test.ts | 3,052 | 2,415 |
| FolderSync.test.ts (now three files) | 10,973 | 8,366 (2,112 + 2,219 + 4,035) |
| src/main/brain/share/folder (22 files) | 38,303 | 32,190 |

FolderSync on macOS, alone on a loaded machine: one file of 177 s became three of 27, 46 and 54 s that run side by side.

CI, main at 8975c8a against two runs of this branch (per-file times are wall times beside other files, so they move with what shares the runner; the macOS runner of the second run was slower throughout):

| | main | branch, run 1 | branch, run 2 |
| --- | ---: | ---: | ---: |
| macOS `npm test` (vitest Duration) | 1,118 s | 870 s | 1,125 s |
| Windows parts 1 / 2 / 3 (vitest Duration) | 652 / 1,595 / 841 s | 640 / 1,276 / 927 s | 933 / 949 / 976 s |
| Slowest Windows job | 29.9 min | 22.9 min | 18.1 min |

The table below is run 1.

| File | Windows main | Windows branch | macOS main | macOS branch |
| --- | ---: | ---: | ---: | ---: |
| FolderSync (now three files) | 522 | 143 + 211 + 118 | 155 | 20 + 38 + 38 |
| merge | 515 | 327 | 80 | 48 |
| brainHandlers | 503 | 340 | 66 | 43 |
| exchange | 498 | 283 | 74 | 45 |
| handlers.part2 | 482 | 449 | 41 | 28 |
| BrainSync | 279 | 136 | 44 | 27 |

The Windows parts are split by file count, not time: part 2 still carries the most (the plan's CI layout change balances them by measured time).

## Verified

- Every test of the main project passes on macOS (in four runs: ipc/dreams/test-helpers, brain, the folder tests, the rest); lint and typecheck.
- CI green on Windows (three parts) and macOS.

## Known gaps

- Windows tests still use the real PowerShell for shells and agent tabs. A light shell needs a test platform whose commands differ from what several tests assert (agent command lines, the shell's name); left for a change that can be tried on Windows.
- FolderSync's scheduling tests still run real exchanges; rewriting them against a fake exchange (`vi.mock('./exchange')`, as `FolderSync.ts` has no seam and app code was out of scope) was left. Most of the remaining git calls in the folder tests are the app's own (`rev-parse --git-path`, `for-each-ref`), which the parallel caching work in app code addresses.
- `addOrigin` still makes its bare repository with git (3 calls).
