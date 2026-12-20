# GitHub bots

Step 4 of GitHub projects (`docs/superpowers/specs/2026-12-16-github-projects-design.md`; design `docs/superpowers/specs/2026-12-17-github-projects-step-4-bots-design.md`; plan `docs/superpowers/plans/2026-12-17-github-projects-step-4-bots.md`). Step 3 gave GitHub projects their sprints (`docs/changes/2026-12-17-github-projects-sprints.md`). With this change the bots work for a GitHub project as they do for an Azure DevOps project: Triage, the Brain keeper, custom bots, the pull request reviewer, the CI fixer and the bots' week view. The Wiki keeper stays gated and comes next, in its own pull request. Home's pull request lists come along (a step 3 leftover).

## How it works

Types and place:

- The bot parts of the tracker (`src/main/trackers/Tracker.ts`) use Shellie's own types: `BotItem`, `BotPr`, `BotPrStatus`, `BotPrVersion`, `BotBuild`, `BotBuildStep`, `BotWikiPage`. They no longer use the Azure DevOps client's types.
- `adoProject` became `place`. A bot item carries `repo` (null on Azure DevOps). A job carries it too, so `#3` of two repositories are two jobs. A bot pull request carries `keyRepo` for the same reason. Skip lists are job keys.
- A run that fails with an unauthorized, unreachable or rate limited `TrackerError` is a setup failure, as an `AdoError` is.
- Messages that said "Azure DevOps connection" name the provider.

Item marks are labels (`src/main/trackers/github/marks.ts`):

- The marks have the names of the Azure DevOps tags (`triaging`, `triaged`, ...). A missing label is created first.
- The item's revision on GitHub is its `updated_at`. A write reads the issue right before it and answers `moved` when `updated_at` changed. Then it replaces the label set.
- GitHub cannot test and write in one call. So the item lock waits 3 seconds (`claimSettleMs`) before it reads its claim back. By then a later write has landed. Since the label set is replaced whole, only the computer that wrote last finds its own mark.
- A claim mark (`triaging-3fa9c1`) is made for one claim. When a write takes it off the issue, the label is deleted from the repository too, so they do not pile up. Only a mark under an exact claim tag counts: `triaging`, `brain-checking`, or a custom bot's `<id>-checking` that is on the issue beside its mark. A person's look-alike label (`double-checking-abcdef`) stays.
- An issue that moved to another repository counts as gone.

Searches:

- Candidates and stale claims come from GitHub search across the project's repositories (`repo:o/r is:issue created:>=... -label:...`), with the filters the Azure DevOps queries use.
- Stale claims use `updated:<` plus a client filter on `updated_at`, like Azure DevOps's ChangedDate.
- The keeper's "closed" means closed as completed. Not planned and duplicates count as removed.
- The pull requests linked to an issue count only from the project's repositories. Another owner's, or a repository of the same owner that is not in the project, is left out, so its description never reaches the Brain keeper's brief.

The pull request lock (`src/main/trackers/github/prLock.ts`, `refs.ts`):

- GitHub commit statuses cannot be deleted. So the lock moved behind the marks part: Azure DevOps keeps its statuses (`azure/prLock.ts`), GitHub uses refs and statuses.
- A claim is the ref `refs/shellie/bots/<bot>/pr-<repo>-<n>-<sha>`. Creating it is atomic: a second create answers 422 "Reference already exists", and that means the claim was lost. The ref points at a tag object. Its tagger is the person's computer and its date is the claim time.
- The result is a commit status with context `shellie-bot/<bot>` on the head commit ("checked, Ann's computer"). Releasing a claim deletes the ref.
- A ref older than half an hour is stale. A takeover makes a new numbered ref (`-2`), so it stays atomic. A release never deletes a newer holder's ref.
- "Try again" (forgive) writes an error status "given back", so that no check hangs as pending. It stays red until the bot's next mark.
- A bot's failed run shows on the pull request's head commit as a red `shellie-bot/<bot>` check ("failed N · Ann's computer"). On a public repository anyone sees it, with the colleague's name. Failures are counted in the status description ("failed N"), because GraphQL gives only the newest status per context.
- Neutral pure functions live in `src/shared/botPr.ts`.

Pull request reads and versions (`src/main/trackers/github/pulls.ts`):

- Open and recently closed pull requests of the project's repositories, linked issues from `closingIssuesReferences`, review threads as texts, a bot's comment as a pull request comment. A thread on a line that GitHub refuses falls back to a file comment.
- A version is `force pushes * 1000 + position`. The position is the commit's place in the pull request, the head is the sha. A force push gives every commit a new number, so a rebased head is never taken for the one a bot checked. Old shas map to no version.
- A version's time is the later of the commit date and the pull request's opening, because GitHub keeps no push time.
- A pull request the CI fixer opens carries `Closes owner/repo#n` when it fixes an issue's build.
- For a merged pull request the base is the merge commit's first parent (right for merge and squash).

Builds are GitHub Actions runs (`src/main/trackers/github/builds.ts`):

- Failed runs since a time. "Newest" is the newest run of that workflow on that branch. Failed jobs, their failed steps and a job's log come with it. The number reads `#<run_number>`.
- The pipeline file is the workflow's path (the fixer compares paths, and `.github/` stays protected).
- Only some events count as builds of the team: `push`, `workflow_dispatch` and `merge_group`. `pull_request` runs count only for pull request builds. Why: the logs of other runs are controlled by outsiders, and a log goes into an agent's brief. A run from a fork's pull request must not become a fix task. A `schedule` run is left out too: it is mostly a sweep over outsiders' issues (stale, triage) that echoes them into its log.
- A job's log is fetched without the token on the redirect. GitHub answers with a redirect to a signed address, and the token must not follow it. The log gets two minutes to arrive, and only its last 4 MB are kept, from a whole line.
- A rate limit or an unreachable GitHub while the CI fixer looks up the workflow's file is a setup failure (the scheduler backs off), not a failure of the build.
- The repository behind a run id is remembered, else probed once per repository.

