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
  settings, with `brainId`, the brain the tick was confirmed for (written by a confirmed save and by switching on);
  older settings read as off. A tick confirmed for another brain, or for none (a brain added later, or settings from
  before `brainId`), is off for the scheduler and the runner, and the setup holds it as a change with the line "<repo>
  may now also propose updates to the <name> brain" until it is confirmed again; Undo there turns it off.
- **Material.** Beside the session digests, each task whose work was merged into the repo's PR target gets
  `tasks/<name>.code.md` (`taskCode.ts`): its commits there, with subject, date and stat, then the diff, cut at
  `CODE_TASK_MAX` per task and `CODE_TOTAL_MAX` per dream; lock files, generated files and binaries are in the stat
  only. A task is found merged when its branch tip is on the target (a merge commit, or a local rebase that was
  fast-forwarded), by its `Merged PR <id>:` commit (Azure DevOps' merge and squash), or, for Azure DevOps' "rebase and
  fast-forward" (new commits, no merge commit), by patch id: every commit of the branch has one with the same patch
  on the target (`git cherry`), and those copies follow one another there. A diff too large for git's output cap
  leaves the commits and stat, with "(diff left out: too large to read)". **Only merged code counts**; an unmerged task has none. A task merged since the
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
  (`findSecrets`) runs on its added lines, and on a conflict's question, claims and reason (again before Add raises
  it). A quote of the developer given with a commit stays a quote, the commit beside it. Each page a brain proposal
  writes or changes must cite the dream note in its `sources`, or the proposal fails (as an ask already did).
- **A misshapen proposal drops alone.** `readReport` reads each proposal on its own: one that does not fit the
  schema, or one past the first 10, is left out and counted as removed by the check, not the whole report. An
  evidence `commit` is lowercased; an empty, null or non-hex one counts as none. A conflict's claim `b` may name a
  repo file (relative, no `..`), as the prompt says; claim `a` and the conflict's page stay `wiki/` pages.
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

Checked on 2026-12-02 in the dev app on a scratch data folder, with a fake `opencode` (no model call) and no Azure
DevOps or Keychain use. Screenshots, light and dark: `assets/2026-12-02-dreams-update-the-brain/`.

**How.** `SHELLIE_USER_DATA`, `CLAUDE_CONFIG_DIR` and `XDG_DATA_HOME` on scratch folders, `SHELLIE_TELEMETRY=0`,
`--remote-debugging-port=9371 --use-mock-keychain`, driven over the DevTools protocol. The fake `opencode` sat first
on the login shell's PATH (`ZDOTDIR` with a `.zprofile`), listed `opencode/big-pickle`, wrote a real-shaped
`session` and assistant `message` row per run into the scratch OpenCode database, and played the runs: propose wrote
one rule under `.apm/`, a fix of `wiki/component-export-client.md`, a new `wiki/decision-2026-11-30-export-retry.md`
and a report with those three plus a `conflict` on `wiki/scope-export.md`; check gave every proposal `pass`. The
project was a `connections.json` entry for an organization that does not exist (no token); a throwaway repo with a
bare local remote, one task whose branch was merged into `main` with a merge commit (its pull request stored as
completed), and an invented Claude Code session in which the developer gives the decision, asks twice for the lint
and asks to upload on every ledger change. The brain was scaffolded by `brain:create`, then one `note` source with
`component-export-client` citing it and one `sow` source with `scope-export` citing it were committed by hand as a
`Brain: capture` commit.

**Seen.**

- Setup (`setup-brain-tick-held-widening`): "Also propose brain updates" under the repo, with "Export tool brain:
  fixes, new pages and decisions, for you to review". Ticking the repo ticked the brain too. With dreaming on, ticking
  the brain held the change: "Confirm the change", the sentence ending "And the pages of the Export tool brain.", the
  line "repo may now also propose updates to the Export tool brain" and the tick box; the stored setting stayed
  `brain: false` until the change was confirmed, then `true`.
- The first dream after the tick was the catch-up, for the brain only (`result-catch-up-brain-only`): one Brain group,
  3 kept; the rule the fake wrote anyway was removed ("Changes outside the allowed folders were removed: .apm/…") and
  counted as "One more idea did not survive the dream's own check". It was discarded.
