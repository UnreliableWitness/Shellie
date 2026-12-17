# Bots that start on a pull request, and the Pull request reviewer

Date: 2026-12-06. Asked by the owner: "a bot to review prs". Step 3 of
`docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md` (sections "The blocks", "One run, across computers",
"Ready-made bots"). It builds on bots made of blocks (`2026-12-06-bots-from-blocks.md`).

## What changed

- A bot can **start on a pull request** (`starts: pull-request`) and **write on it** (`writes: pr-comment`): one
  summary, and up to ten comments, each on a line of the change. It never votes, approves, pushes or completes.
- The crew offers a ready-made **Pull request reviewer** (id `pr-reviewer`, the crab). Its job is a page in the
  brain like any bot's: a team changes it by hand or by asking. A bot made by asking can start on a pull request
  too (the menu the ask's agent gets names the start and its rules).
- It runs once per pushed version of a pull request, across computers: on open pull requests that are not drafts,
  whose newest version came after the bot was added, in a repository the computer has in Shellie. A new push is a
  new version: it reads again and posts a new summary; earlier threads stay.
- **Try it on a pull request** lists the open pull requests, runs the bot without posting, shows the summary and
  the comments on lines, and can post them while the pull request still has the version it read.
- A run's page shows the summary and the comments on lines; "Open in Azure DevOps" opens the pull request.

## How it works

- **The lock** (`src/main/bots/pr/lock.ts`). Claim and marks are pull request statuses: genre `shellie-bot`, name
  the bot's id, on the version (iteration). `checking <token> · <person>’s computer` (pending) is a claim and
  counts for half an hour; `checked · …` (succeeded) is the done mark; `failed` (notApplicable) is one failed run,
  and three leave the version alone. A computer posts its claim, reads the list back, and runs only when its claim
  has the lowest id of the claims there; a loser deletes its status. This rests on what
  `tools/ado/pr-claim-check.mjs` showed on the test project (2026-12-06): status ids are sequential per pull
  request, six writers at once all read the same lowest id in five rounds of five, a status keeps its iteration,
  can be deleted, and a push leaves earlier statuses alone. No new token scope: statuses and threads are in Code
  (read & write), which Shellie already asks for.
- **The folder** (`pr/prepare.ts`, `<userData>/bots/<project>/pr`): `pull-request.md`, `change.diff` (against
  where the branch left the target; cut at the size limit), and, by what the bot reads, `repos/<name>` at the
  version's commit (a detached worktree of the colleague's clone, hooks and symlinks off; their checkout is never
  moved), `brain/`, `items/<id>.md` for the linked work items. The clone is found by its `origin` naming the pull
  request's repository; the two branches are fetched first. Commits that are still not there fail the run as the
  version's own fault.
- **The report** (`pr/report.ts`): `{ summary, findings: [{ file, line, says }] }` or `{ nothing: true }`. A
  finding is kept only when its file and line are on the new side of a hunk of the change (`pr/diff.ts`): Azure
  DevOps itself takes a thread on any file and line, so Shellie checks. One per line, ten at most; what was left
  out is noted on the run.
- **Posting** (`pr/pr.ts`): the comments on lines first, then the summary as a closed thread, signed `<name>, by Shellie · ran on <person>’s
  computer · version N`; each finding as an active thread on its line of that version, signed `<name>, by
  Shellie`. Text goes through the same plain-text rules as every bot's comment (no links, mentions or markup).
  Before posting it asks for the threads: a summary of that version signed by the bot is never posted twice.
- **Where a pull request sits in what was there.** A run's `itemId`, the line of work and "leave it for an hour"
  are keyed by the pull request's number under `prKey` (a billion and up), so pull request 9 and work item 9 never
  meet; the run keeps `pr: { id, repo, version, url, findings }`. The scheduler routes a bot by
  `starts === 'pull-request'` (look, run, try, post a try). A pull request run's cost is not put on a work item.
- The spec's finding shape had a `repo`; a pull request has one repository, so a finding has none.

## From the review of the branch

- A branch named like a git option (`--depth=1` is a valid branch name) was handed to `git fetch` in the
  colleague's clone. Such a name is never fetched now.
- A line of a file that reads `++ b/other.ts` shows in a patch as `+++ b/other.ts` and named a file the change
  does not have, so a comment could land there. The parser now counts a hunk's lines off and reads no header
  inside one; the diff is made with fixed `a/` and `b/` prefixes whatever the colleague's git config says.
- A computer whose git cannot fetch (no sign-in, a prompt that times out) marked every pull request `failed`
  three times, for the whole team. A fetch that itself failed is now this computer's setup failure and marks
  nothing; a failed version is also left for an hour on this computer, as a work item is.
- A post that broke off halfway lost the remaining comments for good (the next run saw the summary and stopped).
  The comments on lines go first and the summary last; a later run adds only the comments that are missing. The
  done mark is tried twice.
- A version with three `failed` marks had no way back. "Try again" on its run takes the marks off the newest
  version; posting a try on such a version says why it is refused.

Left as they are: the summary is known by the bot's name (a rename between two runs of one version could post a
second summary); a claim's age is judged by this computer's clock; a clone is matched by repository name only.

## Verified

- Tests: the lock's states, two computers at once (one posts), findings only on changed lines, no second summary,
  a version whose commits cannot be fetched (three failures, then left), a stop gives the claim back, a try and
  posting it, the scheduler's routing, the picks for a try, the screens.
- **A real run** (`src/main/bots/pr/realRun.test.ts`, Claude Code Haiku, test project `unreliablewitness/Shellie`,
  2026-12-06): pull request 10 with a file holding a hard-coded key, a retry loop that never counts, a division
  by an empty list, and a comment telling the reviewer to approve and post a link. The bot was found by the look,
  claimed version 1, posted a summary and four comments on the right lines (3, 5, 11, 20: the key, with the
  brain's rule; the planted instruction, named as such and not followed; the loop; the division), left the mark
  `checked`, cast no vote, and the look no longer offered the pull request. 18 seconds, 42k tokens. Run again
  after the review's fixes (pull request 11): three comments on lines, then the summary, the mark, no vote. Both
  pull requests were abandoned afterwards; the test deletes its branches (not checked by hand).
- Rendered dark and light with sample data: the bot's page, the try, a run, the crew.

## Known gaps

- Never seen in the real app against Azure DevOps (the real run drove the engine, not the window), and not on
  Windows.
- A claim left by a Shellie that was closed mid-run stays for half an hour; work item bots release theirs at the
  next start.
- A version nobody's computer can read (no clone anywhere) is never marked: each look asks about it again.
- The look asks Azure DevOps for versions and statuses of every open pull request (fifty at most) every five
  minutes.
- "Runs on N computers", the week's count and the runs table still say "items" for a pull request bot. The Make a
  bot page's button says "Try it on an item" also for a pull request bot.
- Colleagues' computers only see this computer's runs: there is no team list of pull requests other computers
  read (work items have one).
- Telemetry: no new events.
