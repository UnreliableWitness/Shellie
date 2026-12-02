# Dreams update the brain

Date: 2026-12-02. Builds on `2026-11-20-dreams-design.md`, `2026-11-21-dreams-per-project-design.md` and
`2026-11-26-dream-ask-for-a-change-design.md`. Calls marked *(call)* were made by Claude and not asked; the owner can
overturn any of them.

## Why

The owner: "Dreams should update the brain and not just create rules and skills. This is super important." And: "I
want to see dreams that propose fixes and updates based on sessions. New info may be added by eg changing
application code and made decisions."

Today a dream reads a repo's recent task sessions and proposes changes to the repo's `.apm/` skills, rules and agents
only. What the work taught about the project itself (a decision and its reason, how a component now behaves after a
code change, a brain page the work proved wrong) stays in old sessions. The brain gets it only through the Finish
option "Save what this task taught into the brain" (`/lessons`), which is off by default, sees one task at a time
and writes lesson pages, never fixes existing ones.

## Goals

- A dream also proposes changes to the project's brain wiki: **fixes** (a page the sessions or the code show to be
  wrong or out of date) and **updates** (new facts, decisions with their reason, how a component works now).
- The material includes what the tasks **changed in the code**, not only what was said, so a fact visible only in a
  commit can be learned.
- The owner reviews brain proposals the way they review rule proposals: on the same dream result, with evidence and
  the diff, drop and undo, ask for a change.
- Kept brain proposals land in the brain as ordinary brain commits, and through it reach a shared brain's members.

## Non-goals

- Dreaming over the brain's `sources/` to re-capture documents (that is `/capture`, `/sync`, `/lint`).
- A whole-brain audit. A dream checks the pages the night's material touches, not every page *(call: bounded cost)*.
- Changing the Finish option `/lessons`; it stays as it is.
- A dream on Claude Code. Dreams stay on the dreaming model through OpenCode.

## Anti-goals

- Anything reaching the brain without the owner's review. A brain proposal is a proposal.
- Brain proposals invented to fill a quota, or resting only on what the agent said. The rule that a proposal rests on
  real evidence stays.
- A dream that breaks the brain's own rules: its agent writing `sources/`, `index.md`, `brain/state.json` or
  `book.json` (only Shellie writes those, on Add to the brain), pages without a source, or commits that Health then
  lists as "edited outside a capture".
- Session or brain text leaving the machine except to the dreaming model, as today.

## Approaches

- **A. Brain proposals inside the existing dream (chosen by the owner).** The same run gets a worktree of the brain
  and proposes brain changes beside `.apm/` ones; one result, one review. Costs: the runner, the result and the
  screen handle two git repos.
- **B. A separate brain dream.** Its own run and result, reviewed in the Brain view. Simpler per piece, but the same
  sessions are read twice on the dreaming licence and review happens in two places.
- **C. No review.** A dream queues `/lessons`-style jobs that write straight into the brain. Quickest, but it does
  not propose, and the owner asked for proposals.

## Design

### 1. Which brain

The brain of a dream's repo is the brain of the repo's project (`brainForTask(brains, connectionId, project)`, the
lookup a task uses). No brain, an archived brain, or a shared brain whose skills are newer than this Shellie knows:
the dream runs as today, without the brain part, and the result says nothing about the brain *(call)*.

### 2. Setting it on

- Per repo in the dream setup (step 4), a tick **"Also propose brain updates"**, shown only when the repo's project
  has a brain, with the brain's name. Default on for a repo ticked from now on *(call: the owner called this super
  important)*.
- Ticking it is a **widening**: brain pages are sent to the dreaming model, and brain pages can hold customer
  documents. The panel's sentence adds "…and the pages of the <name> brain" and the switch needs the tick again,
  as any widening does. Unticking applies at once.
- For setups that are already on: Dreams and the setup screen show one line, "Dreams can now update the brain.
  Turn it on per repo", until the owner has seen the setup screen once *(call)*. Nothing turns on by itself.
