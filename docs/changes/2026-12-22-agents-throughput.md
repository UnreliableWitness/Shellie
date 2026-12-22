# Agents: agent PRs merge faster (fewer branch updates, two fix or verify runs at once)

Agent PRs merged one after another, about every 35 to 40 minutes, and every merge to `main` restarted the 27-minute CI of every waiting agent PR. Two causes, both in the PR poller. This change follows `2026-12-22-agents-quiet.md` and is stacked on it, since both change the same steps of `agents-pr.yml` and `pr.mjs`. The agents cannot change their own files, so this is merged by hand.

## The spec

1. `pr-decide.mjs` updated an agent PR's branch whenever `main` had any newer commit and the PR could otherwise merge. The ruleset does not ask for up-to-date branches, so this only restarted CI and the review. Update only when needed. The options were: on a merge conflict, or once before merging when `main` moved since the last green CI if that is needed for safety.
2. Fix and verify were capped at one each per poll (`!task`, `!verifyTask` in `pr.mjs`). They ran inside the single `agents-pr` concurrency group, so while a fix or a verification ran (up to 100 minutes) nothing else in the poller happened. Run them per PR outside the shared group, at most 2 at once, and keep the state writes serialised. Section 2 of the verifier design (`docs/superpowers/specs/2026-12-17-agent-pr-verifier-design.md`) describes the jobs this moves.

## How it works

**When a branch is updated (`baseIsStale` in `pr-decide.mjs`).** A conflict is still handed to the fixer, which merges `main` and resolves it (unchanged). A PR that could merge and is behind `main` is updated only when `main` changed something its green CI did not see that is likely to matter:

- a file the PR changes too;
- a file every build depends on: `package.json`, `package-lock.json`, `tsconfig.json`, `.npmrc`, the vite, vitest and forge configs, `.github/workflows/ci.yml`;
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
- Decide writes one file per task to `tasks/<kind>-<pr>.json`, uploads the folder as the `pr-tasks` artifact, and starts one task run per file with `gh workflow run`.
- In the task run, a small `take` job (Linux, `actions: read`) downloads `pr-tasks` from the decide run and re-uploads this run's own file as `task`. So the agent machines, as before, get no GitHub token for the download. The agent and publish jobs are the old ones, with the PR number from the input and checked to be a number.
- `publish-verify` starts the PR poller at the end, so a pass merges without waiting for the next poll. `publish-fix` pushes, and CI then starts the poller as before.

**State writes stay serialised by a running mark.**

- When decide hands out a fix it sets `fixRunning: { sha, at }` in the PR's state. Verify already set `verifyRunning`.
- While either mark is younger than 3 hours (`runningTask`, `TASK_RUNNING_MS`), decide skips the PR at once (no carry-over, no timer note, no writes), and the review skips it too. So the run's publish job is the only writer of that PR's state until it reports back.
- `runPublishFix` now writes the state in every way out (pushed, no change, to the owner, usage limit), without `fixRunning`. `runPublishVerify` already cleared `verifyRunning` in every way out.
- A mark older than 3 hours counts as lost: the PR is handled again, and the verifier's existing lost-run counting applies.

Settings: `maxParallelPrTasks: 2` and `staleBaseCommits: 30`, in `.github/agents/config.yml` and as defaults in `config.mjs`.

## What was verified

- `npx vitest run tools/agents`: all pass. New tests:
  - `baseIsStale`: fresh, shared file, build files, too far behind, cut-off list;
  - `runningTask`;
  - `runDecide`: merging a behind PR whose files `main` did not touch, updating one far behind, two verifications at once and not a third, runs still out counting against the limit, a PR left alone while its run is out and taken up once it is lost, `maxParallelPrTasks: 1`, the fix's running mark;
  - `runPublishFix` takes the mark off in every way out;
  - the review waits while a run is out.
- `npm run typecheck`, `npm run lint`; `actionlint` on all agent workflows.
- On a throwaway branch (`on: push` to that branch only, deleted afterwards): one run uploaded a `pr-tasks` folder, and a second run's job, with only `actions: read`, downloaded it by `run-id` with the workflow token, took `fix-9.json` and walked a task list with `jq` as decide's start step does.
- Not run for real: no agent workflow was dispatched. The first live poll after the merge is the first real test of the dispatch, the cross-run artifact download (`actions/download-artifact` with `run-id`) and the `take` job.

## Known gaps

- **The rest of the state is not serialised.** The review and decide still read and write a PR's state the old way, and the Agent activity issue (budget and pause) is written by several workflows that already ran in parallel before this change. Only the per-PR status block is protected by the mark.
- **A dispatch that fails leaves a mark with no run behind it.** For example, GitHub refuses `gh workflow run` after decide marked the task. The PR then waits 3 hours before the run counts as lost. The decide run shows the failed step.
- **Late or lost publish runs.**
  - A publish job that runs after its mark was given up as lost can still write. As before for the verifier, a late verdict is stored only by the existing rules. A late fix publish refuses to push when the branch moved.
  - A publish job that fails before its write (a long GitHub outage) leaves the mark, and the PR waits up to 3 hours.
- **Merges are still one per poll, and wait for `main`'s CI on the new head.** That is about one merge per `main` CI run (27 minutes). The gain is that waiting PRs no longer restart their own CI each time, and that fixes and verifications no longer stop the poller.
- **A semantic break across files the PR does not share with `main`** (say, a function signature changed elsewhere) is caught only by `main`'s CI after the merge. The red-`main` handling then stops further merges.
