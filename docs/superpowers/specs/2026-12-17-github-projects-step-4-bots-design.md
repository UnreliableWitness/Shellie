# GitHub projects, step 4: bots (short design)

Status: Claude's design, written unattended on 2026-12-17 after the owner said
"merge it when green, then do step 4". Parent design:
`2026-12-16-github-projects-design.md` (sections Bots, Bots: the Wiki keeper).
It said steps 3 and 4 get a short design of their own.

## Intent

The bots work for a GitHub project as they do for an Azure DevOps project:
Triage, the Brain keeper, custom bots, the pull request reviewer, the CI
fixer, the bots' week view and, last and in its own pull request, the Wiki
keeper. Owner, 2026-12-16: full parity; the Wiki keeper is a bot like the
others.

## What the code taught

- Every bot call goes through the tracker parts, but the parts are typed
  with `AdoClient`'s own methods and types (`BotItem`, `BotPr`, `BotBuild`,
  ...). On GitHub all of them are stubs that throw.
- The bots carry `adoProject` (always the connection's project) and a
  numeric `itemId`. A GitHub issue number is only unique inside its
  repository.
- Item claims are tags written behind the item's revision, then read back
  (`bots/run/itemLock.ts`). PR claims are Azure DevOps PR statuses where the
  lowest id wins, and statuses get deleted (`bots/pr/lock.ts`). Build and
  merged-PR marks are refs created through the API.
- Team pause, shadow mode and the computer limit are already neutral (the
  brain repository and local settings).
- Checked on real GitHub (2026-12-17): creating `refs/shellie/bots/...` through
  the API works, a second create answers 422 "Reference already exists", and
  a ref can point at an annotated tag object whose tagger date and name are
  readable. Commit statuses on GitHub cannot be deleted.

## Approaches

1. **Neutral parts, each provider keeps its own lock mechanics (chosen).**
   The parts get Shellie's own types. Where a lock works differently, the
   decision moves into the provider behind one neutral call; the bots keep
   their flow.
2. Emulate Azure DevOps on GitHub (revisions, deletable statuses). Rejected:
   GitHub has no conditional write on labels and statuses cannot be deleted.
3. One ref-based lock for both providers. Rejected: it changes Azure DevOps
   behaviour the team relies on (the tags people see on their items).

## The design

**Neutral types and the place.** `BotItem`, `BotPr`, `BotPrStatus`,
`BotPrVersion`, `BotBuild`, `BotBuildStep`, `BotWikiPage` move to Shellie's
own types. A bot item and a bot pull request carry `repo` (null on Azure
DevOps); a job carries it too, so `#3` of two repositories are two jobs.
`adoProject` becomes `place`. A run failing with a `TrackerError` of kind
unauthorized or unreachable is a setup failure, as `AdoError` is today.
Messages that say "Azure DevOps connection" name the provider.

**Marks on items are labels.** The same names as the Azure DevOps tags
(`triaging`, `triaged`, ...). A missing label is created first. The
item's "revision" on GitHub is its `updated_at`; the GitHub provider's tag
write reads the issue right before the write and answers `moved` when
`updated_at` changed, then replaces the label set, so the window between
the test and the write is one read. Two computers whose reads both land in
that window both get "ok", and both would win if each read back at once.
So on GitHub the item lock waits a few seconds (`claimSettleMs`, 3 s)
before its read-back: longer than a round trip, so the later write has
landed by then, and since the label set is replaced whole only its computer
finds its own mark. A claim mark (`triaging-3fa9c1`) is made for one claim;
when a write takes it off the issue, the label is deleted from the
repository too, so they do not pile up (a race loser's mark can stay
behind; it is on no issue). Azure DevOps tests and writes in one call and
does not wait. Ruling: labels with the read-back, not the parent design's
refs for item claims, because it keeps `itemLock` unchanged and people see
the claim as a label as they see a tag. Cost if wrong: when a write takes
longer than the wait, two computers could both work one item once.

**Candidates and stale claims** come from GitHub search across the project's
repositories (`repo:o/r is:issue created:>=… -label:…`), with the same
filters the Azure DevOps queries use.

**Pull request claims.** GitHub statuses cannot be deleted, so the PR lock
moves behind the marks part: Azure DevOps keeps its statuses; GitHub claims
with a ref `refs/shellie/bots/<bot>/pr-<repo>-<n>-<sha>` (atomic create,
pointing at a tag object whose tagger is the person's computer and whose
date is the claim time) and marks the result as a commit status with context
`shellie-bot/<bot>` on the head commit ("checked · Ann's computer").
Releasing a claim deletes the ref. Stale: a ref older than half an hour.

**Pull request reads.** Open and recently closed pull requests of the
project's repositories, versions as the head commits a bot reviewed, linked
issues from `closingIssuesReferences`, review comment threads as texts, and
a bot's comment as a pull request comment. A pull request the CI fixer
opens carries `Closes owner/repo#n` when it fixes an issue's build.

**Builds are GitHub Actions runs.** Failed runs since a time, "newest" = the
newest run of that workflow on that branch, failed jobs and their failed
steps, a job's log, and the workflow file as the pipeline file. The fixer
never writes `.github/workflows` (already refused).

**Refs as marks** (build and merged-PR marks) work through the API as on
Azure DevOps. Their "who" comes from the tag object's tagger.

**Team members** are the repository's collaborators by login; a pull
request's author is its login. Without push access GitHub refuses the list:
the fixer treats nobody as team and says so.

**The week view** reads the same neutral calls; on GitHub that is statuses,
claim and mark refs with their taggers, runs and labelled issues.

**Gates.** `botsAvailable` and the "Bots for GitHub projects come in a later
release." message go, except for the Wiki keeper until its own pull request:
a GitHub project's Wiki keeper says "The Wiki keeper for GitHub projects
comes in a later release." The scheduler runs GitHub projects' bots.

**Home's pull request lists** (step 3 leftover) come along: GitHub search
for review requested from me, authored by me, and review requested from my
teams; rows in a neutral shape.

**The Wiki keeper** (its own pull request, after this one): a clone of
`<repo>.wiki.git` under Shellie's data folder; pages read from it; a save is
a commit and push, a rejected push is a conflict; a wiki with no pages yet
says so and does nothing; a missing wiki asks the API before blaming the
sign-in.

## Non-goals

- Changing how bots behave on Azure DevOps.
- GitHub Apps or webhooks: bots keep polling from people's computers.
- Bots on GitHub Enterprise Server.

## Checking it

Unit tests per part with the GitHub fetch faked; then app walks on the GitHub
twin with a stand-in agent (no AI cost): Triage on a new issue, a custom bot,
the reviewer on a pull request, the fixer on a failing Actions run in the
twin (a throwaway workflow on a throwaway branch), the week view; and an
Azure DevOps walk to show the bots there are unchanged.
