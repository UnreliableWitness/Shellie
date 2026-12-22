# Fewer git processes in a shared brain's sync

Follow-up to the performance sweep (`2026-12-22-performance-sweep.md`). Starting git costs about 100 ms on Windows, and the code of a brain shared through a folder (`src/main/brain/share/folder/`) asked git the same few questions over and over in one sync: where its own record file is, which heads it has, its settings. The same code is about 40% of the test suite's time. No spec: the goal was fewer git processes without a stale answer.

## What changed

Three more kinds of question are answered by the kept answers of `src/main/services/gitAnswers.ts` (inside `GitClient.run`), with a stamp of every file the answer comes from, by the rules of #614: a file by inode, times and size (a ref also by its text), a missing ref by the folder it would be made in, and git asked whenever a stamp cannot be made.

- **Refs under a prefix**: `for-each-ref --format=<…> refs/x/y/ …` when the format names only `%(objectname)` and `%(refname)` and each pattern is a plain name (no glob) outside a worktree's own refs (`refs/worktree`, `refs/bisect`, `refs/rewritten`). The stamp is every loose ref file under each pattern, at any depth, with the stamp of every folder on the way (git writes a ref by a rename into its folder, which changes the folder), then `packed-refs`. A ref that points at another ref, or a folder that cannot be read, means git is asked. Used by the folder sync's heads (`refs/shellie/heads/`) and kept commits (`refs/shellie/kept/`).
- **Where a file of the git folder is**: `rev-parse --git-path <name>`, stamped like `--git-dir` (the repository's place and every settings file: `core.hooksPath` moves `hooks`). Git is asked every time while the app's environment has `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY` or another variable that moves a git file. Used for the folder record (`shellie-folder.json`), `logs/HEAD`, `shellie/aside` and the fetch's lock.
- **A setting read in more forms**: `config [--local] [--bool|--int] [--get] <key>` (only `config --get <key>` before). A write, a list or anything else is still run every time.

And one change in the folder code: a folder start (`startFolderHeld`, and `keepStartConfig` for the share) reads the brain's own settings with one `git config --local --null --list` instead of six `--get`s, and writes only the protections whose single value differs. What is put back after a failed start is what `--get` gave before: the last value, or none.

## Git processes, before and after

Counted with a PATH shim that logs every git start, per test file, on `main` at 8975c8a4 and with this change. Most of what is left is the tests' own setup (new repositories, commits, `config user.name`) and git work that changes something.

| Test file | before | after |
|---|---|---|
| `brain/share/folder/FolderSync.test.ts` | 10,973 | 7,416 (−32%) |
| `brain/share/folder/exchange.test.ts` | 7,249 | 5,294 (−27%) |
| `brain/share/merge.test.ts` | 2,910 | 2,910 |
| `dreams/dreamHandlers.test.ts` | 4,755 | 4,755 |
| `ipc/handlers.part2.test.ts` | 3,052 | 3,052 |

In FolderSync: `rev-parse --git-path shellie-folder.json` 2,451 → 276, `for-each-ref … refs/shellie/heads/` 1,449 → 464, `refs/shellie/kept/` 200 → 139, `config --local --get` 390 → 0 (65 `--list` instead).

Time, on a Mac with other test runs going on at once (load about 30), one run each back to back, `/usr/bin/time` of `npx vitest run <file>` without the shim; wall time swung by a factor of three between runs, so the CPU time (user + system, git included) is the figure to go by:

| Test file | before: wall, CPU | after: wall, CPU |
|---|---|---|
| `FolderSync.test.ts` | 142 s, 94 s | 109 s, 64 s (CPU −32%) |
| `exchange.test.ts` | 80 s, 72 s | 59 s, 53 s (CPU −26%) |

## Verified

- New tests in `src/main/services/gitAnswers.share.test.ts`: refs under a prefix asked once and again after each of nine changes (new, moved, nested, packed, deleted refs), a ref that is a name and a folder, two prefixes at once; no answer kept from a moment between when everything is back as it was (a ref moved and moved back, a ref made and deleted, both while git ran); a glob, a format that reads more, `refs/` and a worktree's own refs always run git. `--git-path` once per folder in a repository and a worktree, again after `core.hooksPath` changed, every time with `GIT_INDEX_FILE` set. Every form of a setting read once, again after the value changed or came; a change in the person's own settings (`GIT_CONFIG_GLOBAL`) is seen; writes and lists always run.
- `src/main/brain/share/folder/startConfig.test.ts`: a start writes only the differing settings after one read; a failed start puts back each one or takes it away; the last of several values, in any case of the name, is the one put back.
- The existing tests of the touched areas pass: `gitAnswers`, `FolderSync`, `exchange`, `shareFolder`, `record`, `merge`, `dreamHandlers`, `handlers.part2`. `npm run typecheck`, `npm run lint`.

## Known gaps

- Nothing measured on Windows or in the real app; the counts are from tests. A sync with nothing new should start git fewer times by the record path (asked up to five times per sync before) and the heads (up to four).
- Not done, and why:
  - `dreamHandlers`' `config --get user.name` / `user.email` (456): already kept since #614; each test makes a fresh worktree, so these are first questions. Its calls with `-c` flags in front are never kept.
  - `handlers.part2`'s `rev-parse --verify --quiet refs/heads/<new branch>`: first questions for names not seen before.
  - The six protections a start writes on a fresh repository, and the seven of a join: git sets one key per process.
  - `update-ref -d refs/shellie/in` / `out` around each read and write of a change file: cheap insurance against a killed fetch, left as it is.
  - `merge.test.ts` (the git way's merge) is nearly all test setup and real merges.
