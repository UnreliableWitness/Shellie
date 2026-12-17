# A verifier, a silent-merge timer and free slots for parked agent PRs

Spec: `docs/superpowers/specs/2026-12-17-agent-pr-verifier-design.md`. Operating notes: `docs/agents.md` ("The verifier"). The owner chose approach C (verifier plus timer) on 2026-12-17.

## Why

Nothing had merged since 2026-12-09. Three green, reviewed agent PRs (#494, #495, #496) were parked on `agent:awaits-owner` because the reviewer raised them to high risk. They filled the three slots of `maxOpenAgentPrs`, and the implementer picked nothing for eight days.

## How it works

- **Clearable and not.** `high risk`, size, and owner-only test files under `src/` can be cleared. Any other owner-only file stays the owner's, test-looking files under `scripts/` or `.claude/` included: such a PR never goes to the verifier and never merges on the timer.
- **The verifier.** The decide job hands out a verify task for a held PR whose head commit has green CI, a review with nothing blocking and only clearable reasons. The `verify` job (macOS, Claude token only, `persist-credentials: false`, no npm cache) checks out main, installs, then `verify.mjs run` copies main's skill, schema and app helper and detaches to the PR head. The agent (`.claude/skills/sdlc-verify/`) runs the checks, tests each held reason, starts the app and writes one answer file. It has no edit tool and cannot commit or push; it is told to change no tracked file, and nothing it writes leaves the machine except its answer file. `publish-verify` (Linux, App token) validates the file, stores the verdict under the verified commit and posts it.
- **Verdicts.** `pass` needs every held reason answered and passed, and the PR merges with the comment "Merged: the verifier's checks passed on `<commit>`.". `fail` goes to the fixer (unless the owner approved that commit) and switches the timer off for that PR for good. A finding that does not validate is dropped from a `fail`, and the `fail` stays. `unsure` parks the PR with a dated comment. A late valid `fail` replaces any other result for its commit.
- **Queue.** The verifier shares the PR workflow's queue with the review, the fixer and merges. While one verification runs (up to 100 minutes), nothing else in that workflow happens, and held PRs are verified one after another.
- **No judgement.** A timeout, crash or bad file is tried once more. After two such runs the result is "could not run", and the parking comment says so in its first line. A verification counts as one agent run in the daily budget. A result for a commit with no run mark and no stored result changes nothing.
- **Carrying over.** A verification carries over only the poller's own "update the branch with main": the poller records each head it asks GitHub to update (`updatedFrom`, the last 10), and every step back to the verified commit must start from one of them. The owner's own Update branch click, or any other commit, means a new verification. The carried copy keeps only the verdict, its time, the question, the not-run mark, the findings of a `fail` and the commit it came from.
- **The timer.** `silentMergeHours: 48` after the dated comment, only for an `unsure` result, a PR that never failed, and `full` mode. A comment, or a review with text, from a trusted person after the dated comment switches it off for that PR, and so does a commit on the branch by a person (not the bot, not GitHub's own merge of `main`). A review without text does not. `0` turns it off. A timer merge says "Merged: nobody objected for 48 hours." and quotes the verifier's open question.
- **Slots.** PRs labelled `agent:awaits-owner` or `agent:hold-merge` no longer count against `maxOpenAgentPrs` (3). `maxOpenAgentPrsTotal` (8) counts all. The Agent activity issue says "Not picking: N agent PRs are open, M wait for you"; it appears and clears one triage run late.
- **Switch.** `verifier: off | shadow | live` (code default `off`, `config.yml` says `shadow`). In shadow only the verdict comment appears. At the switch to live a stored pass merges on the first live poll, and a stored unsure gets its dated comment then, so the 48 hours start there.
- **State.** New fields in the PR status comment's hidden block: `verify`, `verifyAttempts`, `verifyRunning`, `timer`, `timerOff`, `updatedFrom`. Old state without them means "not verified, no timer, no carry".
- **Workflow.** `agents-pr.yml` gains the `verify_pr` output, the `verify-task` artifact and the jobs `verify` and `publish-verify`. The verify job also fetches `refs/pull/<n>/head` (number from the decide job's output) because `verify.mjs` checks the PR head out by sha without fetching. It runs `npm ci` on main's checkout only: a verifiable PR cannot change `package.json` or `package-lock.json`.

## What was verified

- Unit tests under `tools/agents/` for every row of the decision tables: clearable and always-owner reasons, a failed verification never merging on the timer, an owner comment stopping the timer, an update with `main` keeping the result and the clock, the slot rule, answer validation, publish.
- Task 0's spike: `tools/agents/verify-app.mjs` ran on a GitHub `macos-latest` runner from a throwaway branch (workflow run 50078917020, 2026-12-17) and printed `{"started":true,"errors":[],"evals":[{"expr":"document.title","value":"Shellie"}]}`. Its final version (it now skips the splash window and DevTools targets, validates its arguments, reports a page that closes, and counts an error thrown in an IPC handler) ran there again with the same output (run 50088766067).
- The workflow parses as YAML. `action-validator` and `actionlint` were not available, so the file was not linted further.

## Known gaps

- Nothing has run for real: no verifier run, no verdict comment, no timer merge. The first shadow verdicts are the first real test. Read them, then change `verifier` to `live` (a one-line change).
- The verifier's machine runs the PR's code and writes its own verdict, so a hostile change could forge a `pass`. This is the same trust as the fixer's machine. The read-only reviewer has read the diff first.
- Windows is not checked. CI's Windows jobs are the only cover.
- A verification that could not run twice is stored as "could not run" and may still merge on the timer.
- The "Not picking" line on the Agent activity issue is one triage run late.
- The verify job runs the PR head with `node_modules` installed from `main`. A branch parked for long can run with newer dependencies than its own lock file.
- A forged usage-limit claim from the verify machine pauses the agents for an hour without counting an attempt. The fixer has the same weakness.
- The review (not the verification) still carries over any commit shaped like GitHub's merge of `main`.

## Open before `verifier: live`

The last review of this change left three points. None can merge anything in `shadow`. Close them before the switch.

- **A forged merge of `main` can still carry a `pass`.** A verification carries over a merge-shaped commit whose first parent is a head the poller asked GitHub to update. The fixer's machine runs PR code, and it could push such a commit itself after the poller's update, with any content. If CI is green on it, the PR merges as "verified". Fix: forget the recorded heads (`updatedFrom`) when a fix task is handed out, and check that the merge's second parent is on `main`.
- **A person's commit made before the dated comment is not remembered.** The timer is switched off when a person's commit is the head while a timer exists. If the first `unsure` arrives on a person's commit, one dated "Merges by itself on" comment is posted and the next poll switches the timer off, without correcting that comment. If the person's commit was the head only before any timer existed, nothing is recorded, and a later bot commit can start a timer. Fix: give the decision the head's author, so no date is promised and the timer is off from the start.
- **Read the first shadow verdicts.** Nothing has run for real.
