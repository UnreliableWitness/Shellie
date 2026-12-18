# Agent PRs that wait for the owner: a verifier, a silent-merge timer, and free slots

Date: 2026-12-17. Status: design, waiting for the owner's approval.

## Why

On 2026-12-17 the issue queue had 18 triaged issues and nothing had merged since 2026-12-09. The cause: three agent PRs (#494, #495, #496) were green and reviewed with no blocking findings, but the reviewer had raised each to high risk, so the poller parked them on `agent:awaits-owner`. They filled the three slots of `maxOpenAgentPrs`, and the implementer picked nothing new for eight days.

The owner's wish, in their words: "automate this as much as possible". The owner should stop being the gate for held agent PRs, and the queue should never stall behind them.

## Goals

1. A held agent PR gets a real check by an agent that can run things, and merges by itself when that check passes.
2. A held PR that the check could not clear merges by itself after a waiting time when the owner stays silent.
3. PRs that wait for the owner do not stop the implementer from picking new issues.
4. Every automatic merge says on the PR why it merged (verified, or the waiting time ran out), so the history can be read afterwards.

## Non-goals

- Dependabot PRs. Major updates and GitHub Actions bumps keep waiting for the owner as today.
- Changing triage, the implementer, the reviewer or the fixer, beyond the fixer receiving the verifier's findings.
- Checking Windows-only behaviour. The verifier runs on macOS; CI's Windows tests and installer build stay the only cover there.
- A notification channel beyond the PR comment that exists today.

## Anti-goals

- A PR whose verification **failed** must never merge on the timer.
- Nothing may merge past red CI, a red `main`, `agent:hold-merge`, `agent:stop`, the owner's Request changes, or a path the publish checks deny (the agents' own files, workflows, release, signing).
- The verifier must not become a second writer: it changes no code and pushes nothing.
- The job that runs the PR's code must never hold a GitHub write token (the existing rule for the implementer and fixer).

## Approaches considered

- **A. Verifier agent.** A new job runs the tests, builds and starts the app, and tests the reasons the PR was held for. Pass counts as the approval for that commit. One extra run per held PR; cannot check Windows.
- **B. Timer only.** A held, green PR with no blocking findings merges after a waiting time unless the owner objects. No runs, small change, but nothing checks what the reviewer could not.
- **C. A and B together.** The verifier clears what it can; what it leaves merges on the timer.

**The owner chose C** (2026-12-17), knowing that it lets an unverified risky change ship when they stay silent. Claude had recommended A.

## How it works

### 1. What can be cleared automatically, and what stays the owner's

Today `decidePr` (`tools/agents/pr-decide.mjs`) collects three kinds of owner-only reasons: `high risk` (the `risk:` label is not `low`), size (more than `autoMergeMaxLines`), and each owner-only file touched.