- The next dream (mode both) showed the two groups (`result-two-groups`): "Skills and rules · 1 kept" with Push branch
  and Open as a task, "Brain · Export tool · 3 kept" with "Add 3 to the brain", and the line "Shellie cannot make a
  pull request here: origin is not an Azure Repos URL. It pushes the branch instead." The fix rested on a commit only:
  "Commit 5e7873d · Retry export uploads three times with backoff", "Merged, in Retry export uploads 30 Nov", and the
  page diff adds the dream note to `sources` (`result-fix-page-commit-evidence`). The conflict showed both claims with
  page and date, "Goes to Settle in the brain when added", and no ask box (`result-conflict`).
- Push branch put `dream/2026-12-02-4` (one commit) on the throwaway bare remote; the repo group read "Branch
  dream/2026-12-02-4 pushed" and the brain group stayed open with "Add 3 to the brain"
  (`after-push-branch-brain-open`).
- Add to the brain: one commit `Brain: dream: repo 2026-12-02-4` with both pages, the dream note
  `sources/2026-12-02-dream-repo-2026-12-02-4.md` (`content_type: dream`; the commit's short hash and subject, the two
  developer quotes, no diff), its `captured` mark, `brain/conflicts.json` `raised` (`by: dream`), the index and the
  log line "[2026-12-02] dream | 2 pages from a dream of repo" (`brain-log-line`, `brain-dream-note`,
  `brain-fixed-component-page`). Before it, Shellie committed a dirty `index.md` (left by the seed, outside `wiki/`) as
  "Edited outside a capture". Toast "3 added to the Export tool brain"; the journal line "4 proposals · 1 kept, branch
  dream/2026-12-02-4 pushed · 3 added to the brain" (`after-add-to-brain-journal`, `journal-lines`); the dream closed
  and both dream branches and worktrees went.
- Health after the add (`brain-health-after-add`): 3 pages, 0 uncaptured, no missing sources, no edited-outside list;
  one finding "scope-change wiki/scope-export.md" with the dream's question and Settle. The Settle view showed it as
  a scope change, "Exports scope and Export client", with both claims, the agent's read and the scope choices
  (`brain-settle-dream-conflict`, `brain-settle-dream-conflict-open`). It was not settled (that runs an agent).
- Close the brain part: a third dream (after one new developer turn) proposed the rule, the decision page again and
  the conflict again; with both brain proposals dropped the button read "Close the brain part"
  (`close-the-brain-part`); it closed the side ("Brain part closed", `done.added: 0`) and left the brain's HEAD as it
  was, the repo side still open (`after-close-the-brain-part`). That dream was then discarded.

**Found.**

- A dream fails whole, "The dream left no readable report", when a conflict's claim `b` names a repo file as its
  page: the propose prompt offers `"page": "wiki/the-page.md or the repo file"`, the report schema takes only `wiki/`
  pages for both claims. Seen twice with `"page": "src/exportClient.ts"` (`dreams-journal-failed-claim-page`); with a
  `wiki/` page the same report passed. Fixed after the final review: claim `b` takes a repo file, and a misshapen
  proposal drops alone.
- Settle shows a dream's conflict as "Found by lint" and claim `b`'s source as the bare task id. Fixed after the
  final review: "Found by a dream", and Add writes the task's label (or "a merged change") as claim `b`'s source.
- In the dream note, a developer quote and its "— you, in <task>" line read as one paragraph. Fixed after the final
  review: the attribution is its own paragraph of the quote.

**Not seen.** A real model; Create pull request (no Azure Repos remote); a settle run; asks on brain proposals; a
shared brain; Windows.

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
- The patch-id match for a rebased and fast-forwarded task needs the task's branch (local or origin's); with the
  branch gone and no `Merged PR` commit, the task has no code file. A task whose branch gained commits after the
  merge is not matched either.
- A stale brain tick is held in the setup only while dreaming is on; while it is off, switching on confirms it.
- The journal wording "created" differs with and without a brain part.
- Windows is not exercised: patch files and worktrees go through the path helpers, but no Windows run was made.
