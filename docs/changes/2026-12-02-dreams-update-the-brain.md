# Dreams update the brain

Spec `docs/superpowers/specs/2026-12-02-dreams-update-the-brain-design.md`, plan
`docs/superpowers/plans/2026-12-02-dreams-update-the-brain.md`. Builds on `2026-11-20-dreams.md`,
`2026-11-21-dreams-per-project.md`, `2026-11-21-dream-ending.md` and the ask-for-a-change note.

The owner: "Dreams should update the brain and not just create rules and skills. This is super important." And: "I
want to see dreams that propose fixes and updates based on sessions. New info may be added by eg changing
application code and made decisions." Until now a dream only proposed changes to a repo's `.apm/` skills, rules and
agents. What the work taught about the project itself (a decision and its reason, how a component behaves after a
code change, a brain page the work proved wrong) stayed in old sessions.

## How it works

- **Setting it on.** Per repo in the dream setup, a tick "Also propose brain updates", shown only when the repo's
  project has a brain, with the brain's name. Ticking it is a widening (brain pages go to the dreaming model, and
  they can hold customer documents): the confirmation sentence names the brain and the switch needs the tick again.
  Unticking applies at once. Setups that were already on show one line, until the setup screen was seen once, that
  dreams can now update the brain; nothing turns on by itself. Stored as `brain` beside the repo's other dream
  settings; older settings read as off.
