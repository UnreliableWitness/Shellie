# Performance sweep of the whole app

The owner asked for a sweep of the entire app: find what is slow and fix it. No spec. The work started from Application Insights (Windows, 7 days to 2026-12-22): starting git costs about 100 ms there, partly on the main process, and the app did it about 150,000 times a week. The slow everyday calls were `bot:get` (980 ms on average), `brain:get` (945), `brain:activity` (829), `reading:get` (650), `review:count` (349) and `tasks:gitSummary` (257).

## What changed

**Fewer git processes.** Each answer below is kept with a stamp of the files it comes from, so a change gives a new answer; when a stamp cannot be made, git is asked.

- `src/main/services/gitAnswers.ts`, inside `GitClient.run`: remotes, config values, HEAD, refs, the branch, commit counts. Callers that ask at the same moment share one process.
- `tasks:gitSummary`: none while the task's watchers saw nothing and refs and config are as they were, for at most 30 s. `tasks:scanWorkspaces` reads `.git/worktrees` instead of running `git worktree list`.
- `src/main/brain/share/onDisk.ts` reads a folder's HEAD from git's own files. "Not there" is only said when the file is surely absent; a locked file (Windows) or an unusual repository means git is asked.
- `src/main/brain/atHead.ts`: a brain's history answers (activity, take back, last tidy, unsent) are kept per HEAD. Opening a brain with nothing new: 7 git processes became 1.
- `src/main/bots/committed.ts`: bot pages, the team's pause and "last changed by" are read once per HEAD. `bot:get` with nothing committed: 3 plus one per bot became 0. The pause is still read at the HEAD of that moment, and a git failure still counts as paused.
- The 15-minute sync of a git-shared brain with nothing new: about 16 became 5. Locks, conflict handling and the order of writes are unchanged.
- `RemoteCache` keeps a remote for 10 minutes instead of 30 s, and also watches the person's own git settings.

**Less work on the main process.** The ledger compares paths once per folder instead of once per record (first pass over 83,000 made-up records: about 1.9 s to 0.6-0.9 s); model names are normalized once; telemetry gathers what to scrub once per report; budget and ledger share one listing of the transcripts; terminal output that arrives in small pieces is joined. Attribution, prices and totals are the same: old and new code were compared on random data.

**Less work in the window.**

- The first chunk holds the navigation, Home and Get started; every other page comes in `pages.ts`, loaded in the first quiet moment after the first paint (2,609 KB to 563 KB). Import a page there, not in `App.tsx`: a test guards it.
- Task costs, bots and brain reads are asked once for all who show them. A change during a slow read gives one more read after it, not one each (`useLiveQuery`, `createProjectViewStore`, `useBrainChanged`). What nobody can see is read when it shows again.
- The sky writes names and cards only when something moved. The busy glow in the task list animates `transform` and `opacity` only.

**A race the faster `bot:get` brought out.** An ask about a bot was marked over before its draft was written, so a view asked for in between said "over" and showed the draft from before. It is over now once the draft is kept.

## Verified

- Four independent reviews of the change. The most important find: an answer git gave in the middle of a rebase was kept as the answer for the branch after it (253 of 483 real rebases). Refs are now stamped by their file and, when absent, by the folder they would be in: 0 of 388. A differential test (469 random git operations, by hand and through the app, 8,365 comparisons with plain git) found no difference.
- Cost: old against new code on 96,000 random records (Windows and macOS paths), 20,000 priced events, 600 store steps and 250 budget passes: the same figures.
- The production bundles in the real app on a scratch data folder (macOS): launch, a new task, typing in its terminal, the changed file in its git summary (about 2 ms when nothing changed), a brain, Settings and Sprint. No error in the page.
- Counted in tests: git processes, reads and renders before and after.

## Known gaps

- Nothing was measured on Windows. Compare `ipc.ms` for the calls above before and after this version. `git.ms` counts fall because kept answers are not counted, so compare only from this version on.
- The freeze of about 5 s shortly after launch on Windows is not explained by anything found here; `main.stall` should name it.
- If a file watcher misses a change, a task's git summary or its list of session documents can be up to 30 s old.
- A change in the machine-wide git settings can take 10 minutes to show in a remote.
- A transcript line written in the 0.1 s before a requested ledger pass may come with the next pass (30 s).

Found and left: `review:count` still runs two git commands per burst of edits (less often would make the badge lag); OpenCode's session reads for bots and dreams are still synchronous on the main process; `GitClient.fetch` and `push` ask git for things one config read could answer; `FolderSync` runs `tasklist` per folder brain every two minutes on Windows; terminal output has no backpressure towards the window.
