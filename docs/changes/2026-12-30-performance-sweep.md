# Second performance sweep of the whole app

The owner asked for another sweep of the entire app. No spec. It started from Application Insights (Windows, four days to 2026-12-30) and the previous sweep's open points (`2026-12-22-performance-sweep.md`). Starting the app is fine (about 1.4 s to a window). What stood out: the main process standing still 4 to 6 s in most launches, inside the start of a program or a read of OpenCode's database, and a few calls asked thousands of times.

## What changed

**The main process no longer waits for a program to start.** Which program was held up differed per launch (editor detection, the setup check, the push of a brain). Setup, agent, `az` and `gh` probes, editor detection, the secret scan, `tasklist`, `reg`, `taskkill`, setup steps, the pull request summary and picture conversion now start in the helper process that already runs the terminals' first steps (`src/main/programHost/`, `src/main/platform/program.ts`, `src/main/ptyHost/shared.ts`). Git keeps its own helper. Without a helper, main starts programs itself, as before. A start of 1 s or more sends `program.slowStart`.

Still started by main, on purpose: the detached terminal host (it has to outlive the app, and whether Windows would end it with the helper could not be checked), opening an editor, Teams or OneDrive (Windows brings only a program of the app in front to the front), and the updater, which Electron starts.

**OpenCode's database is read in the worker.** Bots, dreams, limits, `brain:get`, brain jobs, questions and long reads wait for the worker's figure. A limit still waits for a real figure, and a failed read starts nothing (for a brain's own runs it is then read directly, as before).

**Fewer git processes and file reads.**

- A brain's history is read in full once; after a commit only the new commits are read, once for all who ask (`src/main/brain/newCommits.ts`, used by `atHead.ts`). A rewrite, a merge or a failure means a full read. Pages are parsed once for the list, links and search.
- The change badge (`src/main/review/ChangeCounter.ts`) asks git only for the half of its answer the changed paths can affect, and everything again at the first change more than 30 s after the last full read. Changes uses one diff instead of two.
- `project:commands` no longer loads every repository's configuration to know whether something waits for a yes. `git worktree list` is replaced by git's own files in the scan.
- `bot:get` reads HEAD once, its files together, and bot pages with one `cat-file --batch`. A build is parsed once.
- The live view: one git process per unchanged worktree instead of four, one `cat-file` when a branch moved, and nothing sent to the window when the facts are the same.

**Less work in the window.** Reads for what is on screen stop while the window is minimized or covered, and each stale one runs once when it shows again (`hooks/whenSeen.ts`). What several parts show is asked once (`hooks/createSharedRead.ts`, `hooks/brainAnswers.ts`). Work item types of the last launch show at once and are then replaced. The live view frees its drawing surfaces after 3 s at rest.

**Memory and background.** The ledger's 30 s pass skips Copilot records that did not change; repeated strings and attributions are kept once.

## Measured (macOS, made-up data)

| | before | after |
|---|---|---|
| Main held by a made-up 3 s program start | 3,012 ms | 11 ms |
| Longest block, OpenCode database of 495 MB | 610-750 ms | 11-16 ms |
| Home's questions about a brain after a commit (1,500 pages, 5,000 commits) | 8 git | 2 git |
| `brain:search` | 268 ms | 25-35 ms |
| `bot:get`, 10 bots and 500 runs | 12.1 ms | 1.3 ms |
| Change badge, 12 bursts of build output, 6,000 files | 24 git | 3 git |
| Change badge, first edits of 12 tracked files | 24 git | 24 git |
| `project:commands`, 12 repositories | 24 git | 0 |
| Live view, 12 unchanged worktrees | 48 git | 12 git |
| `budget:unattended` in a burst of events on Home | 40 | 3 |
| Ledger pass, 20,000 Copilot records unchanged | 157-246 ms | 11-21 ms |
| Heap, 100,000 ledger and 68,000 usage records | 239 MB | 163 MB |

## Reviews

Three independent reviews. Found and fixed: a control character in a commit message could hide that commit from what is kept of a brain's history, and a page with a quote in its name was missed (the log is now split on NUL); a bot could start while the computer went to sleep or Shellie closed, because the read of the day's use left more time for it.

The change badge could stay wrong in four rare cases (a new file away for a moment while git listed, a file that took the name of a folder, or of an ignored folder, and an edit of a tracked file inside `node_modules`), and the live view's glow of what changed lately stopped fading. All fixed, with tests.

Figures: old and new ledger code gave the same records, unsent records and sent marks over 4,000 random steps; kept and fresh brain history were the same over random commits, merges, rebases and resets.

## Seen in the real app (macOS)

The production bundles on a scratch data folder, with a clone of this repository and the Azure DevOps test project: every page, a terminal, the badge against plain git in six situations, the badge waiting while the window was minimized and right when it was back, the live view after its drawing surfaces were freed, zoomed in and resized, quitting (131 ms) and a terminal still there after a restart. No error in the page. The packaged app's smoke check passes, with a program started by the helper.

## Not verified

- Nothing was measured on Windows. After the release compare `main.stall` in the first minute (a `program.slowStart` without a `main.stall` is the fix at work), `ipc.ms` for `brain:get`, `brain:activity`, `brain:ontology:status`, `project:commands` and `bot:get`, and `git.ms` counts for `diff`, `ls-files`, `log` and `worktree list`.

## Known gaps

- The first terminal of a launch, opening an editor and the updater can still hold the window.
- If a file watcher misses a change, the badge can be wrong until the first change more than 30 s after its last full read. Before, any next change put it right.
- If git fails while it is checked who committed a brain's suggestions, they are hidden; before, they counted as trusted.
- `main.stall` often reports pairs of about 1.4 s and 2.2 s with an idle stack and hardly any CPU. They look like the computer pausing the app (the one report that knows says the screen was locked), which is not proven. A heartbeat in a worker thread would tell them apart.
- Not looked into: `brain:ways:survey` (18 s, 5 calls). Left: `live:pulse` and `brain:azure:status` wait for `az`; a pull with nothing new still tells the window a brain changed; folder brains ask `tasklist` once each per round.
