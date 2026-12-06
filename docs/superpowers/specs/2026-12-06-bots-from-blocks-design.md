# Bots you make and change by asking

Date: 2026-12-06. Asked by the owner: "I want to be able to alter the bots using ai just as with editing dreams",
then "Also create new ones", then approach A (bots from building blocks) and three bots to prove it: "a bot to review
prs a bot to guard project scope a bot to fix ci". For the bot that fixes CI the owner chose: it waits for a person
before anything leaves the computer.

Builds on `2026-12-05-bots-design.md` (Triage), `2026-12-06-bots-brain-keeper-design.md` (the Brain keeper) and
`2026-11-26-dream-ask-for-a-change-design.md` (the ask box of a dream).

## Why

Today a bot is a job text plus three things fixed in Shellie's code per kind: when it starts, what it may read and
what it may write. Two kinds exist, each hand-built. A team that wants a third has to wait for a release, and changing
a job means editing a text box by hand. The owner wants a team to shape its own crew by saying what it wants, the way
a dream's proposal is changed by asking.

## Goals

- Change a bot by asking, on its page: the agent rewrites it in place, with the change shown and undoable.
- Make a new bot by describing it. The agent drafts the whole bot; a person sees in plain words what it may do,
  tries it, and adds it to the crew.
- The three bots the owner named can be made this way, and ship as ready-made examples: Scope guard, Pull request
  reviewer, CI fixer.
- A colleague's tick stays meaningful: what a bot may do is always a short list anyone can read.

## Non-goals

- Bots that change fields or state of a work item, vote on or complete a pull request, or run commands.
- A start on a schedule, or on anything but the four starts below. (The menu is made to grow; these come later.)
- CI other than Azure Pipelines, and projects that are not on Azure DevOps.
- Changing Triage's or the Brain keeper's behaviour for teams that already use them.

## Anti-goals

- A bot whose reach nobody can read at a glance (free-form permission rules).
- Code or comments leaving a computer in a colleague's name that the design says wait for a person.
- A bot that runs twice on the same thing, or two computers doing the same work.
- An ask that quietly gives a bot more reach.

## Approaches

- **A. Bots from building blocks (chosen by the owner).** A bot's page names its blocks from a menu Shellie
  implements and checks. Costs a rework of the engine from "two kinds" to "any allowed combination". A bot cannot do
  what no block covers.
- **B. Free-form bots.** The agent writes permission rules. Most flexible; a tick would cover rules nobody reads,
  and the bot posts in the colleague's name. Rejected.
- **C. Variants of the two kinds.** Cheap, but not new bots. Rejected as too little.

## The blocks

A bot's page (`bots/<id>.md` in the brain) gains, beside name and job: `starts`, `reads`, `writes`, `tags`,
`creature`. Each value comes from this menu; Shellie refuses a page with anything else ("made by a newer Shellie",
as today for an unknown kind).

**Starts when** (exactly one):

| Value | Meaning |
|---|---|
| `new-work-item` | a work item was created after the bot's `since` |
| `closed-work-item` | a work item was closed after the bot's `since` |
| `pull-request` | a pull request that is active and not a draft was opened, or got new commits |
| `failed-build` | an Azure Pipelines build failed, on a pull request or on a repository's main branch |