- **Material.** Beside the session digests, each task whose work was merged into the repo's PR target gets
  `tasks/<name>.code.md` (`taskCode.ts`): its commits there (merged, rebased or squashed), with subject, date and
  stat, then the diff, cut at `CODE_TASK_MAX` per task and `CODE_TOTAL_MAX` per dream; lock files, generated files
  and binaries are in the stat only. **Only merged code counts**; an unmerged task has none. A task merged since the
  last dream starts a dream by itself (a task's code usually lands after its last turns) and is dreamt for the brain
  only. The run's mode is `both`, `brain-only` or `repo-only`; in `brain-only` the turn marks are not advanced, so
  the rules side still reads those turns later.
- **One catch-up.** The first dream after a repo's brain tick reads its last tasks again, sessions already covered
  included, for the brain only (`brainSince`). It counts against the day's limit like any dream.
- **The run.** A second worktree, of the brain, on `dream/<id>` from its HEAD, beside the repo's. OpenCode may edit
  `wiki/**` there and nothing else in the brain; the check run is read-only on both worktrees. Whatever else the
  agent changed is reverted. Prompt version 5 adds the brain section (decisions with their reason, facts the merged
  code establishes, pages shown wrong, lessons) and the kinds `new-page`, `changed-page`, `fix-page` and `conflict`.
  At most `MAX_BRAIN_PROPOSALS` (5) brain proposals, apart from the 3 rule proposals.
- **Evidence.** A rule proposal still needs a developer quote. A brain proposal needs a developer quote or a commit
  Shellie verified against that task's code file (full hash and task); an agent quote alone never counts. Each
  passing proposal is one commit `Brain: dream: <title>` on the brain's dream branch, and the secret scan
  (`findSecrets`) runs on its added lines.
- **Fix or conflict.** A page resting on a customer document (`sow`, `deck`, `doc`, `transcript`, `wiki-page`) is
  never rewritten when the work contradicts it: the dream proposes a `conflict` with both claims, and no page. Pages
  the work produced are fixed in place. Pages cite one dream note in `sources/`.
- **The result** shows two groups, Skills and rules, and Brain, each with evidence (a commit as text: short hash,
  subject, task), drop, undo and ask. A conflict shows both claims and has no ask box.
- **Add to the brain** (`dream:toBrain`, `toBrain.ts`). Under the brain's lock Shellie commits what is dirty in
  the wiki as an outside edit, applies each kept page's change to the index and files in order, and in one commit
  `Brain: dream: <repo> <id>` writes the pages, the dream note (`content_type: dream`: titles, developer quotes,
  commit subjects and short hashes, no diffs and no other session text), its `captured` mark in `brain/state.json`,
  the kept conflicts, the rebuilt index and one log line. A change that does not apply because the page changed
  since is skipped and stays marked "The page changed since; ask for a change or drop it". After the commit the book
  pass and a shared brain's sync run as after a capture, so members get the pages by sync.
- **Endings.** The groups end apart: Create pull request, Push branch or Open as a task for the repo's side; Add to
  the brain for the brain's. Discard dream discards what is still open. The dream closes, and its worktrees and
  branches go, when neither side waits. The journal names both ("2 kept, pull request !9 · 3 added to the brain").
  Dreams and Home count only proposals not yet taken.
- **Conflicts** go into `brain/conflicts.json` under `raised` with their own ids, so the Settle view and Health list
  them beside what `/lint` finds, and a settle works as for any conflict.
- **Launch sweep** (`scheduler.ts`) also removes brain dream worktrees (`<dreams>/*/*/brain`) and `dream/<date>-<n>`
  branches in every brain, archived ones included, that no open result names. A brain dream branch needs no dream
  folder to be removed (unlike the repo's, which may belong to the owner after Open as a task); other `dream/`
  names stay.
- **Telemetry** (`docs/telemetry.md`): `dream.run` gains `mode` and `withCode`; `dream.result` gains
  `brainProposals`, `brainKept` and the outcome `brain`; new `dream.to_brain` with `added`, `skipped`, `conflicts`
  and an outcome. Counts and enums only.

## Decisions made during the build

- **Brain asks run in the brain worktree once the repo's is gone.** After Open as a task the repo worktree is
  removed so the task can check the branch out; a brain ask then ran nowhere. With the repo worktree there, an ask
  still starts in it (the agent can check a page's claim against the code); without it, in the brain worktree with
  edits only under `wiki/` and no read line about the repo.
- **Close the brain part.** After the last brain proposal is dropped, Add would sit disabled with nothing to do.
  At zero kept the button reads "Close the brain part" and calls the same handler, which only closes the side.
- **Patch apply, not cherry-pick.** The first version cherry-picked and squashed, which put temporary commits on the
  brain's HEAD where a shared brain's debounced push could send them. Each page's change is now checked and applied
  to the index (`git apply --check --index`), HEAD moves once, at the dream commit. A page that changed since gives
  a skip and no conflict markers; a change already present counts as added. Cost: a little less forgiving than a
  cherry-pick.
- **Conflicts are kept in `conflicts.json` `raised`**, written by Shellie in the same commit, not through
  `raiseConflicts` (it commits and takes the lock the add already holds).
- **The sweep rule for brain branches** (above): a brain dream branch is removed without needing its folder.
- **A brain-only dream does not advance the turn marks**, otherwise the rules side would lose that material.
- **Commit evidence is shown as text**, no link to open the commit: there is no IPC for it and the plan added none.
- **The outside-edit commit before an add** uses the brain's own commit path, as a job's `beforeJob` does, not the
  dream's hooks-off config.
- **A gone brain after the pull request**: Add refuses ("The brain is not there any more") and only Discard ends the
  dream.
- **The "Open as a task" label stays** (the owner removed "Change with an agent" on 2026-11-26).
- **Dream ids** are checked against the brain's branches too, since two repos of one project can dream
  on the same day.
- Brain widening also reads for a newly ticked repo whose brain tick is on; one extra line.
- The ask on a page that would lose its citation of the dream note fails ("The change took the dream out of a
  page's sources") instead of rewriting frontmatter by hand.

## Verified

- Unit and handler tests for each piece, written test first: shared types, conflicts `raised`, merged code per task,
  material and modes, the brain worktree and permissions, prompts and report, the runner, Add to the brain
  (including a skipped page, a gone brain, a secret in the note, put-back on failure), asks, drop and undo on brain
  proposals, setup and result screens, telemetry.
- **Live OpenCode check** (1.19.3, the free `opencode/big-pickle` model, two calls) of the permission: with the
  brain worktree beside the dream's, a write to `../brain/wiki/x.md` succeeded, writes to `../brain/index.md` and
  `../brain/sources/y.md` were refused by the rule, `../brain/SCHEMA.md` could be read, and in the check run
  (read-only) a write to the brain wiki was refused while the data folder stayed writable.
- Focused tests per task; full `npm test`, `npm run typecheck` and `npm run lint` clean at the end of the build.

## Seen in the app

To be filled after the dev-app check.

## Known gaps, not seen for real

- A real dream on the dreaming model with a brain: proposals of each kind, a commit-only piece of evidence, a fix to
  a page the code made wrong, the check run's judgement of brain proposals.
- Add to the brain on a shared brain, and a member seeing the change after sync.
- A brain ask started in the brain worktree was only checked as a permission decision table, not with a live run;
  with the repo worktree as the start folder the progress steps read `../brain/wiki/...`.
- The commit evidence cannot be opened from the screen.
- A brain proposal whose commit has a binary wiki file is skipped (the patch goes through text), not applied.
- Outside-edit commit failure before an add puts nothing back; the log line says "1 pages".
- Brain-only saves without the tick are not covered by a handler test; the "brain updates" notice is marked seen
  only when it was shown at open.
- An abandoned task whose branch is gone is looked up for merged code on each material read (cost only).
- A commit hash with uppercase hex is refused by the schema.
- Evidence with both a quote and a commit drops the quote on the rules side and can fail a rule proposal.
- The journal wording "created" differs with and without a brain part.
- Windows is not exercised: patch files and worktrees go through the path helpers, but no Windows run was made.
