# Agents: agent PRs merge faster (fewer branch updates, two fix or verify runs at once)

Agent PRs merged one after another, about every 35 to 40 minutes, and every merge to `main` restarted the 27-minute CI of every waiting agent PR. Two causes, both in the PR poller. This change follows `2026-12-22-agents-quiet.md` and is stacked on it, since both change the same steps of `agents-pr.yml` and `pr.mjs`. The agents cannot change their own files, so this is merged by hand.

## The spec

1. `pr-decide.mjs` updated an agent PR's branch whenever `main` had any newer commit and the PR could otherwise merge. The ruleset does not ask for up-to-date branches, so this only restarted CI and the review. Update only when needed. The options were: on a merge conflict, or once before merging when `main` moved since the last green CI if that is needed for safety.
2. Fix and verify were capped at one each per poll (`!task`, `!verifyTask` in `pr.mjs`). They ran inside the single `agents-pr` concurrency group, so while a fix or a verification ran (up to 100 minutes) nothing else in the poller happened. Run them per PR outside the shared group, at most 2 at once, and keep the state writes serialised. Section 2 of the verifier design (`docs/superpowers/specs/2026-12-17-agent-pr-verifier-design.md`) describes the jobs this moves.

## How it works

**When a branch is updated (`baseIsStale` in `pr-decide.mjs`).** A conflict is still handed to the fixer, which merges `main` and resolves it (unchanged). A PR that could merge and is behind `main` is updated only when `main` changed something its green CI did not see that is likely to matter:

- a file the PR changes too;
- a file every build, lint or test run depends on: `package.json`, `package-lock.json`, `tsconfig*.json`, `.npmrc`, `.nvmrc`, `.node-version`, `.oxlintrc.json`, `.oxfmtrc.json`, `.gitattributes`, the vite, vitest and forge configs, `scripts/`, the test setup and IPC test harness, `.github/workflows/ci.yml`;
- more than `staleBaseCommits` (30) commits, a drift too large to judge by files;
- a comparison GitHub cut off (300 files or more).

Otherwise the PR merges on the CI run it has. GitHub's own `behind` state (only under strict protection) still updates. Dependabot PRs follow the same rule.

- **Why not "once before merging whenever `main` moved"**: with a green CI required on `main`'s head before any merge, that is the old behaviour. Each merge moves `main`, so the next PR always updates and waits for CI again.
- **Why not "only on a conflict"**: a PR whose files `main` also changed, without a textual conflict, is where a merge most often breaks, and a dependency or build change on `main` touches every PR. Updating in those cases costs one CI run, which is rare.
- **What stays as a net**: the merge itself is a squash at the checked head, `main`'s CI must be green before each merge, and a red `main` stops every merge, is re-run once and then opens an issue for the owner.

`staleBaseOf` in `pr.mjs` fetches `main`'s side (`compare(head, main)`) only for a PR that is behind.

**Fix and verify runs outside the poller's queue.**

