# GitHub projects step 4: bots, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Triage, the Brain keeper, custom bots, the pull request reviewer, the CI fixer and the bots' week view work for GitHub projects; Home's pull request lists too. The Wiki keeper follows in its own pull request.

**Architecture:** Neutral types for the bot parts (`marks`, `builds`, bot reads in `items`, `pulls`, `repos`), a neutral `place` and a `repo` on bot items and jobs; the PR lock moves behind the marks part; the GitHub provider implements every part over `GitHubClient`; then the gates open.

**Tech Stack:** Electron, React, TypeScript, Vitest; GitHub REST and GraphQL over fetch (`src/main/trackers/github/GitHubClient`). Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-17-github-projects-step-4-bots-design.md` (parent: `docs/superpowers/specs/2026-12-16-github-projects-design.md`).

## Global Constraints

- Azure DevOps bots behave exactly as before: same requests, same tags, same statuses, same refs. Existing bot tests keep passing with only renames.
- GitHub: api.github.com only through `GitHubClient`; no new dependency. Fake the fetch with `src/main/test-helpers/fakeGithub.ts`.
- Never print, log or commit a token.
- Bots never write `.github/workflows` (existing protected-file rules).
- UI text: plain short sentences, no em-dashes. Telemetry: keep `docs/telemetry.md` in sync if an event changes.
- No change notes in CLAUDE.md; the last task writes `docs/changes/2026-12-17-github-projects-bots.md`.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched test files (`npx vitest run <files>`); update `src/main/test-helpers/trackerParts.ts` when part methods change.

## Review Focus

- Issue `#3` in two repositories of one project: two different bot jobs, claims, marks and run records.
- Two computers claiming one issue or one pull request at the same time: exactly one works it.
- A GitHub token without push access: claims (refs, labels) are refused; the bot says why and does not loop.
- A rate-limited or unreachable GitHub: a setup failure, not a failure charged to the item.
- A pull request whose head moved during a review: the status lands on the reviewed commit, and the next head is reviewed again.

---

### Task 1: Neutral bot types, the place, and the item's repository

