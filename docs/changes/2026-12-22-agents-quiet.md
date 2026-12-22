# Agents: fewer runs, fewer failure mails, fewer comments

The agent workflows started far more runs than they needed and mailed the owner about failures that were not theirs. An audit of the runs of 2026-12-12 to 2026-12-22 found five causes; this change fixes all five. The agents cannot change their own files (`.github/`, `tools/agents/`), so this is merged by hand.

## The spec

1. `agents-implement.yml` listened to `pull_request_target: closed`. Every PR closed since 2026-12-03 started a run that GitHub refused at startup ("workflow file issue"), about 10 failure mails a day. Remove the trigger. Where a merge or close should start the implementer, the PR poller's decide step starts it.
2. `agents-project.yml` started after every finished run of five agent workflows, and `agents-implement.yml` after every finished triage run, changed or not: about 700 board runs a day. Replace this with `gh workflow run` from the steps that changed labels, the board or the state. Keep the 15-minute board poll for cards the owner drags.
3. Runs failed on GitHub's `HTTP 503` and "No server is currently available" (11 runs in 10 days). Try such calls again with a growing wait.
4. A PR poll caught the error of each PR, wrote it in the summary and stayed green, so a broken poll was never seen. Make it fail at the end, after handling the other PRs.
5. Fewer bot comments: put "Merged: …" in the PR's status comment instead of a new comment, skip "Fixed in vX" on issues the agents opened themselves, and run the notifier's poll twice a day instead of every 30 minutes.

## How it works

- **Who starts whom.** `createGitHub` (`tools/agents/github.mjs`) records what a client changed: `changes()` gives `board` (labels added or removed, an issue opened, closed or reopened, a PR opened or merged) and `labelsAdded`. `startsImplement` is true when one of `agent:ready`, `agent:awaits-owner`, `agent:hold-merge` or `agent:merged` was added: an issue is ready, or an agent PR stopped counting against the limit of open agent PRs. Each poller writes `board=` and `implement=` to its step outputs (`setOutputs`), and the workflow runs `gh workflow run agents-project.yml` or `agents-implement.yml` only when they are `true`:
  - triage: a new `kick` job (Linux, `actions: write`, no checkout) after the triage job, so the workflow token never shares a machine with the triage agent;
  - implement: pick (now with `actions: write`; no agent runs there) and publish start the board sync;
  - PR poller: decide starts the board sync, and the implementer when `runDecide` returns `startImplement` (an agent PR merged, was closed, was parked for the owner, or the fixer gave up); publish-fix does the same when the fixer handed the PR to the owner;
  - notify starts the board sync after it released or closed an issue.
  The nightly agent starts nothing: the issues it opens wait for the triage and board polls, as before (triage never started on the bot's own issues).
- `agents-implement.yml` now starts only on its poll and `workflow_dispatch`. `agents-project.yml` only on its poll and `workflow_dispatch`.
- **Retries.** `withRetry` tries a call again after 2, 4 and 8 seconds when `isTransientGhError` says so: a 503 or "No server is currently available" for any call (GitHub refused it before doing anything), any other 5xx only for reads, since a `POST` that got a 502 may have posted its comment. Every `gh api` call of `createGitHub`, the job log download and the board's GraphQL calls (`project.mjs`; a mutation counts as a write) go through it.
- **A broken PR poll goes red.** `runDecide` counts the failures of the issue bookkeeping, of each agent PR and of each Dependabot PR (`failures`), and still handles the rest. The decide step writes `failed=<n>`. A last step in the decide job fails when it is not `0`, after the fix and verify tasks were uploaded and the board and implementer started. The fix and verify jobs still run: they use `always()` and the job's outputs, which GitHub keeps for a failed job (checked on a throwaway branch, see below).
- **Comments.**
  - A merge writes its reason in the PR's status comment (`**Agent PR status:** Merged: the verifier's checks passed on …`, or `Merged.` for a merge with no reason to give). GitHub's own merge event already tells everyone who watches the PR.
  - On an issue the bot opened (the nightly agent's), the issue gets no "Merged in #n, ships with the next release" note, and the notifier posts neither "Fixed in vX" nor "Fixed on main (no app change)". The labels, the status comment and closing the issue still happen. The "merged but not released after 26 hours" note is for the owner and stays.
  - The notifier's poll runs at 11:41 and 16:41 UTC, after the 12:00 and 17:00 Brussels releases in both winter and summer time. It still starts when CI finishes on `main`.
- `docs/agents.md` says when each poller starts, describes the retries and the red poll, and says where the merge reason is written.

## What was verified

- `npx vitest run tools/agents`: all tests pass (new tests in `github.test.ts` for the retry rule, the waits, a 503 read answered on the second try, a 502 comment not posted twice, "No server" posted again, `changes()` and `startsImplement`; in `pr.test.ts` for the failure count, a PR that throws while the next one still merges, `startImplement`, the merge reason in the status comment and no merge note on a bot-opened issue; in `notify.test.ts` for bot-opened issues released or closed without a comment).
- `npm run typecheck` and `npm run lint` pass. `actionlint` finds nothing in the six agent workflows.
- On a throwaway branch (`on: push` to that branch only, deleted afterwards) a job wrote an output and then failed in a later step. A job that `needs` it with `if: always() && needs.a.outputs.x != ''` ran and read the output. Decide's last step relies on this.
- Not run for real: no agent workflow was dispatched. The first live runs after the merge will show the `kick` job, the dispatches and the red decide run. Actions › Agents · project board should show `workflow_dispatch` runs instead of `workflow_run` ones.

## Known gaps

- An owner who closes an agent PR now waits for the next PR poll (15 minutes, often later) before the implementer is started, instead of right away. The closed-PR run never worked anyway.
- A poller that dies before it writes its outputs (for example a GitHub outage longer than the retries) starts nothing. The polls catch up.
- A 500, 502 or 504 on a write is still not retried: the call may have happened, and posting a comment twice is worse than a failed run.
- The project board's own run can still fail on a long outage; it is a poll and tries again 15 minutes later.
