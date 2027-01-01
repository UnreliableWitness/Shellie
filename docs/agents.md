# Shellie's agents

Agents triage GitHub issues, implement them as pull requests and review those PRs; later stages fix review findings, merge and announce the fixes. Design: `docs/superpowers/specs/2026-10-26-agentic-sdlc-design.md`.

| Poller | Workflow | Every 15 min it… |
|---|---|---|
| Triage (stage 1) | `agents-triage.yml` | reads new issues and either asks the reporter questions or posts a fix spec |
| Implement (stage 2) | `agents-implement.yml` | takes one `agent:ready` issue (bugs first) and opens a PR with the fix |
| PR (stages 2-3) | `agents-pr.yml`, `agents-pr-task.yml` | reviews each new commit of an agent PR; then fixes red CI, review findings, your comments and conflicts; tests a parked PR with the verifier (fix and verify runs in `agents-pr-task.yml`, two at a time); merges in `full` mode |
| Notify (stage 3) | `agents-notify.yml` | after CI on `main`, and twice a day (11:41 and 16:41 UTC): tells the reporter which release has the fix |
| Weekly | `agents-weekly.yml` | once a week (Sunday 00:17 UTC): looks back at how the agents' own work ended and proposes rules to learn; looks for what gets slower, what is not used, flaky tests and weaknesses ([below](#the-weekly-agent)) |
| Nightly | `agents-nightly.yml` | once a night (03:27 UTC): files issues for problems in App Insights telemetry and for simpler code in the day's merges ([below](#the-nightly-agent)) |

`codex-weekly.yml` is no agent: each Monday (05:00 UTC) it lets the newest Codex try to get out of the closed run Shellie's bots get, against a stand-in for the model. When it gets out, one issue is opened. CI does the same with a pinned version (`codex limits`).

They run on the owner's **Claude subscription**, never on an API key, and only on free GitHub runners. Nothing they do costs money beyond the subscription.

## One-time setup (owner)

1. **GitHub App** `shellie-agents` (Settings › Developer settings › GitHub Apps › New):
   - no webhook; repository permissions: Contents, Issues, Pull requests: read & write; Checks, Actions: read.
   - Install it on `UnreliableWitness/Shellie` only.
   - Repo variable `AGENTS_APP_ID` (the App ID) and repo secret `AGENTS_APP_PRIVATE_KEY` (a generated private key, the whole `.pem`).
   - If the app's slug is not `shellie-agents`, set `botLogin: <slug>[bot]` in `.github/agents/config.yml`.
2. **Claude subscription token**: on your Mac, signed in to the plan you use, run `claude setup-token` and save the token as repo secret `CLAUDE_CODE_OAUTH_TOKEN`. It lasts a year: put a reminder in your calendar to renew it.
   - In claude.ai settings, make sure **extra usage is off**. Then running into the plan's limits pauses the agents instead of charging.
   - **Never add an `ANTHROPIC_API_KEY` secret.** Claude Code would prefer it and bill it; the scripts refuse to run when it is set.
3. Repo variable **`AGENTS_MODE=shadow`** to start.

