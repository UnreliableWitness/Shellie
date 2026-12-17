# A verifier, a silent-merge timer and free slots for parked agent PRs

Spec: `docs/superpowers/specs/2026-12-17-agent-pr-verifier-design.md`. Operating notes: `docs/agents.md` ("The verifier"). The owner chose approach C (verifier plus timer) on 2026-12-17.

## Why

Nothing had merged since 2026-12-09. Three green, reviewed agent PRs (#494, #495, #496) were parked on `agent:awaits-owner` because the reviewer raised them to high risk. They filled the three slots of `maxOpenAgentPrs`, and the implementer picked nothing for eight days.

## How it works

- **Clearable and not.** `high risk`, size, and owner-only test files can be cleared. Any other owner-only file stays the owner's: such a PR never goes to the verifier and never merges on the timer.
- **The verifier.** The decide job hands out a verify task for a held PR whose head commit has green CI, a review with nothing blocking and only clearable reasons. The `verify` job (macOS, Claude token only, `persist-credentials: false`, no npm cache) checks out main, installs, then `verify.mjs run` copies main's skill, schema and app helper and detaches to the PR head. The agent (`.claude/skills/sdlc-verify/`) runs the checks, tests each held reason, starts the app and writes one answer file. It cannot edit files or commit. `publish-verify` (Linux, App token) validates the file, stores the verdict under the verified commit and posts it.
- **Verdicts.** `pass` needs every held reason answered and passed, and the PR merges with the reason "verified". `fail` goes to the fixer and switches the timer off for that PR for good. `unsure` parks the PR with a dated comment.
- **No judgement.** A timeout, crash or bad file is tried once more. After two such runs the result is "could not run". A verification counts as one agent run in the daily budget.
- **Carrying over.** A `pass` or `unsure` survives the poller's own update-branch merge of `main`. Any other new commit is verified again.
- **The timer.** `silentMergeHours: 48` after the dated comment, only for an `unsure` result and a PR that never failed. A trusted person's comment, review or commit switches it off for that PR. `0` turns it off.
- **Slots.** PRs labelled `agent:awaits-owner` or `agent:hold-merge` no longer count against `maxOpenAgentPrs` (3). `maxOpenAgentPrsTotal` (8) counts all. The Agent activity issue says "Not picking: N agent PRs are open, M wait for you"; it appears and clears one triage run late.
- **Switch.** `verifier: off | shadow | live` (code default `off`, `config.yml` says `shadow`). In shadow only the verdict comment appears. At the switch to live a stored pass merges on the first live poll, and a stored unsure gets its dated comment then, so the 48 hours start there.
- **State.** New fields in the PR status comment's hidden block: `verify`, `verifyAttempts`, `verifyRunning`, `timer`, `timerOff`. Old state without them means "not verified, no timer".
- **Workflow.** `agents-pr.yml` gains the `verify_pr` output, the `verify-task` artifact and the jobs `verify` and `publish-verify`. The verify job also fetches `refs/pull/<n>/head` (number from the decide job's output) because `verify.mjs` checks the PR head out by sha without fetching. It runs `npm ci` on main's checkout only: a verifiable PR cannot change `package.json` or `package-lock.json`.

## What was verified

- Unit tests under `tools/agents/` for every row of the decision tables: clearable and always-owner reasons, a failed verification never merging on the timer, an owner comment stopping the timer, an update with `main` keeping the result and the clock, the slot rule, answer validation, publish.
- Task 0's spike: `tools/agents/verify-app.mjs` ran on a GitHub `macos-latest` runner from a throwaway branch (workflow run 50078917020, 2026-12-17) and printed `{"started":true,"errors":[],"evals":[{"expr":"document.title","value":"Shellie"}]}`. After that run the helper was changed: it skips the splash window and DevTools targets, validates its arguments and reports a page that closes. That later version has only run on a developer Mac.
- The workflow parses as YAML. `action-validator` and `actionlint` were not available, so the file was not linted further.

## Known gaps

- Nothing has run for real: no verifier run, no verdict comment, no timer merge. The first shadow verdicts are the first real test. Read them, then change `verifier` to `live` (a one-line change).
- The verifier's machine runs the PR's code and writes its own verdict, so a hostile change could forge a `pass`. This is the same trust as the fixer's machine. The read-only reviewer has read the diff first.
- Windows is not checked. CI's Windows jobs are the only cover.
- A verification that could not run twice is stored as "could not run" and may still merge on the timer.
- The "Not picking" line on the Agent activity issue is one triage run late.