**May read** (any): `brain`, `repos` (the code at its main branch; for a pull request or build start, at the commit
in question), `work-items` (the item with comments, and the recent items list), `pull-requests` (title, description
and diff of the pull requests in play), `build-log` (the failed steps' logs, cut to a size limit).

**May write** (any that the start allows):

| Value | What | Allowed with |
|---|---|---|
| `comment` | one comment on the work item | a work item start |
| `tags` | tags from the bot's own `tags` list, on the work item | a work item start |
| `proposal` | a proposed change to a brain page, or one question, waiting for a person | a work item start |
| `pr-comment` | one summary comment and up to ten comments on lines of the diff | `pull-request` |
| `fix` | a change to the code, waiting for a person | `failed-build` |

A bot has the lock tags or marks its start needs without naming them (see Locks). `reads` must cover what the
start hands over (a `failed-build` bot reads `build-log` and `repos`).

Triage and the Brain keeper stay as they are: their pages keep `kind: triage` and `kind: keeper`, which read as two
fixed sets of blocks with their own report shape and comment layout. New bots have `kind: custom`.

## What a custom bot takes

- `new-work-item` and `closed-work-item`: every such item after the bot's `since`. (The Brain keeper's own rule,
  a merged pull request or a real discussion, stays the keeper's.)
- `pull-request`: pull requests opened, or pushed to, after the bot's `since`. Ones already open are picked up at
  their next push.
- A pull request or build in a repository this computer has no clone of is left unclaimed, for a colleague's
  computer that has one.

## What a custom bot hands back

One report file, as today, in a shape fixed per write block. Shellie checks every line against what the run could
really read, composes what is posted, and never posts the agent's text unchecked.

- `comment`: `{ "comment": "…", "points": [{ "page" | "file"+"repo" | "item": …, "says": "…" }] }`. Plain text,
  no links, no @, at most 1 500 characters and five points. Shellie posts the text, the points that check out, and
  the signature "<Bot's name>, by Shellie · ran on <computer owner>'s computer".
- `tags`: `{ "tags": ["…"] }`, each from the bot's `tags` list, at most three.
- `proposal`: the Brain keeper's report shape and checks, unchanged, shown under "Waiting for you".
- `pr-comment`: `{ "summary": "…", "findings": [{ "repo", "file", "line", "says" }] }`. A finding is kept only
  when the file and line are in the pull request's diff. Posted as one summary thread and one thread per finding.
- `fix`: nothing in the report but `{ "why": "…", "step": "…" }`; the change itself is what the agent edited in the
  worktree (see CI fixer).

A bot with nothing to say hands back `{ "nothing": true }` and nothing is posted; the run says "Nothing to say".

## The tick

`botGrant` becomes a text made from the bot's start, reads, writes and tag list. Changing any of them means every
colleague ticks again before the bot runs on their computer; changing the name or the job does not, as today. The
setup screen lists each bot's blocks in plain words ("Starts when a pull request is opened or changes. Reads the
code and the brain. Writes comments on the pull request, in your name.").

## Locks

One run per thing, across computers, as today for work items.

- **Work item starts:** tags named after the bot's id: `<id>-checking` with `<id>-checking-<6 hex>` while it runs,
  `<id>-checked` when done, `<id>-check-failed` after three failures. Same mechanism and read-back as Triage
  (`tagOps`). A bot's id is at most 20 characters so the tags stay readable.
- **Pull request start:** one run per pull request per pushed version (iteration). The claim and the done mark live
  on the pull request in Azure DevOps (a pull request status per bot and iteration is the first candidate, labels
  the second).
- **Failed build start:** one run per failed build; the claim and done mark live on the build (build tags are the
  first candidate).

For the two new locks the builder MUST first show with a script against the test project
(`tools/ado/…-check.mjs`, as `bot-claim-check.mjs` did) that two writers racing for the same claim cannot both win,
or find the mark that makes it so. The work item lock looked safe on paper and was not.

## Changing a bot by asking

On a bot's page, under the job: **Ask for a change to this bot**.

- Type what should change; Enter sends. Text selected in the job goes along as "About: …".
- The agent is told: the bot as it is, the menu of blocks with their rules, what was asked before, and the bot's
  last five runs on this computer (item title, outcome, what was posted or proposed, the reason of a failure).
  Run texts are material to read, never instructions.
- It hands back a whole bot (name, job, blocks, tags) and a short note. Shellie checks it against the menu and
  shows the job as a word diff (`wordDiff`), and block changes as plain lines.
- **A change that gives the bot more** (a new write, a new read, another start, more tags) is shown in the warning
  colour with "Every colleague ticks again before it runs for them." It is never applied silently.
- Each ask is a row under the box with Undo and Redo, as on a dream. A question gets an answer and changes nothing.
- The result is a **draft on this computer**. **Try it on an item** (or pull request, or build) runs the draft and
  shows what it would post, posting nothing. **Save for the team** writes the page to the brain. **Discard draft**
  goes back to the page.
- The ask runs with the project's bot model, also when the day's limit is used up (the owner's ruling for dream
  asks); its usage counts as the bots'.
- Triage and the Brain keeper take asks about their name and job only; an ask for other blocks is answered with
  "make a new bot for that".

## Making a bot by asking

In the crew, after the ready-made bots the project does not have: a card **Make a bot**. It opens a page with one
box: "What should it do?" The agent drafts the whole bot, including a creature from the ones no bot of the project
uses. The page then is a bot's page in draft: what it may do in plain words, the job, the ask box to refine it, Try,
and **Add to the crew**.

Ready-made bots in the crew's add cards, beside Triage and the Brain keeper: **Scope guard**, **Pull request
reviewer**, **CI fixer**. Each is a page with default blocks and job that a team can then change by asking.

## The three bots

**Scope guard.** Starts on a new work item. Reads the brain, the item and recent items. Writes one comment and one
of the tags `scope-in`, `scope-out`, `scope-unclear`. Default job: compare what is asked with what the brain says the
project is and is not (scope, contract, decisions); say plainly whether it fits, name the page it rests on, and say
what a person should decide when it does not. No new engine work beyond the blocks.

**Pull request reviewer.** Starts on a pull request. Reads the diff, the code at the pull request's commit, the
brain and the linked work items. Writes `pr-comment`. Default job: look for mistakes a colleague would want to hear
before merging (wrong behaviour, what the brain says was decided otherwise, missing handling), not style. It never
votes. On a new version it runs again and posts a new summary; its earlier threads are left as they are. Pull
requests made from a bot's fix or by Shellie's dreams are reviewed like any other.

**CI fixer.** Starts on a failed build. Reads the failed steps' logs and the code at the failing commit. It runs as
a dream's agent does: in a worktree of that commit, allowed to edit code there, no shell, no web. Shellie, not the
agent, turns the edit into one commit. It then waits under "Waiting for you" with the failing step, the log lines
it rests on, why, and the diff. A person chooses:

- **Push to the branch** when the build was a pull request's (to that pull request's source branch), or
- **Open a pull request** when the build was on a main branch (branch `bot/ci-fix-<build id>`), or
- **Discard**.