- Stored as `brain: boolean` beside the repo's other dream settings (dreaming is stored per project since
  `2026-11-21-dreams-per-project`; the builder follows the current shape); older settings read as false.

### 3. Material

Beside the session digests the dream already writes into its data folder:

- **Merged code changes per task** (`tasks/<task>.code.md`). **Only code merged into the repo's PR target counts
  as true** (owner's choice): a task's work once it reached the PR target, as its commits there (merged, rebased or
  squashed), with subject, date and a stat, then the diff, cut at a fixed size per task and in total *(call: the
  builder picks the caps, in the spirit of `DIGEST_MAX`)*. How the merged commits are found (the pull request's
  merge Shellie stores, the branch's commits reachable from the target, a squash commit) is left to the builder.
  An open, unmerged task has no code file: its sessions can still give decisions and lessons, but no fact about
  how the code works. Generated files, lock files and binaries are listed in the stat, not diffed.
- **The brain**, read in place through a worktree (section 4), with `index.md` as the map.
- The index lists for each task whether code is attached.

What starts a dream: new developer turns in a task, as today, and **a task merged into the PR target since the
last dream** (with the brain tick on) *(call: a task's code usually reaches the target after its last turns, so
without this the merged code would never be read)*. A task dreamt only for its merge gets the brain part only
(no rule proposals), with its sessions as context.

**One catch-up.** The first dream of a repo after its brain tick is turned on reads its last `MAX_DREAM_TASKS` tasks
again, sessions already covered included, once, so the brain learns from the work that was dreamt before this
existed *(call)*. The catch-up proposes for the brain only: those sessions were already dreamt for rules, and
dreaming them again would propose what was kept or rejected before *(call)*. Stored as `brainSince` on the repo's
dream state; it counts against the day's limit like any dream.

### 4. The run

- A second worktree, of the brain, on a branch `dream/<date>-<n>` from the brain's current HEAD, under
  `<userData>/dreams/<repoId>/<id>/brain`. The brain's lock is not held during the run (the brain keeps working).
- The OpenCode config allows edits in the brain worktree's `wiki/` only. After the run Shellie reverts anything else
  there (`sources/`, `index.md`, `log.md`, `brain/`, `book.json`, `.claude/`, `SCHEMA.md`), as it reverts paths
  outside the allowed folders in the repo today.
- **The propose prompt** (version 5) gets a brain section: read `SCHEMA.md` and `index.md` first and follow the
  schema for page names, frontmatter and links; look for
  - a decision taken in a session, with its reason (`decision-*` pages, as the schema names them);
  - a fact the code changes establish that the brain lacks or states differently (how a component works now, a new
    component, a renamed thing);
  - a brain page the sessions or the code show to be wrong or out of date: fix it in place, do not add a second page;
  - a lesson learned by doing (the `/lessons` kinds).
  Check claims against the repo worktree, which is at the PR target. New proposal kinds:
  `new-page`, `changed-page`, `fix-page` *(call: three, so the result can say "fixes" apart from "adds")*, and
  `conflict`. Each proposal's files are in the repo or in the brain, never both.
- **Fix or conflict** (owner's choice). A page that rests on a customer document (its `sources` are of type `sow`,
  `deck`, `doc`, `transcript` or `wiki-page`) is never rewritten by a dream when the work contradicts it: the dream
  proposes a `conflict` instead, writing no page, with the page, what the document says, what the code or session
  shows, and the evidence. It may be a scope change, and that is the owner's to settle. A page the work itself
  produced (sources of type `task`, `note`, a lesson, a component page with no document behind it, or an earlier
  dream note) is fixed in place. A page with both kinds of source is a conflict *(call)*. The conflict's text goes in
  the report; Shellie, not the dream, writes it into `brain/conflicts.json` on Add to the brain, in the shape `/lint`
  writes, so it appears in the brain's Settle view.
- **What pages cite** (owner's choice). Pages a dream writes or fixes cite one **dream note**,
  `sources/<date>-dream-<repo>-<id>.md`: Shellie picks the name before the run and gives it to the dream, which
  cites it in each page's `sources` frontmatter (beside any source the page already had). The note itself is
  written by Shellie on Add to the brain (section 5); the check run does not count the not-yet-existing file
  against a proposal.
- **Evidence** for a brain proposal: at least one developer quote (as today) **or** at least one commit from the
  material, named by its full hash and the task. Shellie checks a commit the way it checks a quote: it must be one of
  the commits written into that task's code file. An agent quote alone is not enough *(call: what the agent says
  about the code may be wrong; the commit is not)*. Rule proposals keep their rule: a developer quote.
- **The check run** reads the brain proposals too, against a `brain-changes.diff` written as `changes.diff` is, and
  judges them against the brain as it was before the run; it fails a brain proposal that repeats or contradicts
  another page, breaks the schema, or claims what its evidence does not show. Still read-only, enforced the same
  two ways, on both worktrees.
- Shellie commits each passing brain proposal on the brain's dream branch, one commit each, hooks off, subject
  `Brain: dream: <title>` so Health counts it as the brain's own work.
- `MAX_PROPOSALS` is per target *(call: brain proposals must not crowd out rules, or the other way around; the builder
  sets the brain cap)*.
- The secret scan the brain applies to sources (`findSecrets`) runs on every brain proposal's added text; a hit fails
  that proposal with a fixed phrase, never the value.
- Asks ("ask for a change") work on brain proposals: the ask run gets the brain worktree with the same permissions.

### 5. The result and its ending

The result screen shows two groups, **Skills and rules** and **Brain**, each with its proposals, evidence (quotes as
today; a commit as its subject, short hash and task, opening the commit's diff), drop, undo and ask. A group with no
proposals is not shown.

```
Dream 2 Dec · Portal                                      [Discard dream]

Skills and rules · 2 kept                 [Create pull request]  Change with an agent
  ▸ Run the migrations before the API tests        new rule
  ▸ …

Brain · Portal brain · 3 kept                          [Add 3 to the brain]
  ▸ Invoices are rounded per line since #812       fix page   component-billing
  ▸ Why we chose Service Bus over polling          new page   decision-…
  ▸ …
```

- **Add to the brain** (`dream:toBrain`): under the brain's lock and `gitMutex`, Shellie commits whatever is dirty in
  the wiki as an outside edit (as a job's `beforeJob` does), then cherry-picks the kept brain commits onto the brain's
  HEAD in order. A proposal that does not apply (the page changed since the dream) is skipped and stays in the result,
  marked "The page changed since; ask for a change or drop it"; the rest go in *(call)*. In the same commit as the
  last one Shellie writes:
  - the **dream note** in `sources/`, content type `dream` (new, listed where the other types are), holding only
    the evidence of the kept brain proposals: each title, its developer quotes, and its commits' subjects and short
    hashes with the task's name. No session text beyond the quotes and no diffs enter the brain, so none reach a
    shared brain's members. The note passes the source secret scan and is recorded as captured in
    `brain/state.json`, so `/lint` does not call it uncaptured;
  - each kept `conflict` into `brain/conflicts.json`.
  Then Shellie rebuilds `index.md`, writes one `log.md` line naming the pages, and does what it does after a capture
  (book placement for new pages, the shared brain's sync). Failures are fixed phrases.
- The groups end apart: the repo group by Create pull request, Push branch or Change with an agent as today; the brain
  group by Add to the brain. **Discard dream** discards whatever is still open. The dream closes, and its worktrees
  and branches go, when both groups are done *(call: the owner may want the pull request before the brain, or not at
  all)*. Dropped brain proposals are remembered as rejected, as rule proposals are.
- The journal line names both: "2 kept, pull request !9 · 3 added to the brain".
- Home's band and the Dreams list count brain proposals with the rest.
- The startup sweep also removes brain dream worktrees and `dream/…` branches in a brain that no open result names.

### 6. Cost, telemetry, docs

- The limit and the ledger level `dream` are unchanged; the catch-up and the larger material count like any dream.
- Telemetry: `dream.result` gains `brainProposals` and `brainKept` (counts); a new `dream.to_brain` (counts,
  outcome). Listed in `docs/telemetry.md`.
- A change note in `docs/changes/`.

## Constraints

- Platform: every path, git and spawn through the existing helpers (`core.longpaths`, the `Platform` interface).
- The brain's own schema and templates govern brain pages; the dream follows `SCHEMA.md`, it does not carry its own.
- Brain text and session text are customer material: written only into the dream's data folder, never logged.

## Left to the builder

- The size caps of the code material, and the brain proposal cap.
- How a task's pull request merge is found when its branch is gone, from what Shellie already stores.
- How the brain worktree is made for a brain with a remote (shared) so a sync during the night cannot clash with it.
- The exact wording of the prompt additions, within section 4.

## To verify for real (cannot be done unattended)

- A real dream on the dreaming model with a brain: proposals of each kind, a commit-only piece of evidence, a fix to a
  page the code made wrong.
- Add to the brain on a shared brain, and a member seeing the change after sync.

## Decided by the owner after the builder check

- Only merged code counts as true for the brain.
- Pages cite a short dream note in `sources/` with only the evidence, not full digests or diffs.
- A contradicted page that rests on a customer document becomes a conflict to settle; work-made pages are fixed.

## Changed during the build

Rulings made while building that change what the spec above says:

- **Brain asks** (section 4): the ask run starts in the repo worktree as the spec says, but once the repo's worktree
  is gone (after Open as a task, while brain proposals wait) it starts in the brain worktree, with edits under
  `wiki/` only.
- **Add to the brain** (section 5): the kept pages' changes are applied as patches to the index and files
  (`git apply --check --index`), not cherry-picked, so the brain's HEAD moves once, at the dream commit, and a shared
  brain's push never sees a temporary commit. A change already in the brain counts as added.
- **Close the brain part** (section 5): when every brain proposal is dropped, the Add button reads "Close the brain
  part" and closes that side; dropping the last one does not close it, so Undo stays.
- **Conflicts** (section 4): written by Shellie in the add commit into `brain/conflicts.json` under `raised`, not
  through a separate commit; Settle and Health list them with `/lint`'s.
- **The launch sweep** (section 5) removes a brain dream branch that no open result names without needing the
  dream's folder.
- **Commit evidence** (section 5) is shown as text (short hash, subject, task), with no link opening the commit's
  diff.
- **Brain-only dreams** do not advance the turn marks, so the rules side still reads those turns.
- **Dream note on asks:** a change from an ask that takes the dream note out of a page's sources fails.
- **Telemetry** (section 6): also `dream.run` gains `mode` and `withCode`, and `dream.result` has the outcome
  `brain`.
- **The report** (section 4): a conflict's claim `b` may name a repo file (relative, no `..`), as the prompt asks;
  claim `a` and the conflict's page stay `wiki/` pages. A misshapen proposal (or one past the first 10) is dropped on
  its own and counted as removed by the check, never the whole report; an evidence `commit` is lowercased and an
  invalid one counts as none.
- **Merged code** (section 3): an Azure DevOps "rebase and fast-forward" (new commits, no merge commit) is found by
  patch id (`git cherry`) when the branch tip is not on the target and no `Merged PR <id>:` commit exists. A diff too
  large to read still gives the task a code file with its commits and stat, the diff left out with a line saying so.
- **The brain tick** (section 2): stored with `brainId`, the brain it was confirmed for. A tick confirmed for another
  brain, or for none (older settings included), is off for the scheduler and the runner, and the setup asks for the
  confirmation again with a line naming the brain.