4. **Project token** (for the board, optional): a classic personal access token (https://github.com/settings/tokens/new) with only the scopes **`project`** and **`public_repo`**, saved as repo secret `AGENTS_PROJECT_TOKEN` (`gh secret set AGENTS_PROJECT_TOKEN -R UnreliableWitness/Shellie` in a terminal, not in a chat). A GitHub App cannot change a personal account's projects, so the board sync uses this token; it is used only in the sync and in the implementer's pick (to read the Ready order), never where an agent runs. Draft cards become issues in the token owner's name. Without it, the board is not synced and the implementer keeps its own order.

5. **Azure login for the nightly agent's telemetry** (optional; without it the health pass is skipped). On your Mac, logged in with `az login`:
   ```sh
   app=$(az ad app create --display-name shellie-nightly-telemetry --query appId -o tsv)
   az ad sp create --id "$app"
   # This repo's OIDC subjects carry owner and repo ids (repo:UnreliableWitness@1764189/Shellie@1418599084:...), not just the names.
   sub=$(gh api repos/UnreliableWitness/Shellie/actions/oidc/customization/sub -q .sub_claim_prefix)
   az ad app federated-credential create --id "$app" --parameters "{\"name\":\"agents-nightly-main\",\"issuer\":\"https://token.actions.githubusercontent.com\",\"subject\":\"${sub}:ref:refs/heads/main\",\"audiences\":[\"api://AzureADTokenExchange\"]}"
   az role assignment create --assignee "$app" --role "Monitoring Reader" --scope "$(az group show -n shellie-telemetry --query id -o tsv)"
   gh variable set AZURE_HEALTH_CLIENT_ID -R UnreliableWitness/Shellie --body "$app"
   gh variable set AZURE_HEALTH_TENANT_ID -R UnreliableWitness/Shellie --body "$(az account show --query tenantId -o tsv)"
   ```
   Done on 2026-11-11 (app `shellie-nightly-telemetry`). The role is on the resource group, so it covers `shellie-app` and its `shellie-logs` workspace. It can only read telemetry; there is no secret, GitHub's OIDC token is exchanged at each run.

Branch protection on `main` comes in a later stage; its steps will be listed here.

## Modes (`AGENTS_MODE` repo variable)

| Mode | What happens |
|---|---|
| unset or `off` | Nothing. The workflow does not even start a runner. This is the kill switch. |
| `shadow` | The agent triages, but nothing is written to issues; decisions go to the run's summary (Actions › Agents · triage › a run). An unchanged issue is looked at once. |
| `triage` | Live: questions, status comments and labels on issues. |
| `implement` | Triage, implementer, reviewer, fixer and notifier. **Nothing merges by itself**: a PR that is green and reviewed gets `agent:awaits-owner` and a comment, and you merge it. The verifier still runs, but the silent-merge timer does not. |
| `full` | Everything, and the agents merge a PR themselves when it meets the merge rule below. |

Run a poller by hand: Actions › Agents · triage (or · implement, · PR, · notify) › Run workflow.

**When they run.** The 15-minute schedules are only a safety net: GitHub starts scheduled runs late, or not at all, under load (20-40 minutes apart was seen). Each poller also starts as soon as something happens:

| Poller | Starts on |
|---|---|
| Triage | an issue opened, reopened or labelled, a comment on an issue (not the agents' own) |
| Implement | started by triage when an issue became `agent:ready`, and by the PR poller when an agent PR merged, closed or was parked for you (a slot may be free) |
| PR | CI finished on any branch (a new or fixed agent PR, or `main`); a review or comment on a PR (not the agents' own) |
| Notify | CI finished on `main` |
| Project board | started by triage, implement, the PR poller and notify when they changed an issue's labels or state, or an agent PR's labels |
| Nightly, Weekly | only their schedule (and Run workflow) |

The scripts ignore whatever does not concern them, so an extra start costs a minute of free runner time and no Claude usage. The pollers start each other with `gh workflow run` only after a change the other one acts on, not on every finished run (until 2026-12-22 every finished triage run started the implementer and every agent run started the board sync, about 700 board runs a day). A GitHub call that fails with a 503 or "No server is currently available" is tried again after 2, 4 and 8 seconds; other 5xx answers only for reads, since a write may have happened. A PR poll that could not handle a PR still handles the others, then ends red. Every agent job checks out `main`, whatever the event, so a PR's own code never runs with the App token.

## Labels

| Label | Meaning |
|---|---|
| `agent:awaiting-approval` | Reporter is not in `.github/agents/trusted.yml`; nothing happens until you add `agent:go`. |
| `agent:go` | Your go-ahead, used once: the agents remove it as they act on it. On an untrusted reporter's issue it approves the reporter (it becomes `agent:approved`). On a `needs-owner` issue it sends it to implementation as triaged, with a fresh count of attempts. Add it again whenever you want another go. |
| `agent:approved` | Set by the agents from your `agent:go`: this untrusted reporter's issue may be worked on. Their later comments are still not read. |
| `agent:needs-info` | Questions asked; triaged again when the reporter answers. Reminder after 14 days, closed after 21. |
| `agent:ready` | A fix spec is in the status comment. |
| `agent:needs-owner` | The agent needs your decision; the status comment says what. Comment to have it triaged again. |
| `agent:stop` | Agents leave this issue alone for good. |
| `kind:*`, `risk:*` | Triage's call. A low-risk feature merges by the normal rule. A high-risk change merges when you approve it, when the verifier passes it, or after 48 hours without a word from you when the verifier was unsure; changes to owner-only files wait for you. |
| `source:health`, `source:performance`, `source:product` | Opened by the nightly or weekly agent from app telemetry: a problem, something that gets slower, or an idea from how the app is used. Triage writes the spec and asks you; only `agent:go` has it built ([why](#trust)). |
| `source:simplify`, `source:gardener` | Opened by the nightly or weekly agent from the repository itself: its review of the day's merges, or a flaky test or known gap. Built without asking you. |
| `agent:learned` | A pull request with rules the agents want to learn. Only you merge it. |

The agents keep one **status comment** per issue that they edit in place. Its hidden `<!-- shellie-agent … -->` block is their memory; it is trusted only in comments by the app.

They leave alone any issue that is assigned to someone, or that has a branch `issues/<n>-…` or an open PR mentioning `#<n>` not made by the app. So picking up an issue yourself is enough to keep them off it.

## How an issue becomes a PR

1. **Pick** (a small Linux job with the app's token): the oldest `agent:ready` issue, bugs before chores before features, while fewer than 3 agent PRs are open (`maxOpenAgentPrs`). A PR that waits for you (`agent:awaits-owner` or `agent:hold-merge`) does not count against that limit, so parked PRs do not stop new work. A second limit, `maxOpenAgentPrsTotal` (8), counts every open agent PR, parked ones too. When that limit is what stops the pick, the Agent activity issue says so: "Not picking: 8 agent PRs are open, 6 wait for you". That line appears and clears one triage run late, because triage renders that issue's body. After publishing a PR it starts the next implementation at once, so up to 3 issues are worked on side by side. It adds `claude-working` (the lock) and notes the attempt in the status comment.
2. **Implement** (a macOS job with only your Claude token, no GitHub token): Claude Code (Opus) writes a failing test, the fix, a change note in `docs/changes/`, runs `npm test`, typecheck and lint, and commits on `agent/issues/<n>-<slug>`. The job packs the branch into a git bundle.
3. **Publish** (a fresh Linux job with the app's token): checks the bundle itself: one branch, starting from the `main` commit pick saw, at most 50 commits, no change to the agents' own files, workflows, or the scripts that build, sign and release the app. Then it pushes and opens the PR (`Fixes #n`, labels `agent-pr`, `kind:*`, `risk:*`). Touching owner-only files (dependencies, the updater, secrets, cost, migrations), more than 400 changed lines, or failing checks make it `risk:high` and are listed in the PR under "Agent checks".

The agent runs code (tests), so it never shares a machine with a GitHub write token; publish trusts nothing it hands over.

If no PR comes out, the lock is released and the issue is tried again after an hour; after 2 attempts, or when the agent says it is blocked, the issue goes to `agent:needs-owner` with the reason. A lock left by a job that died is released after 3 hours.

**Review:** for each new head commit of an agent PR, a fresh Claude Code (Opus, read-only, it never saw the implementer's reasoning) reviews the diff against triage's spec and posts a comment review with findings on the lines. The app cannot approve its own PR, so the verdict ("changes needed" or "no blocking findings") is in the review text and the PR's status comment. A review can raise the risk to high on the PR and the issue.

**What you do in this stage:** read the PR and the review, then merge, push your own fixes to the branch, or close it. To stop the agents on an issue: `agent:stop`. Closing an agent PR without merging leaves `agent:pr-open` on the issue, so it is not picked again until stage 3 handles that (remove the label and set `agent:ready` by hand to retry).

## After the PR is open (stage 3)

Every 15 minutes, after the review, the PR poller looks at each agent PR and does one of these:

- **Waits** while CI runs or the review of the newest commit is not in yet.
- **Re-runs** a red CI's failed jobs once per commit before anything else (no Claude, so a flaky test costs no fix round). The decide job uses the workflow's own token for this.
- **Fixes**: when CI is red, the review found something critical or important, you commented on the PR (you or another trusted person), or the PR conflicts with `main`. A fix runs like the implementer: a macOS job with only the Claude token (Sonnet) gets the review findings, the end of the failing CI log and your comments, commits on the PR branch, and a fresh job checks the commits (they must build on the PR head: no history rewrite, no protected paths) and pushes them. Then CI and the reviewer run again. After 3 fix rounds it stops: `agent:hold-merge` on the PR, `agent:needs-owner` on the issue.
- **Updates the branch** with `main` (GitHub's update-branch, no agent; CI and the review then run again on the new commit) only when the PR could otherwise merge and `main` changed something its green CI run did not see that likely matters: a file the PR changes too, a build, lint or test file (`package.json`, `package-lock.json`, `tsconfig*.json`, the vite, vitest and forge configs, `.npmrc`, `.nvmrc`, the oxlint and oxfmt configs, `scripts/`, the test setup, `ci.yml`), or more than 30 commits (`staleBaseCommits`). Otherwise it merges on the CI run it has; branch protection does not ask for an up-to-date branch, and `main`'s own CI after the merge is the net (a red `main` stops all merges). Until 2026-12-22 every merge to `main` updated every waiting PR, so each one started its half-hour CI again.
- **Verifies** a PR that is held only for reasons the verifier can clear (see below). The newest commit needs green CI and a review with nothing blocking, and no hold, stop or Request changes. A verifier agent (Opus, macOS, Claude token only, no GitHub token) runs the tests, tries what the PR was held for, and starts the app. It answers `pass`, `fail` or `unsure`, and the poller posts that on the PR. It counts as one agent run in the daily budget, the same counter as the fixer. See [the verifier](#the-verifier).
- **Fix and verify runs go two at a time** (`maxParallelPrTasks`), one per PR, in their own workflow `agents-pr-task.yml` (Actions › Agents · PR task), outside the poller's queue: while they run, the poller goes on merging and deciding for the other PRs. Decide hands each one out as a task file and starts the run with `gh workflow run`. While a run is out, the PR's status block carries `fixRunning` or `verifyRunning`, and the poller and the review leave that PR alone, so only the run's publish job writes its state; the publish job takes the mark off. The mark is written last, once the run count is stored. A run that never started (none with its title 20 minutes later) or that ended without taking the mark off is handed out again on the next poll, without counting it, up to three times per commit. Any other run that has not reported back after 3 hours counts as lost. The task runs keep their usage-limit pause in their own block (`pr-task`) of the Agent activity issue. Until 2026-12-22 one fix and one verification ran per poll, inside the poller's queue, so nothing else happened while they ran.
- **Merges** (only in `full` mode), squash, when all of these hold for the newest commit: the three CI checks are green (`test (macos-latest)`, `test (windows-latest)`, `windows-installer`), the agent review found nothing blocking, `main`'s last CI run is green, no `agent:hold-merge` or `agent:stop`, and one of these is true:
  - it is a low-risk change (bug, chore or feature, since 2026-10-26) of at most 400 changed lines touching no owner-only file;
  - **you approved it** (an Approve review on that commit);
  - **the verifier passed it** for that commit (or for the commit it was carried over from), and everything it was held for can be cleared by the verifier;
  - **the waiting time ran out** (see below).
  One merge per poll. Every merge says why in the PR's status comment (edited in place, no new comment): "Merged: the verifier's checks passed on `<commit>`." or "Merged: nobody objected for 48 hours. The verifier's open question was: …".
- **Asks you** otherwise (`agent:awaits-owner` and one comment per commit and set of reasons saying why: high risk, size, an owner-only file, your Request changes, or `implement` mode). While `main`'s CI is red or still running, a PR that could merge just waits.

**What you can do on an agent PR:** comment (the fixer acts on it), **Request changes** (the text goes to the fixer, and nothing merges until your latest review is an Approve), **Approve** (lets the agents merge in `full` mode what only you may merge; never past a red `main` or `agent:hold-merge`), push commits yourself, or close it. When the fixer has given up (`agent:hold-merge`), taking that label off lets it start over with 3 new rounds. A fix that changed nothing is retried after an hour, not on the next poll.

**What the verifier or the timer can clear, and what stays yours.** They clear `high risk` and size. They also clear owner-only files that are test files under `src/` (`*.test.ts`, `*.test.tsx`, `*.test.mjs`, and files under a `test-helpers/` folder). A test-looking file anywhere else, such as under `scripts/` or `.claude/`, counts as any other owner-only file. Any other owner-only file is yours, always: the PR is never sent to the verifier, the timer does not apply, and it waits for your Approve.

Owner-only files, which never merge without your approval (test files under `src/` excepted, as above): dependencies (`package.json`, `package-lock.json`), the updater, secrets, cost, migrations, `forge.config.mts`, `.claude/`, `scripts/`, `.npmrc`, `.mcp.json`, the vite, vitest, oxlint and oxfmt configs, and `CLAUDE.md` (agents write change notes to `docs/changes/` instead). A few files that npm and vite would pick up by their name are on the list too, though they do not exist today.

Files an agent may never change (its pull request is refused and the issue goes to you): `.github/workflows/`, `.github/agents/`, `.github/CODEOWNERS`, `.claude/skills/sdlc-*`, `tools/agents/`, `tools/release/`, `tools/ci/`, `tools/forge/`, `tools/windows-sign/`, `assets/entitlements.mac.plist` and any `node_modules` folder. Both lists are in `tools/agents/publish-checks.mjs`. The rule behind them: a script that runs in a job with a secret, a signing login or a write token is yours to change. `tools/agents/protected-files.test.ts` follows every such job to the scripts and configs it runs and fails when one is on neither list, or when `.github/CODEOWNERS` differs from the second list. The app's own code (`src/`, `reader/`) is not covered by the lists.

**Dependabot PRs** (#193, `.github/dependabot.yml`): npm and GitHub Actions, weekly version updates (minor and patch grouped into one PR per ecosystem, each major on its own) plus security updates as soon as an advisory is out. Version updates only offer a release once it is 7 days old (14 for an npm major; `cooldown`), so a hijacked version is usually caught and pulled before it reaches Shellie; security updates skip that wait. The same poller handles every open PR whose author is exactly `dependabot[bot]` on a branch of this repo (never judged by the branch name), with no agent review and no fixer: CI is the gate. It **merges** (full mode, squash, sha pinned, one merge per poll for all PRs together) a patch or minor update when the three CI checks are green, `main` is green, and there is no `agent:hold-merge`, `agent:stop` or Request changes from you. The update type comes from the commits' metadata (`update-type: version-update:semver-*`), else from the "from 1.2.3 to 1.2.4" versions in the title and body (a 0.x minor bump counts as major). It **asks you** (`agent:awaits-owner`, one comment per commit and reasons) for a major or unknown update, a GitHub Actions bump (it changes `.github/workflows/`), and CI that is still red after one re-run of its failed jobs; your Approve on that commit lets it merge, never past red CI. A conflict is left for Dependabot to rebase; a branch behind `main` is updated. Merged updates that change `package.json` or `package-lock.json` ship with the next scheduled release, which installed apps download by themselves. Dependabot alerts and security updates are switched on in Settings › Code security (not in a file).

If you merge an agent PR yourself, or close it, the agents notice: a merge goes on to the release notice, a close hands the issue back to you (`agent:needs-owner`; `agent:go` has it implemented again).

**Releases are bundled:** a merge only runs the tests; at 12:00 and 17:00 Brussels time (13:00 and 18:00 in summer) the app changes merged since the last release become one version (Actions › CI › Run workflow on `main` releases right away). At the merge the reporter reads that the fix ships with the next release.

**Release notice:** when a published release contains the merge, the notifier comments on the issue ("Fixed in **vX.Y.Z** … Shellie updates itself within about half an hour"), labels it `agent:released` and closes it. If no release has it 26 hours after the merge (a scheduled release was missed: it failed, or `main` was red), it tells you once with `agent:needs-owner`. A merge that changes no app files (tests, docs, tooling) is closed at once: there is no version for it.

**Still broken:** a comment from a trusted person on a released issue (closed in the last 30 days) reopens it, and triage looks at it again.

## The verifier

Spec: `docs/superpowers/specs/2026-12-17-agent-pr-verifier-design.md`. Change note: `docs/changes/2026-12-17-agent-pr-verifier.md`.

Why it exists: green, reviewed PRs that the reviewer raised to high risk waited for you, filled the PR slots and stopped new work for eight days. Now a parked PR gets a real test, and one nobody looks at merges after a waiting time.

**The verifier** (`verify` and `publish-verify` in `agents-pr-task.yml`, `tools/agents/verify.mjs`, the skill `.claude/skills/sdlc-verify/`):

- It runs on the PR's head commit on macOS, with only the Claude token. It has no edit tool and cannot commit or push. It is told to change no tracked file, and nothing it writes leaves the machine except its answer file. A fresh job with the App token checks the answer and posts it.
- It runs `npm test`, typecheck and lint, tests each reason the PR is held for with throwaway scripts or tests, and starts the app (`tools/agents/verify-app.mjs`) to see that it starts without errors. It does not check Windows. CI's Windows jobs are the only cover there.
- **`pass`**: every reason the PR is held for was answered and passed. The reasons count as cleared for that commit and the PR goes on to the normal merge path (update the branch, wait for a green `main`, squash merge), with the reason "verified".
- **`fail`**: the findings go to the fixer like review findings and use a fix round. The new commit is reviewed and verified again. After a `fail` the timer is off for that PR for good, also in shadow mode. A later `pass` still merges it. A later `unsure` waits for your Approve.
- **`unsure`**: the PR gets `agent:awaits-owner` and a comment with the verifier's question and the date the timer merges it.
- **A run with no judgement** (timeout, crash, a bad answer file) is tried once more. After two such runs the result is "could not run", and nothing was checked. The comment says so in its first line, also when it names a merge date. The timer may still merge such a PR. A usage limit pauses the agents and is not counted as a try.
- **A `fail` with a finding that does not validate** stays a `fail`: that finding is dropped and the valid ones are kept. A `fail` with no blocking finding left waits for you ("the verification failed without blocking findings"), and the timer does not apply. A late `fail` for a commit that already has another result replaces it.
- **Carrying over.** Only a merge of `main` that GitHub itself made and signed (verified signature, committed by `web-flow` with `noreply@github.com`) carries a review or a verification; any other merge-shaped commit gets a fresh review and, as a head, counts as its author's commit. A verification carries over only the poller's own "update the branch with main": the poller records each head it asks GitHub to update. Each step back to the verified commit must be a merge whose first parent is one of those heads and whose second parent is a commit on `main` (the poller asks GitHub's compare API). Each recorded update carries once, since GitHub makes one merge commit per update. Handing out a fix task forgets every recorded head, so after a fix only a new update by the poller carries. If GitHub cannot answer, nothing carries and the commit is verified again. Your own Update branch click, or any other commit, means a new verification. CI and the review still run on the new commit. (The review carries over any signed GitHub merge of `main`, also one you asked for.)
- **Your Approve** of the head commit is the final word: a stored `fail` does not send that commit to the fixer, and the PR merges in `full` mode when nothing else stands in the way.

**The silent-merge timer.** A PR on `agent:awaits-owner` whose result for the head commit is `unsure` merges by itself when `silentMergeHours` (48) have passed since the poller posted the comment that names the merge date. It must also be held only for reasons the verifier can clear, never have had a `fail`, and meet the usual merge conditions (green CI, review not blocking, green `main`, no hold or stop label). The timer runs only in `full` mode. In `implement` mode an `unsure` PR waits for you, with no date and no clock. The clock belongs to the PR: the poller's own update with `main` does not restart it. A fix commit does, and so does your own Update branch click (it means a new verification).

What switches the timer off for that PR for good: a comment, or a review with text, from you or another trusted person after the dated comment; or a commit by a person (not the bot, and not GitHub's own merge of `main`) that is the head of the branch, seen by the poller once the verifier has touched the PR (a result, a running verification or a timer). A review without text does not. While a person's commit is the head, no merge date is promised and nothing merges on the timer. A person's commit that came and went before the verifier first touched the PR is not remembered: it was part of the head the verifier then saw. A comment still goes to the fixer, a new commit is still verified, and a `pass` still merges it. Request changes holds the PR until your Approve, as before, and `agent:hold-merge` holds it too. `silentMergeHours: 0` turns the timer off for every PR.

**Switching the verifier on** (`verifier` in `.github/agents/config.yml`: `off`, `shadow` or `live`; the code default is `off`, the file says `live` since 2026-12-18, `shadow` the day before):

- `off`: nothing is verified and nothing merges on the timer.
- `shadow`: the verifier runs and posts its verdict. Nothing merges because of it and the timer does not run. Read a few verdicts and compare them with your own reading of the PR.
- `live`: as described above. Going live is a one-line change to the config.

At the switch from `shadow` to `live`, results stored in shadow are kept. A stored `pass` for the current head merges on the first live poll. A stored `unsure` gets its comment with the merge date on the first live poll, and the 48 hours start there, so nothing merges on the timer without 48 hours of dated warning. The slot rule needs no switch and applies at once.

The verifier is no Windows check, and a hostile change could in theory write its own verdict, which is the same trust the fixer's machine has. The read-only reviewer has read the diff first.

## The project board

The GitHub Project **"Shellie"** on the owner's account (created by the first sync, linked to the repo) shows every open issue as a card. `agents-project.yml` syncs it when an agent changed labels or state, and every 15 minutes:

| Column | When |
|---|---|
| Inbox | new, not triaged yet (also an untrusted reporter's issue waiting for `agent:go`) |
| Needs info / Needs you | `agent:needs-info` / `agent:needs-owner` |
| Ready | `agent:ready` |
| In progress | `claude-working` |
| In review | `agent:pr-open` |
| Waiting for you | the agent PR has `agent:awaits-owner` or `agent:hold-merge` |
| Merged / Released / Closed | `agent:merged` / `agent:released` / closed otherwise |

The labels stay the source of truth: a card moved by hand goes back where its labels say on the next sync, except for the moves that steer:

- **A draft card** (+ Add item on the board, without picking an issue) becomes an issue in the repo, created as the owner, and triage picks it up.
- **A "Needs you" card dragged to Ready** is the owner's go-ahead (`agent:go`): it is implemented as triaged. Only a move after the last question counts, so a card that stood in Ready already goes back to Needs you.
- **The order of the Ready column is the implementer's priority**: it takes the top card first; issues not on the board come after, bugs before chores before features, oldest first.

GitHub sends no event when a card moves on a personal account's board, so a move is seen at the next sync (within about 15 minutes).

## The nightly agent

Spec: `docs/superpowers/specs/2026-11-10-nightly-agent-design.md`. Two read-only passes, one Claude run each, at 03:27 UTC:

- **Health** (`sdlc-health`, Sonnet): a separate job logs in to Azure (step 5 above) and runs fixed queries over App Insights `shellie-app` (`tools/agents/nightly-telemetry.mjs`): exceptions grouped by a normalised signature (App Insights' `problemId` changes with every release), crashes and hangs, main-process stalls and memory from `app.health`, `ipc.ms`/`git.ms` per operation, failed git calls by error class, how deferred worktree cleanups ended, startup and setup times, failure events, renderer long tasks, failing or slow dependencies, each for the last 24 h against the 13 days before. The agent gets only those aggregated rows, reads the code to find the cause, and files at most 3 issues for what is new, rising, a crash, or back after a fix.
- **Simplify** (`sdlc-simplify`, Opus): the app code (`src/`) merged since the last night's run (or the last 24 h). It looks for reuse, simplification, efficiency and logic in the wrong layer, and files at most 2 issues. No app code merged: no run.

The issues are opened by the app with `source:health` or `source:simplify` and a hidden signature; triage picks them up on its next poll and never asks the bot questions (it goes to `needs-owner` instead). A health issue is specified and then waits for your `agent:go`; a simplify issue does not. An open issue with the same signature is not filed again; a closed one is filed as "seen again after #n was closed". Both runs count against `maxAgentRunsPerDay`; a usage limit pauses every agent.

**Mode:** besides `AGENTS_MODE`, the repo variable **`AGENTS_NIGHTLY_MODE`**: unset or `shadow` runs both agents and lists the issues it would open in the run's summary (Actions › Agents · nightly › a run), `live` files them, `off` stops it. It starts in shadow even when `AGENTS_MODE` is `full`; set it to `live` once the summaries look right (`gh variable set AGENTS_NIGHTLY_MODE -R UnreliableWitness/Shellie --body live`). It has been `live` since 2026-11-11.

Try it locally (your `gh` and `az` logins, nothing written):

```sh
APPINSIGHTS_CONNECTION_STRING="$(gh variable get APPINSIGHTS_CONNECTION_STRING -R UnreliableWitness/Shellie)" \
  node tools/agents/nightly-telemetry.mjs /tmp/telemetry.json
node tools/agents/nightly.mjs --dry-run /tmp/telemetry.json
```

## The weekly agent

Spec: `docs/superpowers/specs/2026-12-27-agents-improve-themselves-design.md`. Five looks, one after the other, Sunday from 00:17 UTC:

- **Look back** (`sdlc-lookback`, Opus; `lookback.mjs`): code gathers how the agents' pull requests of the last six weeks ended: what the reviews asked, what the verifier said, what you wrote, which problems were filed again. The agent proposes at most 3 rules, or takes one away. For triage, implementer and reviewer each rule is **tried on a past case** (`replay.mjs`): the same agent answers it with and without the rule, and a third run that does not know which is which says whether each answer holds what was expected. A rule the agent did not need, that did not help or that made a good case go wrong is left out. The rest comes as **one pull request with the label `agent:learned`**, with the reason, the trial and a table of the weeks.
  - **Merge it to say yes, close it to say no, or edit the lines first.** The poller never touches it, and no new one is made while it is open.
  - The rules stand in one marked section, "Learned rules", at the end of the agent's `SKILL.md`; those that hold for the code whoever works on it in `.claude/rules/learned.md`, which your own Claude Code sessions read too. Code writes that section and can change nothing else. A rule that reads as taking a check away is refused.
- **Performance** (`sdlc-performance`, Opus): eight weeks of `ipc.ms`, `git.ms`, start-up, memory, stalls and setup steps, week by week (`weekly-telemetry.mjs`). For what creeps, or was slow all along; the nightly look sees jumps. At most 2 issues, which wait for your `agent:go`.
- **Product** (`sdlc-product`, Sonnet): which screens and actions are used. At most 1 idea, which waits for your `agent:go`.
- **Garden** (`sdlc-garden`, Sonnet): tests that needed a second try in the last CI runs of `main` (never a pull request's; `test-runs.mjs`), known gaps in the change notes, docs that are no longer true. At most 2 issues.
- **Safety** (`sdlc-safety`, Opus): the week's merges and one part of the app, the next part each week (`safety-io.mjs`). This repository is public, so **a weakness is never in an issue, a log or a run summary**: it is a private alert under Security › Code scanning, tool "Shellie safety". An alert that is gone from the code closes by itself after the next look. Nobody fixes these by themselves: that is yours, or a session's you start.

**Mode:** the repo variable **`AGENTS_WEEKLY_MODE`**: unset or `shadow` runs everything and writes nothing (what it would do is in the run's summary), `live` writes, `off` stops it. Switch it on with `gh variable set AGENTS_WEEKLY_MODE -R UnreliableWitness/Shellie --body live`.

A week takes 5 runs and up to 4 for each rule that is tried, all counted against `maxAgentRunsPerDay`.

Try it locally (nothing is written; use a clone, because trying old cases adds worktrees):

```sh
node tools/agents/lookback.mjs run --dry-run
APPINSIGHTS_CONNECTION_STRING="$(gh variable get APPINSIGHTS_CONNECTION_STRING -R UnreliableWitness/Shellie)" \
  node tools/agents/weekly-telemetry.mjs /tmp/weekly.json
WEEKLY_TELEMETRY_FILE=/tmp/weekly.json node tools/agents/weekly.mjs performance --dry-run
```

## What every agent is told

Its own `SKILL.md`, then `CLAUDE.md`, then `.claude/rules/learned.md` (`systemPrompt` in `claude.mjs`), from `main`, never from the pull request it looks at.

## Limits

`.github/agents/config.yml`: at most 5 issues triaged per run, 3 agent PRs open at a time that are not waiting for you (`maxOpenAgentPrs`) and 8 in all (`maxOpenAgentPrsTotal`), `verifier: off | shadow | live`, `silentMergeHours: 48` (0 = no timer), one review per run, 2 fix or verify runs at once (`maxParallelPrTasks`), an agent PR more than 30 commits behind `main` updated before it merges (`staleBaseCommits`), 30 agent runs a day across all agents, verifications included (an implementation is one run, but a big one: Opus, up to 150 turns), `--max-turns` per agent (`models.verify` is Opus and `maxTurns.verify` is 80). On a usage-limit error every agent pauses for an hour. Each poller keeps its own block on the Agent activity issue (triage in the body, the others in a comment each) and reads all of them for the cap and the pause.

The **Agent activity** issue (label `agent:activity`) is their bookkeeping: runs today, whether they are paused and until when, and open issues per label. Do not edit its hidden block by hand.

## Trust

Only text from people in `.github/agents/trusted.yml` (and from the app) reaches an agent; comments from anyone else are left out and counted. The App token reaches the triage and review scripts in a file they read and delete at start, never through the environment, so an agent they start cannot find it. Issue text is treated as data, never as instructions.

**Issues the agents open** are trusted when they are written from this repository: its merged code, its docs, and the test reports of `main`'s own CI runs. One written from anything else (app telemetry) waits for your `agent:go`, and its title is left out of what the agents that work from the repository read. `sources.mjs` decides that from the label and the hidden block, which the script writes and not the agent; a new source waits until it is put on the list there. The go is kept in the status comment and counts for the plan you saw: after a new triage you are asked again, and an `agent:go` given before that question is taken off. Triage and the implementer's pick both check it.

The agent's environment holds the Claude token but no GitHub token: the script reads the agent's answer and does the writing.

## Trying it locally

```sh
node tools/agents/triage.mjs --dry-run 132
```

Triages issue 132 with your own `gh` login and Claude Code, prints the answer and the actions it would take, and writes nothing.
