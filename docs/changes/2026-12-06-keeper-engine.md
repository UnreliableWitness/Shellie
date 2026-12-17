# Brain keeper, step 2: the engine

Design: `docs/superpowers/specs/2026-12-06-bots-brain-keeper-design.md`. Plan:
`docs/superpowers/plans/2026-12-06-brain-keeper.md` (K2). Step 1 (`2026-12-06-keeper-azure-devops.md`) gave the
Azure DevOps reads. This step makes the keeper run; nothing on screen adds one yet (step 3), so no project has a
keeper until a `bots/<id>.md` page with `kind: keeper` is in its brain.

## How it works

- **The kind** (`src/shared/bots.ts`): `keeper`, creature snail, starts on a closed work item, reads the brain, the
  repos, work items and pull requests, writes a proposal, a question and tags. Its grant differs from Triage's, so
  each colleague ticks it once.
- **Tags per kind** (`src/shared/botTags.ts`): `tagOps(tags)` gives the claim, release, failed and done steps for any
  kind's three tags; Triage's functions are that for Triage's tags. `takeItem`, `release`, `writeTags` and `end` in
  `triage.ts` take the kind's tags, so both bots claim the same proven way. A stored run keeps its `kind`, so a claim
  left by a quit is given back under the right tags.
- **The look** (`keeper/keeper.ts` `lookClosed`): closed items since the bot's date, oldest closed first. For each,
  Shellie reads its pull requests and comments and decides without a model (`keeper/qualify.ts`): a merged pull
  request no run has read, or at least 4 comments from 2 people (a bot's own comment is nobody's word). An item with
  neither is **not touched in Azure DevOps**: it is remembered on this computer (`bots.json`, `keeper.mark` and
  `keeper.passed`). The mark moves up over passed items at the head of the list, so what is remembered stays small.
- **One run** (`keeperItem`): claim (`brain-checking` + `brain-checking-<6 hex>`), check again that something is left
  to read, the run folder (Triage's, plus `prs/<id>.md` per merged pull request: title, description and
  `git diff <target before the merge> <merge commit>` from whichever local repo has both commits, cut at 60 000
  characters), the agent, the check, the brain's keeper file, then `brain-checked`. Failures count as Triage's:
  the second leaves `brain-check-failed`.
- **The check** (`keeper/report.ts`): the page is a `wiki/**.md` page and nothing else; `before` is in it exactly once
  (or the page is new and `before` is empty); something changes; `after` at most 4 000 characters, `why` at most 300;
  at least one line of evidence is really there (a pull request the run was given, a file in a repo, or words that
  are in the item or a comment). The section is read from the page, never taken from the model.
- **In the brain** (`brain/keeper.json`, `src/shared/botKeeper.ts`, `keeper/store.ts`): the pull requests read, the
  proposals and the questions. One merge rule for the brain's sync: both sides' lines; a pull request read twice
  keeps the earlier reading; of two answers to one proposal the first stands. A proposal is not stored when an open
  one already changes the same section of the same page from the same item or pull request. `answerProposal`
  (used by step 3) applies an accepted change only while `before` is still in the page exactly once, and never
  outside `wiki/`; page and answer go in one commit, `Brain: bot keeper, <page> from #<item>`.
- **Never half-done, never written over** (after a fresh review of the branch): the keeper's file is read, changed
  and committed inside the brain's git queue (`commitMade` in `pages.ts`), so what a sync brought meanwhile stays; a
  commit that fails puts the files back; a keeper file this Shellie cannot read (a newer Shellie's) stops the keeper
  instead of being replaced by an empty one, and a merge takes it whole. At accept the page must be a plain file
  under exactly that name with no link on the way, and the change within the keeper's limits (`before` 2 000,
  `after` 4 000).
- **The scheduler**: `nextStep` gives every bot that may run; each looks for its own kind of work, the items wait in
  one line, and the run is its kind's. A try is Triage's only.

## Where it differs from the design, and why

- One file `brain/keeper.json` instead of `bots/keeper/record.json` and a file per proposal: `bots/` is read as
  committed pages, `brain/` is where the shared files with a merge rule live, and one rule is easier to get right.
- The design sent a question "to the brain's open questions". There is no such list in a brain; questions are kept
  in the keeper's file beside the proposals, for step 3 to show.
- The plan marked an item that qualifies on nothing as `brain-checked`. The design says such an item is not
  touched, and that is what was built (the mark above). Only an item whose pull requests were read for another item
  between the look and the run gets `brain-checked` without a model.

## Verified

- Unit and stand-in server tests: the merge, the duplicate check, applying a proposal, what qualifies, every result
  of the report check, the store (one commit, History does not show the record), the run folder with pull requests,
  the look and the mark, one run in each outcome, the scheduler with bots of two kinds.
- **A real run**, 2026-12-06, `SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/keeper/realRun.test.ts`
  on `unreliablewitness/Shellie`: `itemPullRequests` read the really linked, merged pull request 8 of item 194; a
  new Issue (195) was closed, found by the look on its closed date, claimed, run and tagged `brain-checked`. Haiku
  proposed the right change to the right section, with the item's words, the pull request and the file as evidence,
  in 10 seconds and 40 728 tokens, and ignored the instruction planted in the item. The brain page was unchanged.

## Known gaps

- A person who takes `brain-check-failed` or `brain-checked` off an old item by hand is not seen once this
  computer's mark is past it. "Check again" in step 3 has to queue the item itself.
- When the done tag cannot be written after the brain has the result, the item runs once more; a second question is
  not recognised as the same one (proposals are).

- In that real run the item's pull request was a stand-in pointing at a local repo: a clone of the test project's
  repo was not made. A real linked pull request's diff on a colleague's clone is not seen for real yet.
- No screens: proposals and questions wait in `brain/keeper.json` unseen until step 3; a keeper's run shows in the
  runs list as "posted" with no comment.
- Failure counts and the one-hour skip are per item, not per bot: an item Triage failed on is skipped by the keeper
  for that hour too.
- A discussion that grows after the keeper passed a closed item is not looked at again.
- Whether a reopened item keeps `ClosedDate`, and OpenCode models as a keeper, are untested.