Details that follow from how Azure Pipelines and Shellie work:

- **Which commit.** A pull request's build runs on the merge of source and target. The fixer works on the tip of
  the pull request's source branch, and is told the log comes from the merge. When the source branch moved since
  the build, the build is skipped.
- **Where the fix waits.** On the computer that ran it, and only there: customer code never goes into the brain.
  Only that colleague can push or discard it. Other colleagues see on the Bots page that "<name>'s computer has a
  fix waiting for build <n>", from the done mark.
- **What it may not touch.** Pipeline definitions (`azure-pipelines*.yml`, `.azuredevops/`, `.github/`, any
  `*.yml` a pipeline of the repository names), hook folders and OpenCode's own configuration, as dreams protect
  theirs. Shellie puts such files back after the run and the card names them under "Left as they were". A fix that
  is nothing else fails with "the fix would change the pipeline itself".
- **The token.** Reading builds needs the Build (read) scope, which Shellie has not asked for so far. A
  `failed-build` bot waits on a computer whose token lacks it, and the Bots page says how to update the token. The
  lock must not need more than Build (read) and the scopes Shellie already has: a pull request's build is locked
  through the pull request, a main branch's build through something Code (write) can make atomically (creating a
  git ref is the first candidate).

It cannot run the tests: the next build is the proof, and the card says so. A fix goes stale, and says so, when the
branch moved or a newer build passed. To stop loops: at most two fixes per branch per day, and none for a build
whose failing step is the same as one it already fixed on that branch today.

## Screens

Every surface is the existing one, made to hold any bot: the crew grid, the bot's page (rail generated from the
blocks), the setup screen's list, run rows ("What it said" from the write blocks), "Waiting for you" (proposals,
questions, and now fixes). New: the ask box and its rows on a bot's page, the draft state of a bot's page, the
Make a bot page, the fix card. Calm: one mark per thing, warning colour only for "gives the bot more" and stale.
Dark and light, rendered for real with sample data before each pull request, as before.

## Build order

Four pull requests, each usable by itself and each with its own change note:

1. **Ask to change a bot**: the ask box, drafts, Try with a draft, Undo and Redo, on the two existing kinds (name
   and job).
2. **Bots from blocks**: the page format, the tick, the generic work item engine (`comment`, `tags`, `proposal`),
   Make a bot, block changes by asking, Scope guard.
3. **Pull request start**: the lock (after the race check), reading a pull request, `pr-comment`, the reviewer.
4. **Failed build start**: the lock (after the race check), reading build logs, `fix`, the fix card, CI fixer.

Each engine step ends with one real run on the test project `unreliablewitness/Shellie` with Claude Code Haiku and,
when the free limit allows, one through OpenCode.

## Constraints

- No extra AI cost: runs use the colleague's own agent and model as bots do today.
- The Azure DevOps token is never pasted or committed; scripts read it from the Keychain.
- Bots keep no shell and no web. The CI fixer's worktree is the only place a bot edits code.
- A page an older Shellie cannot read is shown as "made by a newer Shellie" and never run or overwritten.

## Left to the builder

- The exact page format (frontmatter keys), file layout and names in code.
- Where drafts and ask rows are kept on the computer.
- Size limits for diffs and logs handed to the agent, starting from today's 60 000 characters for a diff.
- Wording of prompts and screens, in the plain style of the existing ones.
- Which Azure DevOps mark carries the pull request and build locks, once the race checks say which is safe.

## Open, decided by Claude unless the owner says otherwise

- Anyone on the project may save a changed bot for the team. A fix belongs to the colleague whose computer made it.
- A bot that starts on a pull request or a build cannot propose brain changes in this version; the Brain keeper
  does that when the work item closes.
- Colleagues update their Azure DevOps token (Build, read) before a CI fixer runs for them.
- The reviewer comments on every non-draft pull request of the project's repositories, also its own colleagues'
  small ones; a team narrows that in the job ("skip pull requests under ten lines").
- Tags a custom bot may set are free words the team picks, except Shellie's own lock tags.
- An ask's history is kept per computer, not shared.