**Files:** `src/main/trackers/Tracker.ts`, `src/main/services/AdoClient.ts` (types move out, the client maps to them), a new `src/shared/botTracker.ts` (or the place the neutral tracker types already live; follow step 1-3's pattern), every file under `src/main/bots/` that imports `Bot*` from AdoClient or uses `adoProject`, `src/main/bots/run/driver.ts`, `src/main/bots/startBots.ts`, `src/main/test-helpers/trackerParts.ts`, tests.

- `BotItem`, `BotPr`, `BotPrStatus`, `BotPrVersion`, `BotBuild`, `BotBuildStep`, `BotWikiPage`, `ItemPullRequest` become Shellie's own types (same fields, plus `repo: string | null` on `BotItem`, `BotPr`, `BotBuild`; Azure DevOps fills `repo` where it has a repository and null for items). Part members are typed with them, not `AdoClient['x']`.
- `adoProject` becomes `place` everywhere in the bots (jobs, deps, handlers). `BotJob` and the stored bot run gain `repo: string | null`; keys built from item ids (`prKey`, `buildKey`, item run keys) include the repo when it is not null, so Azure DevOps keys are unchanged.
- `driver.ts` `setupReason`: a `TrackerError` of kind `unauthorized`/`unreachable`/`token` is a setup failure like `AdoError` (AdoError extends TrackerError already).
- "The Azure DevOps connection is not there" and the other provider-specific messages in `startBots.ts`, `fix/fix.ts`, `teamWeek.ts`: say "The project's connection is not there" (or name the provider from the connection).
- `startBots.ts` `cloneOf` and `targetBranch`: also match GitHub remotes (`parseGithubRemote`) to the repository by name.
- No behaviour change on Azure DevOps; all existing tests pass after renames.

- [ ] Rename and retype; run the bots, trackers, ipc tests; add a test that a job key for `{repo:'web', itemId:3}` differs from `{repo:'api', itemId:3}` and that a null repo gives today's key. Commit.

### Task 2: The pull request lock behind the marks part

**Files:** `src/main/bots/pr/lock.ts`, `src/main/bots/pr/pr.ts`, `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, the teamWeek reads of PR statuses, tests.

- Add to `MarksPart` a neutral PR lock: `prClaim(place, pr, botId, token, person) -> 'won' | 'lost'`, `prState(place, pr, botId) -> { version, state: 'checking'|'checked'|'failed', person, at }[]` (what `prState`/`reviewedVersions` read today), `prRelease(place, pr, botId, token)`, `prMark(place, pr, botId, version, 'checked'|'failed', person)`. Exact shape is the implementer's call, as long as `pr.ts` no longer touches statuses directly and the Azure DevOps provider does exactly today's status calls (move the logic from `pr/lock.ts` into the Azure DevOps side, keep its tests).
- No behaviour change on Azure DevOps.

- [ ] Move with tests unchanged in what they assert. Commit.

### Task 3: GitHub items and labels for bots

**Files:** `src/main/trackers/github/items.ts`, a new `src/main/trackers/github/marks.ts`, `src/main/trackers/github/reposOf.ts` (use it for the project's repositories), tests.

- `items.forBot(place, id, repo)` (signature as Task 1 made it): issue → `BotItem` (rev = `updated_at`, tags = label names, type from issue type or `bug` label as step 2 does, state, created/changed/closed dates, changedBy null if unknown).
- `items.recent`, `items.pullRequests` (pull requests linked to the issue: GraphQL `closedByPullRequestsReferences` and timeline cross-references; open and merged).
- `marks.updateItemTags(id, rev, tags)`: read the issue; `updated_at` ≠ rev → `moved`; gone → `gone`; else create missing labels (`POST /repos/o/r/labels`, ignore 422 already_exists) and `PUT /repos/o/r/issues/n/labels`.
- `marks.botCandidates`, `staleBotClaims`, `keeperCandidates`, `staleKeeperClaims`, `markedItems`: GitHub search across the project's repositories with the same filters as the Azure DevOps WIQL (read them in AdoClient: created since, state, without done/failed tags, claim tag older than a time via `updated` qualifiers then filtered by the issue's label events if needed). Search returns at most 1,000; page 100 at a time; keep the existing caps.

- [ ] Tests with fakeGithub for each method, including `#3` in two repos and `moved` on a changed `updated_at`. Commit.

### Task 4: GitHub pull requests for bots, and the PR lock

**Files:** `src/main/trackers/github/pulls.ts`, `src/main/trackers/github/marks.ts`, tests.

- `pulls.open`, `closed(since)`, `forBot`, `get`, `versions` (the head commits a bot can review: list commits of the PR; version = commit sha), `workItems` (linked issues via `closingIssuesReferences`, as item keys with repo), `threadTexts` (review comments and issue comments as texts), `addThread` (a PR comment; with `at` a review comment on the file and line), `createForBot` (draft PR with `Closes owner/repo#n` when linked to an issue), `link`.
- The GitHub PR lock (Task 2's calls): claim = create ref `refs/shellie/bots/<bot>/pr-<repo>-<n>-<sha12>` pointing at a new annotated tag object (`POST /git/tags` with tagger name = the person's computer label, then `POST /git/refs`; 422 "Reference already exists" → lost); state = statuses with context `shellie-bot/<bot>` on the PR's commits plus live claim refs (age from the tag's tagger date; stale after 30 min); release = delete the ref; mark = `POST /statuses/<sha>` with state `success` (checked) or `error` (failed), description "checked · <person>’s computer".

- [ ] Tests: two claimers on one ref (second lost), stale claim taken over, status on the reviewed sha. Commit.

### Task 5: GitHub builds (Actions) and ref marks

**Files:** a new `src/main/trackers/github/builds.ts`, `src/main/trackers/github/marks.ts`, `src/main/trackers/GitHubTracker.ts`, tests.