- The jobs `fix`, `publish-fix`, `verify` and `publish-verify` moved from `agents-pr.yml` to a new workflow `agents-pr-task.yml` ("Agents · PR task"). It is started by `workflow_dispatch` with `kind`, `pr` and `tasks_run`, and its concurrency group is `agents-pr-task-<pr>`.
- `runDecide` returns `fixes` and `verifies` lists. It hands out at most `maxParallelPrTasks` (2) runs, counting those still out from earlier polls (a pre-pass reads every agent PR's state). Fix and verify share the limit: both are macOS Claude runs.
- Decide writes one file per task to `tasks/<kind>-<pr>.json`, uploads the folder as the `pr-tasks` artifact, and starts one task run per file with `gh workflow run`. The start step starts every task even when one start fails, and then goes red. The task run's title (`run-name`) is `Agents · <kind> PR <n> from <decide run id>`, which is how decide finds it again.
- In the task run, a small `take` job (Linux, `actions: read`) downloads `pr-tasks` from the decide run and re-uploads this run's own file as `task`. So the agent machines, as before, get no GitHub token for the download. The agent and publish jobs are the old ones, with the PR number from the input and checked to be a number. It first checks with the GitHub API (`tools/agents/task-source.mjs`) that the run id it was given is a run of `agents-pr.yml`, started by one of that workflow's own events, for this repository and not a fork. So a task run started by hand cannot be pointed at another run's files. It does not check the branch: a run started by a review on a PR carries that PR's branch (run 50996136577 has `agent/issues/603-…`), though decide always checks out `main`.
- `publish-verify` starts the PR poller at the end, so a pass merges without waiting for the next poll. `publish-fix` pushes, and CI then starts the poller as before.

**State writes stay serialised by a running mark.**

- When decide hands out a fix it sets `fixRunning: { sha, at, from }` in the PR's state, with `from` the decide run's id; `verifyRunning` gets `from` too. The mark is the **last** thing decide writes for a task: the run count and the label change come first, and the task is handed out only once the mark is stored. A failure before the mark leaves no mark, and a failure writing it starts no run.
- While either mark is younger than 3 hours (`runningTask`, `TASK_RUNNING_MS`), decide skips the PR at once (no carry-over, no timer note, no writes), and the review skips it too. So the run's publish job is the only writer of that PR's state until it reports back.
- `runPublishFix` now writes the state in every way out (pushed, no change, to the owner, usage limit). It takes `fixRunning` off only when the mark is its own: same head and the same `markedAt` as its task. Verify tasks carry `markedAt` too, and `runPublishVerify` now matches on it as well as the head, so a late verify publish no longer takes off a newer verify mark for the same commit. On a push it writes the state before the fix comment, and a comment that cannot be posted is only reported. `runPublishVerify` already cleared `verifyRunning` in every way out.
- **A run that never started or ended without reporting back is noticed early.** For a PR with a mark, decide reads the recent runs of `agents-pr-task.yml` once per poll (`taskRunState`). If no run with the mark's title exists 20 minutes after the mark (the start failed, or the artifact upload before it), or the run has completed and the mark is still there (its `take` or publish job failed), decide reads the state again, takes the mark off, and hands the task out again in the same poll. This costs nothing: a fix round is given back, and a verification attempt is not counted, so a run that never ran cannot push a PR toward "not run" and the silent-merge timer. After the third such loss on one head the next one counts as lost, as a lost run always did, so a run that always breaks cannot loop. A mark without a decide run id (for example from before this change), or when the run list cannot be read, waits the 3 hours as before.
- An unreadable PR state counts as a running task, so the limit of 2 holds.
- **Usage-limit pauses have their own block.** The publish jobs record a usage-limit pause on the Agent activity issue in their own block (`pr-task`, `TASK_POLLER` in `activityStore.mjs`), not in the `fix` block that decide writes, so decide can no longer overwrite a pause just recorded. Every poller reads every block for the pause. The publish jobs record no runs, so run counts have one writer (decide).


**Starting the implementer.** A PR that is parked for the owner (`agent:awaits-owner`) starts the implementer only the first time the label goes on, not each time the owner is told again (a review finding on #620).

Settings: `maxParallelPrTasks: 2` and `staleBaseCommits: 30`, in `.github/agents/config.yml` and as defaults in `config.mjs`.

## What was verified

- `npx vitest run tools/agents`: all pass. New tests:
  - `baseIsStale`: fresh, shared file, build files, too far behind, cut-off list;
  - `runningTask`;
  - `runDecide`: merging a behind PR whose files `main` did not touch, updating one far behind, two verifications at once and not a third, runs still out counting against the limit, a PR left alone while its run is out and taken up once it is lost, `maxParallelPrTasks: 1`, the fix's running mark;
  - `taskSourceProblem`: every poller event accepted, a review's run on a PR branch accepted, another workflow, event or a fork refused; also run against the API's answer for run 50996136577 (accepted) and a CI run (refused);
  - `runPublishVerify` leaves a later mark for the same commit alone and takes off its own;
  - `runPublishFix` takes the mark off in every way out, leaves a later task's mark alone, takes it off when the fix comment fails, and records a pause in the `pr-task` block;
  - `taskRunState`: found, ended, not started after the grace time only, other PRs' and kinds' runs ignored, nothing known without an id or a list;
  - `runDecide`: the mark carries the decide run id; no mark and no task when the run count or the mark cannot be stored; handed out again at once when the run never started or ended without reporting back (and not within the grace time, while running, or without an id); a fix round given back; counted the fourth time; an unreadable PR counted as running; the implementer started only on the first parking;
  - the review waits while a run is out.
- `npm run typecheck`, `npm run lint`; `actionlint` on all agent workflows.
- On a throwaway branch (`on: push` to that branch only, deleted afterwards): one run uploaded a `pr-tasks` folder, and a second run's job, with only `actions: read`, downloaded it by `run-id` with the workflow token, took `fix-9.json` and walked a task list with `jq` as decide's start step does.
- Not run for real: no agent workflow was dispatched. The first live poll after the merge is the first real test of the dispatch, the cross-run artifact download (`actions/download-artifact` with `run-id`) and the `take` job.

## Known gaps

- **The rest of the state is not serialised.** The review and decide still read and write a PR's state the old way; the mark keeps them off a PR while its run is out. The `pr-task` activity block has two possible writers when both task runs hit a usage limit at once: one pause may overwrite the other, and the result is still a pause.
- **A run that never starts is noticed after 20 minutes, not at once.** A failed start also leaves the decide run red.
- **Late or lost publish runs.**
  - A publish job that runs after its mark was given up as lost can still write. As before for the verifier, a late verdict is stored only by the existing rules. A late fix publish refuses to push when the branch moved.
  - A publish job that fails before its write leaves the mark until its run has completed. The next poll then hands the task out again.
- **Merges are still one per poll, and wait for `main`'s CI on the new head.** That is about one merge per `main` CI run (27 minutes). The gain is that waiting PRs no longer restart their own CI each time, and that fixes and verifications no longer stop the poller.
- **A semantic break across files the PR does not share with `main`** (say, a function signature changed elsewhere) is caught only by `main`'s CI after the merge. The red-`main` handling then stops further merges.