New split (Claude's call, stated to the owner on 2026-12-17 and not objected to):

- **Clearable** by the verifier or the timer: `high risk`, size, and owner-only files that are test files only (`*.test.ts`, `*.test.tsx`, `*.test.mjs`, and files under a `test-helpers/` folder). #496's `src/main/secrets/RunHub.test.ts` is the example.
- **The owner's, always**: any non-test file in the owner-only list (dependencies, the updater, secrets, cost, migrations, `forge.config.mts`, `.claude/`, `scripts/`, `.npmrc`, `.mcp.json`, the vite and vitest configs, `CLAUDE.md`). Neither the verifier nor the timer applies. The PR waits for an Approve as today.

A PR with at least one always-owner reason is not sent to the verifier at all (it would wait for the owner anyway).

### 2. The verifier

**When.** The decide job returns a new action `verify` when all of these hold for the head commit: CI green, the agent review is in with no blocking findings, no hold or stop label, no Request changes, the only reasons left are clearable ones, and there is no verification result for this commit yet. One verification per poll, like one review per poll. It counts as one agent run in `maxAgentRunsPerDay`; when the budget is used up or the agents are paused, it waits.

**Where.** New jobs in `agents-pr.yml`, shaped like `fix` and `publish-fix`:

- `verify`: `macos-latest`, only the Claude token, no GitHub token. It checks out the PR head, runs `npm ci`, then runs Claude Code with a new skill `sdlc-verify` under `.claude/skills/`, beside the other `sdlc-*` skills (a path the publish checks deny to agent PRs). Model Opus, `maxTurns.verify: 80`, job timeout 100 minutes.
- `publish-verify`: `ubuntu-latest`, the app's token. It reads the result file, validates its shape (as `review-io.mjs` does for the reviewer), posts one PR comment with the verdict, and stores the result in the PR's status comment state.

**What the agent is given.** The issue's spec from triage, the diff, the reviewer's text including its "Risk raised to high" reason and its "I could not run …" statements, and the list of reasons the PR is held for.

**What it must do.**

1. Run `npm test`, `npm run typecheck`, `npm run lint`.
2. For each held reason, work out what could go wrong and test that for real. For reviewer-raised risk this means exercising the changed behaviour: writing throwaway scripts or tests against the changed modules, and starting the app when the change is reachable from the UI or from app start-up.
3. Run the app: `SHELLIE_USER_DATA=<temp dir> npm start` with a remote-debugging port and the mock keychain, drive it over CDP, and at minimum confirm it starts with no error in the main or renderer console. Earlier sessions did this on a developer Mac (see the dev-app notes in `docs/changes/`); **whether it works on a GitHub macOS runner is unproven and is the first thing the builder must spike.** If the app cannot be run on the runner, the verifier still does steps 1 and 2 and answers `unsure` for any reason that needs the running app.
4. Change no tracked file. The publish job ignores the working tree; only the result file leaves the machine.

**What it returns.** A JSON file:

```json
{
  "verdict": "pass | fail | unsure",
  "summary": "plain words, a few sentences",
  "reasons": [
    { "reason": "high risk", "verdict": "pass", "checked": "what was run and what was seen" }
  ],
  "findings": [
    { "file": "src/…", "line": 12, "severity": "important", "text": "what is wrong and how it was shown" }
  ],
  "question": "for unsure: the one thing the owner should look at"
}
```

`pass` only when every reason is `pass`. `fail` needs at least one finding.

**A run that produced no judgement** (Claude's calls):

- A usage limit pauses the agents and the verification is tried again after the pause, as the fixer does. It does not count as an attempt.
- A timeout, a crash or a result file that does not validate is tried once more on a later poll: at most 2 attempts per commit. After the second, the result is `unsure` with the fixed question "The verification could not run; nothing was checked", and the parking comment says so in its first line. It is eligible for the timer (this is approach B for that PR, which choosing C accepts).
- A `fail` without valid findings is stored as `fail`: it cannot go to the fixer, so the PR waits for the owner, and the timer does not apply.

**What happens next.**

| Verdict | The poller does |
|---|---|
| `pass` | Treats the clearable reasons as cleared for this commit and goes on to the normal merge path (update the branch when behind, wait for a green `main`, squash merge). The merge reason is `verified`. |
| `fail` | Sends the findings to the fixer like review findings (they use a fix round). The new commit gets a review and a new verification. From then on the timer is off for this PR for good: a later `pass` still merges it, a later `unsure` waits for the owner's Approve. (Claude's call: once a real defect was shown, silence is not enough.) |
| `unsure` | Sets `agent:awaits-owner` with a comment that carries the verifier's question and the date the timer will merge it (section 3). |

**Carrying a result over an update with `main`.** GitHub's update-branch makes a new head commit, and today that re-runs CI and the review. A verification is expensive, so a `pass` or `unsure` carries over to a head commit that is a conflict-free merge of `main` made by the poller's own update-branch action (the poller records the commit it updated from and the commit that came out). CI and the review still run on the new commit. Any other new commit (a fix, the owner's push) needs a new verification. (Claude's call.)

**Trust.** The verify job runs the PR's code and then writes its own verdict, so a hostile change could in theory write "pass". This is the same trust the pipeline already places in the fixer's machine, and the read-only reviewer has already read the diff before the verifier runs. Accepted as a known gap; it goes in the change note.

### 3. The silent-merge timer

A PR on `agent:awaits-owner` merges by itself when all of these hold:

- its only reasons are clearable ones (section 1);
- the verifier's result for the head commit (or carried over to it) is `unsure`, and no verification of any commit of this PR ever returned `fail`;
- `silentMergeHours` (config, default **48**) have passed since the poller posted the parking comment that names the merge date. The clock always starts at that comment, never earlier;
- the owner has done nothing on the PR since then: no comment, no review, no push. Any of those ends the timer for good on this PR. "The owner" here means any trusted person, the same set whose comments the fixer acts on. Ending the timer does not end verified merges: a comment still goes to the fixer, the new commit is reviewed and verified, and a `pass` merges it. Only Request changes holds a PR until an Approve, as today. (Claude's calls.)
- the usual merge conditions: CI green, review not blocking, `main` green, no hold or stop label, `full` mode.

The clock belongs to the PR, not to a commit: an update with `main` does not restart it; a fix commit does.

The parking comment says the date and how to stop it: "Merges by itself on 19 December 14:00 UTC unless you comment, Request changes or add `agent:hold-merge`." The merge reason is `owner silent for 48 h`, and the merge adds a comment naming the verifier's open question, so the release can be traced back to it.

`silentMergeHours: 0` turns the timer off.

### 4. Slots

`pick` counts open agent PRs against `maxOpenAgentPrs` (3). New rule: a PR labelled `agent:awaits-owner` or `agent:hold-merge` does not count. A second limit, `maxOpenAgentPrsTotal` (default **8**), counts every open agent PR, so held PRs cannot pile up without end. When the total limit is what stops the implementer, the Agent activity issue says so in plain words ("Not picking: 8 agent PRs are open, 6 wait for you").

### 5. Switching it on

A config value `verifier: off | shadow | live` in `.github/agents/config.yml`, starting at `shadow`:

- `shadow`: the verifier runs and posts its verdict; nothing merges because of it and the timer does not run. The owner compares a few verdicts with their own reading.
- `live`: as described above.

The slot rule (section 4) has no switch; it applies at once.

**Going from `shadow` to `live`.** Results stored in shadow are kept. A stored `pass` for the current head merges on the first live poll. A stored `unsure` gets its parking comment with the merge date on the first live poll, and the clock starts there, so nothing merges on the timer without 48 hours of dated warning. (Claude's call.)

### 6. Labels, state, docs

- No new label is required. The PR's status comment line changes to say where it is: "being verified", "verified, merging", "waiting for the owner: merges on <date>", "waiting for the owner (touches package.json)".
- The hidden state block of the PR's status comment gains the verification results per commit, the carried-over commits, when the clock started, and whether the owner stopped it. The builder picks the field names.
- `docs/agents.md` is updated (stage 3, limits, modes), and the change gets its note in `docs/changes/`.
- The project board's "Waiting for you" column keeps its meaning.

## Constraints

- The agents run on the owner's Claude subscription only: no API key, no paid infrastructure. Limits are runs and turns.
- The pipeline's own files (`.github/`, `tools/agents/`) cannot be changed by the agents; this change is built and merged by hand in a session.
- Decision logic stays in pure functions with unit tests (`pr-decide.mjs`, `pick.mjs`), as today.
- Existing PRs' stored state has no verification fields; the code must treat that as "not verified yet".

## Left to the builder

- Job wiring in `agents-pr.yml`, the prompt's wording, field names, how the poller recognises its own update-branch commit.
- How the verifier starts and drives the app on the runner, after the spike.
- Test layout.

## How we will know it works

- Unit tests for every row of the decision tables above, including: a failed verification never merges on the timer; an always-owner file never reaches the verifier; an owner comment stops the timer; an update with `main` keeps the result and the clock.
- In `shadow`, the next held PRs get a verdict comment within one poll of going green.
- After `live`: no agent PR sits on `agent:awaits-owner` longer than `silentMergeHours` unless it touches an always-owner file or the owner stepped in, and the implementer keeps picking while PRs wait.