Ref marks (build and merged-pull-request marks):

- They are refs under `refs/shellie/...` created through the API, as on Azure DevOps. They point at a tag object, and its tagger is the mark's creator ("who").

Collaborators:

- Team members are the repository's collaborators by login. A pull request's author is its login.
- Without push access GitHub refuses the list. The fixer then treats nobody as team and says: "GitHub did not list the repository's collaborators, so nobody counts as team." The sentence shows to the person, and the try list takes the same rule.

Gates:

- `botsAvailable` and the "Bots for GitHub projects come in a later release." message are gone.
- The Wiki keeper stays gated. A GitHub project's Wiki keeper says "The Wiki keeper for GitHub projects comes in a later release." It is not offered when adding bots, and `bot:add` refuses it. "Wiki keeper" means any bot whose blocks start on a merged pull request.
- The scheduler runs the bots of GitHub projects.

The screens:

- The IPC calls and the renderer carry the repository (`bot:try`, `bot:retry`, `bot:teamRun`). `repo` is set on view types only when there is one, so Azure DevOps views are as before.
- Links to items a report names go to the commented item's repository. The Brain keeper's record keys pull requests by repository too, and its file stays format 1.
- Words say GitHub where the provider shows: "GitHub did not ...", the repository on runs, the keeper's file names.

The week view:

- It reads the same neutral calls. On GitHub that is statuses, claim and mark refs with their taggers, runs and labelled issues.

Home's pull request lists:

- Reviews for me, reviews for my teams and my pull requests come from GitHub GraphQL search. One call carries reviews, review requests and mergeability. It does not use the 30 a minute search budget that bots share.
- Rows carry the reviewers list, so my vote and the summary work on GitHub too. Team ids are `org/slug`.
- GitHub pull requests are numbered `#`, Azure DevOps ones `!`.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`. Unit tests per part with the GitHub fetch faked.
- Checked on real GitHub before the design: creating `refs/shellie/bots/...` works, a second create answers 422, a ref can point at an annotated tag whose tagger date and name are readable.
- A review per task, and a review of the fixes for the Important findings (rate limit as setup failure, claim label pile-up and race window, versions reused after a rebase, non-push runs as builds, the collaborators sentence, `#` on GitHub rows).
- App walk: see the pull request.

## Rulings

- Ruling: item claims are labels with a read-back, not refs as the parent design said. It keeps `itemLock` unchanged and people see the claim as a label as they see a tag. Cost if wrong: when a write takes longer than the wait, two computers could both work one item once.
- Ruling: the GitHub claim read-back waits 3 seconds. Cost if wrong: claims are 3 seconds slower. Azure DevOps is unchanged.
- Ruling: version is force pushes times 1000 plus position. A look in the seconds before GitHub records a force push event may mark a rebased head as checked without a review. Cost if wrong: one rebase unreviewed, rare.
- Ruling: Task 7's test was committed early with Task 6's work, so one commit in between is red. The branch is squash merged. Cost: none.
- `BotPr.repo` and `BotBuild.repo` stay the repository's name. The key part is the new `keyRepo` (null on Azure DevOps), so Azure DevOps keys do not change. A build needs none, run ids are unique.
- Skip lists are job keys. The Azure DevOps adapter turns them into ids.
- `marks.updateItemTags` has a fourth parameter `repo`, since a label write cannot find the issue without it.
- `prClaim` returns the claim's handle, and `prRelease` takes it. A release by token would need a read first on Azure DevOps. `prForgive` is a fifth member. `head` travels in `prClaim` and `prMark`. `prMarks` filters by bot on the provider side and returns only bot marks.
- `GitHubTracker.ts` was wired in the issue task already, so the marks code was not dead.
- An item's `state` on GitHub is Open or Closed, not the board's Status. This avoids a board read on every bot read.
- Versions: failures counted in the status description; forgive is an error status "given back"; takeover uses numbered refs, not a patch or delete and create.
- `addThread` falls back to a file comment on a 422 instead of failing the run.
- A GitHub pull request in a merge of several rebased commits has a base that covers only the last commit.
- `pipelineFile` returns the path, not the content.
- `buildsByIds` leaves out runs it cannot find among each repository's newest 100 failed runs.
- The tag message of a mark is "A Shellie bot's mark."
- Vote values: five (approved, approved with suggestions, waiting, changes asked, none) so Azure DevOps output stays the same. GitHub uses approved, changes asked and waiting. A comment-only review counts as waiting, as vote 0.
- Unreadable teams (no `read:org`) leave the earlier team reviews and show no error, as on Azure DevOps.
- `fakeGithub` got an optional third argument for stateful fakes.
- The Brain keeper file stays format 1. An older Shellie that rewrites the file drops the optional `repo`, and then only the link falls back.
- The first GET before label writes stays. It is how the write knows which labels are missing.
- Claim marks lost in a race can stay behind in the repository. They are on no issue. `labelTerm` throws on a label with a quote.

## Known gaps

- Pull requests from forks are left out.
- Each claim on GitHub takes 3 seconds more.
- A summary may say "version 1003", the number a bot keeps for a pull request that was force pushed once.
- Rebase seconds window: see the version ruling.
- `/user/teams` with fine-grained tokens is unknown. Team reviews may stay empty for them.
- The Wiki keeper for GitHub projects comes next, as its own pull request (a clone of `<repo>.wiki.git`).
- Not seen for real: the same list as steps 2 and 3, plus the bots on a real board until the app walk in the pull request.
