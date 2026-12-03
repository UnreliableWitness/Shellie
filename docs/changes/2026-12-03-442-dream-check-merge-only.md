# The dream check reads only where a task merged

Issue #442, branch `agent/issues/442-dream-check-reads-every-merged-task-s-fu`. For a repo with its brain tick on, the scheduler's material check read every candidate task's commits, stat and full diff just to compare the merge sha. It ran at least hourly and after every dream-store change. The runner then read every diff again, though a dream writes at most 20 tasks.

## What changed

- **`taskCode.ts` is split in two.** `mergeOf` finds where a task merged (`{ mergeSha, range }`) with rev-parse, merge-base, rev-list, `log --grep` and cherry only. `readCode` reads the commits, stat and diff of that range. `mergedCode` is both, one after the other. The merged-detection rules are the same. A merge of no commits still falls through to the PR-id and patch-id paths, now checked with `rev-list --count`. A `Merged PR` root commit is still none, now checked with `rev-parse <sha>^1`.
- **Fast-forward detection lists no whole history.** It used to run `rev-list --first-parent <target>` over the target's whole line for each task. Now it reads only the first entry of the `--first-parent --ancestry-path --reverse tip..target` list it already ran. When that entry's first parent is the tip, the tip is on the line (a fast-forward); otherwise that entry is the merge.
- **Tasks carry `merge`, not `code`.** `TaskSessions.code` became `merge`, the scheduler dep `codeOf` became `mergeOf`, and `dreamCodeOf` became `dreamMergeOf`. `brainSessions` (used by the scheduler's `known` and the runner) attaches only the merge. `pickMaterial` compares `merge.mergeSha`. The lookup still runs in a catch-up, because `mergedMarks` needs the sha.
- **The runner reads the code of the picked tasks only.** `readMaterialCode` (material.ts) runs the new `DreamRunner` dep `readCode` for the at most 20 picked tasks, just before `writeMaterial`, using the dream's own empty hooks. A task whose code cannot be read gets no code file and its merge is not marked, as a failed read did before.

No change for users: the same tasks are picked and the same code files are written. No change to `MAX_DREAM_TASKS`, `MATERIAL_MS`, the diff caps or excludes. No telemetry change: `withCode` still counts the picked tasks with a merge.

## Verified

- New `mergeOf` tests run on real repos: a merge commit, a fast-forward (with main moved on and at the tip), a `Merged PR` subject and a rebase. Each gives the expected merge sha with no commit-list or diff call and no range-less first-parent listing. `mergedCode` equals `mergeOf` followed by `readCode`. The existing `mergedCode` tests pass unchanged.
- `readMaterialCode`: with 25 merged candidates it reads 20, and a failed read leaves the task without code and its merge unmarked.
- `DreamRunner`: with 25 candidates `readCode` runs 20 times and 20 code files are written. A failed read writes no code file and stores no merge.
- `npm test`, `npm run typecheck` and `npm run lint` are clean. The lint warnings were already on `main`.

## Known gaps

- Not seen in the running app, and not on Windows (the git commands are the same; only CI runs them there).
- When a picked task's code cannot be read, the task is still in the dream, without a code file. Before, such a task was not picked for its merge at all. This is rare (git failing between the check and the dream).
