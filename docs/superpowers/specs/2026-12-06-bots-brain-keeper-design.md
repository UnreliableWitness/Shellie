# Bots: the Brain keeper (design, 2026-12-06)

Status: written from the conversation with the owner on 2026-12-06; waits for the owner's approval. Builds on
`2026-12-05-bots-design.md` (bots, Triage) and uses its words.

## Why

A project's brain goes out of date the moment work is done that it does not know about. The owner asked for "a bot
that improves the State of the brain of a project", liked the idea of a keeper that learns from finished work, and
set three things: it "should not depend on triage", it must not run more than once on the same work item or pull
request, and (agreed) the lock is a tag in Azure DevOps.

## Goals

- When a work item is closed, the brain learns what was decided or built there, if it did not know it yet.
- A person stays in charge: the keeper proposes, a colleague accepts, edits or declines.
- One run per work item, one reading per pull request, whichever computer does it.
- The team can see whether the brain is getting better.

## Non-goals (this change)

- Rewriting, merging or deleting pages; tidying wording.
- A pass over pages whose code changed without a work item (later, step 3).
- Anything that needs Triage: the keeper reads no bot's output as evidence.

## Anti-goals

- A keeper that edits the brain by itself.
- Proposals nobody can check: every one points at the item, a comment or a file with its lines.
- A stream of proposals: "nothing to add" is the usual result and is quiet.
- A second or third bot comment on work items.

## Approaches

1. **Learn from closed work items (picked).** Started by a closed item with a merged pull request or a real
   discussion. Adds knowledge at the moment it exists. Needs a new trigger and a new kind of write.
2. **Weekly tidy-up report.** Contradictions, orphan pages, pages older than their code. Cheaper and safer, but it
   finds mess and adds nothing. Kept as a possible later kind.
3. **Feed on Triage's "missing" lines.** A neat loop, but the owner ruled it out: a project must be able to run the
   keeper alone.

## How it works

### The kind

`keeper` in `BOT_KINDS`: creature `snail`, trigger `closed-work-item` (new), reads `brain`, `repos`, `work-items`,
`pull-requests` (new), writes `proposal`, `question`, `tags` (the first two new). Its grant differs from Triage's, so
every colleague ticks once before it runs on their computer. Its page in the brain (`bots/<id>.md`) holds the job in
the team's words, with a `since` date: items closed before it are never taken.

### Which items qualify (decided by Shellie, no model)

A closed work item, closed since `since`, without the tags `brain-checked` or `brain-check-failed`, that has

- a linked pull request that is merged and not yet in the keeper's record (below), or
- a real discussion: at least 4 comments from at least 2 people.

Oldest closed first, at most 20 per look, as Triage. An item that qualifies on nothing is not touched at all.

### One run per item, one reading per pull request

- **Claim.** As Triage's: a tag with a unique mark (`brain-checking-<6 hex>`) is put on the item behind its revision
  and read back; only the computer whose mark is there runs. A claim older than the run's time limit counts as
  abandoned.
- **Done.** The claim is replaced by `brain-checked`, whatever the result. Reopening and closing the item again
  starts nothing. "Check again" in Shellie takes the tag off.
- **Failed.** Retried once, then `brain-check-failed` and left alone.
- **Pull requests.** Each run writes the pull requests it read into the keeper's record in the brain
  (`bots/keeper/record.json`: pull request id, item id, date). A pull request already there is left out of a later
  run; an item with nothing else left gets `brain-checked` without a model run.
- **Safety net.** The record syncs with a delay. Before a proposal is stored, Shellie drops it when an open proposal
  already changes the same section of the same page from the same source.

### A run

1. The run folder, read-only as Triage's: `item.md` (the item, its comments), `prs/<id>.md` (title, description and
   the changed files with their diffs, cut to a size limit), `brain/`, `repos/`.
2. The agent works out what was decided or learned, finds the brain pages on that area, and compares.
3. It writes `report.json` with exactly one result:
   - `nothing`: the brain already says it, with the page that does.
   - `proposal`: one page, one section (or one new page): the text before, the text after, a one-line reason, and
     the evidence (item, comment, file and lines).
   - `question`: one question the item raises and nothing readable answers, with where it came from.
4. Shellie checks it line by line, as `checkReport` does: the page and section exist (or the page is new), "before"
   is really in the page, every pointer is there. A proposal that fails a check is thrown away and the run says why.
5. Nothing is written to the work item except the tags.

### Proposals and questions

- Stored in the brain (`bots/keeper/proposals/<id>.json`), so a shared brain carries them to every colleague.
- Shown under "Waiting for you" on the Bots page and on the brain: before and after, the reason, the evidence,
  **Accept**, **Edit first**, **Decline** (with an optional reason).
- Anyone on the project may accept. Accepting applies the change to the page as an ordinary brain change with the
  keeper named as its source; the first answer wins and is shared.
- A question goes to the brain's open questions, where the Brain tab already lets people answer.

### What the team sees

- The keeper's card in the crew, with per week: items checked and how many the brain already covered; proposals
  accepted against declined; questions asked against answered.
- Its runs in the same list as every bot's, with the run log.

### Usage and limits

As every bot: the colleague's own agent and model, the day's limit and the per-run ceiling, the same lock-down.

## Testing

- Unit: which items qualify; the claim and the tags (against the stand-in server and, as Triage's, for real on the
  test project); the record and the duplicate check; each result of the report check.
- A real run on `unreliablewitness/Shellie` with a closed test item and a merged pull request, to the stored proposal.
- Screens: the proposal card in each state, both themes.

## Build order

1. The trigger, the claim and tags, the record, the run with `nothing` and `proposal`, the proposal card and Accept.
2. Questions.
3. Pages whose code changed without an item.

## Decisions made without the owner (to check while reading)

- Anyone on the project may accept a proposal (not only a page's last editor).
- An accepted proposal leaves no comment on the work item.
- "A real discussion" is 4 comments from 2 people.
- One check per item ever, with "Check again" by hand.
- The keeper is not offered until a project has a brain; it does not need Triage.

## Left to the builder

- How proposals in the brain are synced and merged when two colleagues answer at once (dreams' brain proposals are
  per person and local today, so this is new).
- How a merged pull request's changes are fetched and cut to size.
- The words of the prompt and of the proposal card.