- `builds.failedBuilds(place, since)`: workflow runs with conclusion `failure` across the project's repos, newest first, mapped to `BotBuild` (id = run id, repo, branch, commit, pipeline = workflow id and name, finishedAt, url, prAuthorId = the PR author's login when the run is for a pull request, else the actor's login).
- `isNewestBuild` (newest run of that workflow on that branch), `failedBuildSteps` (failed jobs and their failed steps; a step's log id = job id), `buildLog` (`GET /actions/jobs/<id>/logs`, follow the redirect, split lines), `pipelineFile` (the workflow file's content at the run's commit), `buildsByIds`.
- Ref marks: `createRef`, `deleteRef`, `refsUnder`, `refsWithCreator` on GitHub through `/git/refs`, `/git/matching-refs`; marks point at a tag object so `refsWithCreator` reads the tagger as creator. `deleteRef` only when the ref's target matches as today (compare the tag's object sha).
- `repos.memberIds`: collaborators' logins (`GET /repos/o/r/collaborators`, all project repos, union); 403 → throw a `TrackerError` the fixer turns into "GitHub did not list the repository's collaborators, so nobody counts as team." (find where the fixer handles a failing `memberIds` today and keep that path).
- `GitHubTracker`: `builds` and `marks` are real.

- [ ] Tests for each. Commit.

### Task 6: Open the gates and the week view on GitHub

**Files:** `src/shared/bots.ts` (`botsAvailable`, `BOTS_NOT_YET`), `src/main/bots/botHandlers.ts` (`connectionOf`), the scheduler in `src/main/bots/`, `src/renderer/components/bots/useBots.ts`, `src/renderer/screens/project/BotsBand.tsx`, `src/renderer/components/bots/BotsLoading.tsx`, `src/renderer/components/brain/sources/useBrainSources.ts`, `src/main/bots/teamWeek.ts`, the tests asserting the message.

- Bots run for GitHub projects. Only the Wiki keeper stays gated for GitHub: its card and its start say "The Wiki keeper for GitHub projects comes in a later release." and it never runs.
- The scheduler runs GitHub projects' bots (check it does not filter by provider; if it does, lift it).
- The week view works on GitHub through the neutral calls; `personOf` reads the person from the GitHub status description or the claim tag's tagger.
- Bot screen wording that says "work item" reads "issue" for GitHub where the screens already have provider-aware helpers.

- [ ] Tests: a GitHub project's Triage runs end to end with a stand-in agent and fakeGithub (claim label, comment, done label); the Wiki keeper's message; the week view on GitHub data. Commit.

### Task 7: Home's pull request lists for GitHub

**Files:** `src/main/home/HomeService.ts`, `src/main/home/homePr.ts`, `src/main/trackers/github/pulls.ts` (`active`), `src/main/trackers/github/repos.ts` (`myId`, `myTeams`), tests.

- `repos.myId` = the signed-in login; `myTeams` = the user's teams in the owner organization (`GET /user/teams` filtered by org; a user owner has none).
- `pulls.active(place, {reviewerId}|{creatorId})`: GitHub search `is:pr is:open review-requested:<login>` / `author:<login>` / `team-review-requested:<org>/<team>` within the project's repositories, mapped to the neutral row Home uses (`toHomePr` input made neutral: id, title, created, draft, conflict, repo, author id and name, my vote as `approved|changes-asked|waiting|none` from reviews). Home's GitHub path fills reviews, team reviews and my pull requests the same way as Azure DevOps.

- [ ] Tests: Home snapshot for a GitHub project with one review request, one own PR, one team request. Commit.

### Task 8: Change note and design

- [ ] `docs/changes/2026-12-17-github-projects-bots.md` (spec, how it works, verified, rulings, gaps; the Wiki keeper comes next). In the parent design, add "What step 4 left" and mark step 3 leftovers done (Home pull requests). CLAUDE.md GitHub bullet: bots except the Wiki keeper. Commit.
