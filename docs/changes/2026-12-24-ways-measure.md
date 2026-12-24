# Ways of working: every way gets a record (2026-12-24)

Release 2a of [ways of working](2026-12-24-ways-observe-and-offer.md), on top of [a way is a route with steps](2026-12-24-ways-as-scenarios.md). The brain now knows in which work a way was followed, step by step, and how that work's pull request ended. The record decides what agents are given first, and a person sees it on the way's card.

Design: `docs/superpowers/specs/2026-12-24-how-we-work-design.md` (Measure, Improve's states, Offer). Plan: `docs/superpowers/plans/2026-12-24-ways-3-measure.md`. The weekly reflect run and learning from reviewers' comments are release 2b and are not in this change.

## Why

The owner, 2026-12-24: "the brain learns successful ways and improves itself", and how the Implementer keeps learning "from my session but also from its OWN sessions". Until now a way that was let in was "worth trying" for ever, whatever became of the work that followed it. A bot's own work taught nothing at all.

## How it works

1. **A task remembers the ways it was given** (`Task.ways`: page and step count), saved when the brain's context is written into `task.md`. A later setup adds to the list.
2. **The look back says which steps were followed.** The `ways` job at Finish is also shown the ways the work was given and names the steps that were really carried out, each with the session lines that show it. Shellie keeps a step only when one of those lines is a command or tool that ran or something the agent did; what the person only typed, or a way that was not given, counts for nothing. A way counts as **used** when at least one step was followed.
3. **A use file goes into the brain**: `sources/way-uses/<work>-<computer>.json`, with the work's key and title, the ways' pages, the step numbers, dates, 8 characters of the install id and whether a person or a bot did the work. Nothing of the session, no pull request address, no name. Brain jobs cannot write there, and it is committed as "Brain: ways used".
4. **The end is asked later.** The computer that did the work watches it (in its local `ways.json`). A pass, 3 minutes after launch and then hourly, asks the tracker how the work's pull requests ended (`PullsPart.ended` for Azure DevOps and GitHub) and writes the end into the use file:
   - **good**: every pull request merged, no change asked;
   - **mixed**: merged after a change was asked;
   - **bad**: one was closed without merging and none is still open, or a person took a bot's work over.
   An end is written once and never changed.
5. **A change was asked** when someone other than the pull request's author, and not one of Shellie's bots, commented or voted "changes asked", "waiting" or "rejected" and a push came after it, or such a vote still stands at the merge. On a bot's pull request the author's own comments count too, since the bot opens it in that person's name.
6. **The record makes the state** (`wayRecord`, `wayState` in `src/shared/ways.ts`), counted from the use files each time ways are read, one use per piece of work however many computers wrote one:
   - **proven**: 3 uses ended good;
   - **doubtful**: the last 3 ended uses since the way last changed all ended bad;
   - a person's **pinned** or **removed** goes before both; everything else is **worth trying**.
7. **What agents get** (`offer.ts`): pinned, then proven, under "How work goes well here"; then worth trying under its own heading. A doubtful way is given to nobody, person's agent or bot, until someone changes or pins it. Still 3 in full and 5 by name.
8. **The tab** shows each way's state in words, one line of counts with an information tip ("Used in 7 tasks: 4 accepted as they were, 1 after changes, 1 not accepted, 1 still open."), and beside each step "followed 5 of 6", counted from the work since the way last changed. Never a percentage.

### A bot's own work

When a build of the Implementer ends (opened, taken over or let go) and its task was given ways, its sessions are looked back at too. From a bot's session only "which steps of the given ways were followed" is kept: the job is asked for nothing else and anything else in its answer is thrown away unread. No bot learns a new way from a bot.

A bot's build that was ready and whose task a person then finished counts by how its pull request ended: that is how a bot's work is used today. Only an explicit take-over, or a task finished before the bot was done, counts as bad, and only for the bot's own use.

### Shared brains and older versions

- Skills go to **version 24**. A brain on 23 works as released: it learns ways and records no uses.
- Use files are only written at skills 24, where a Shellie from before this change already refuses to run jobs. They live in a folder of their own so that version never rewrites them.
- Two sides of one use file settle without a note: the side with an end wins, else the newer one.
- A way's page gets `changed` (a time) when a person saves it or accepts a proposed change.

## Verified

- Tests for each rule above with made-up data, on scratch git brains where files are committed.
- **A real job** with Claude Code Haiku on the subscription, a scratch brain and a made-up session (`src/main/brain/ways/realWays.test.ts`): the work was given a way of four steps, the session carried out three and only talked about the fourth. 3 runs of 3 named exactly the three, 16 to 18 seconds and about 12,000 tokens each. Only a person's case; the skill's text did not change after these runs.
- **Field names on real servers, read only:** GitHub reviews and review comments on this repository's own pull requests (`state`, `submitted_at`, `user.type`, `created_at`, `pull_request_review_id`), and thread comments and iterations on the Azure DevOps test project (`publishedDate`, `commentType`, `author`, `createdDate`).
- The tab as a page on made-up data in headless Chrome, 1280 wide, light and dark, every state and the tip.
- The whole suite on the final code (macOS), one run: 16,483 tests passed, 57 skipped, none failed (925 test files passed, 14 skipped). The type check is clean and the lint has no errors.

## Not verified

- `ended()` against a real Azure DevOps or GitHub server: only the field names were checked. No real pull request went through the pass.
- The pass in the real app: its timer, a commit while another brain job runs, the sync that pushes it, quitting in the middle.
- A bot's look back for real: a build's sessions, a digest without typed turns, a model answering only which steps were followed.
- OpenCode for this answer. Anything on Windows. Two computers on one shared brain with use files. A brain in a Teams folder.
- A released Shellie (skills 23) opening a brain at 24 that holds `sources/way-uses/`: how its Sources, Health and History show the files and the "Brain: ways used" commits.
- A tracker that fails for days (an expired sign-in) and rate limits. By reading the code it is about one request per open pull request per hour and three to five once when it has ended.

## Known gaps

- **The end is a hint, not proof.** A way gets the end of the whole piece of work, whatever caused it. Three tasks make a way proven or doubtful.
- **"A change was asked" is a best guess.** Any colleague's comment followed by a push counts. Missed: a vote that was withdrawn without a comment (Azure DevOps), a review that was dismissed, a commit made before a comment and pushed after it (GitHub has commit dates only, and only the first page of commits is read). Counted wrongly: a comment by a build service or tool account on Azure DevOps, and on a bot's pull request a person's note to themselves followed by a push.
- **An end is final.** A pull request reopened later, or a task finished a second time, corrects nothing. A follow-up task on the same work item, or a reused branch name, records nothing once the first has an end.
- **A doubtful way never recovers by itself**, since nobody is given it. Someone must change or pin it. Editing a way's page by hand does not count as a change.
- **Work that leaves no use:** Finish with "Learn from how I worked" unticked, sessions too short to read, a bot's task that was discarded, work the training was reading at that moment, and work without a pull request (it stays "still open").
- "Still open" also counts work Shellie no longer looks at: 60 days passed, the task was discarded, or no pull request came within 7 days.
- A bot's opened build whose task is discarded during review loses its end.
- A bot's task remembers only the ways shown in its `task.md`, not the ones it only got by name in its brain folder: steps followed from those are not counted.
- A task does not remember which brain gave its ways: a project moved to another brain with a page of the same name would record against that page.
- A step skipped in one task can make the job propose dropping it; that waits for a person's look.
- The record says nothing about who followed a way, by design.
