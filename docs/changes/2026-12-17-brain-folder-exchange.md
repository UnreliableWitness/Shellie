# The brain folder exchange (step 1 of a brain in a Teams folder)

Spec: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, step 1 ("The exchange"). Plan: `docs/superpowers/plans/2026-12-17-brain-folder-exchange.md`.

## What changed

A shared brain can now be kept in step through a folder that OneDrive syncs, with no server. This is the engine only: nothing in the app uses it yet. Sharing, joining, the card, status and the keeper's screens come in step 2. The git homes (Azure DevOps and own repo) work as before, except that a merge that used to fail on a merge base that is no JSON (after merges made crosswise) now goes through; see below.

The code is in `src/main/brain/share/folder/`:

- `layout.ts`: the folder. `Shellie/brain.json` (the marker, written once) and one subfolder per install (`<person>-<start of install id>`), with numbered change files `000012-<12 hex>[-all].bundle` (six to nine digits). Readers ignore every other name, and folders whose name starts with a dot. An install folder that reads as a link is listed too: on Windows a OneDrive folder kept in the cloud does.
- `record.ts`: what this machine has read and sent, kept in the brain's git dir, never in the folder.
- `changeFiles.ts`: a change file is a git bundle of the commits no change file holds yet. It is written under a temporary name and put in place with a hard link (or an exclusive copy), so a name is never used twice and nothing is replaced; the temporary file goes also when that fails. Reading: each file not read before is checked and fetched in place, with a time limit of 60 seconds that also stops git's helpers, and with git speaking English, so its words about a full disk are understood on any laptop. Files inside a head already read are found with one `rev-list`, so a join past a starting point costs no git call per file. A file that is cut short, has not got its earlier files yet, or hangs, waits for the next look; a file of another brain is skipped. The newest commits of everything read and sent are the heads.
- `line.ts`: the line, the brain as the files make it. One head is the line. Several are put in order by the fixed rule (more installs, more commits, the older newest commit, the lower id) and merged one at a time in a scratch worktree, with Shellie's identity, the later parent's date and every git setting pinned. So every laptop with the same files makes the same commit, whatever its clock, time zone, language or git settings. A brain JSON file (such as `brain/state.json`) that one side cannot read loses to the other side, the line so far's when neither can be read, so one bad file never stops every laptop; the git way still stops there. A scrub that took a value out of a line that held it twice keeps its page also when the other side holds the value only once: each value is looked for, not only the span between the two.
- `losses.ts`: a merge names each job commit that lost a page (`Lost: <commit> <path>`), and an empty commit names it redone. Any laptop can tell from the history what is still open. The laptop that made the job runs it again at once; the keeper runs anyone's after an hour from when it first saw the loss.
- `exchange.ts`: the one sync (send what is unsent, read, compute the line, move the brain onto it), starting a folder, joining from one, and filling an emptied folder again (only when asked). The brain folder changes once per sync and never over a person's uncommitted file; an ignored file in the way is moved aside into the git dir. When git fails half-way through a move (a file held open on Windows), what it wrote goes back: each path that holds exactly the line's text, or is gone where the line deletes it. Anything else is the person's and stays. Then the sync says `dirty` only if a person's file is in the way, and otherwise throws git's own error, so it is never stuck on `dirty`.

## The simulation

`simulation.test.ts` plays two to five laptops, each with its own copy of the shared folder and its own git setup (name, `merge.conflictStyle`, `diff.algorithm`, time zone). A stand-in for OneDrive copies files between the copies late, in any order, sometimes the first half under the final name first, and holds one laptop back for 10 to 19 moves. Now and then the laptop that got a file syncs at once, half file or not. The moves (36 per seed) are hand edits, capture jobs (one to three of eight pages and `brain/state.json`), `lastSyncCommit` updates, syncs, deliveries and joins. The test plays the app: it commits, runs due jobs again and marks them redone. Its own clock dates every commit and moves on with each move, so the keeper's hour passes. In about half the seeds the first laptop besides the keeper that loses work leaves for good after that sync, and the keeper has to run its jobs again.

At the end the laptops sync in turn. In the first two rounds OneDrive brings only about half of what is pending, in mixed order and some of it cut short; from the third round on everything, whole. They go on until a round sends nothing, runs nothing again and leaves no loss open (at most 20 rounds; each sync moves the clock half an hour). Along the way, every sync checks that the same heads made the same line as on any laptop before, and every loss that comes due must name each page of its job that lacks the job's source in the line. A quiet round must come within the 20. Then, at the end:

- every laptop has the same HEAD and a clean tree;
- no change file's tip is a merge;
- no loss is open;
- every job's source is on every page it touched, every hand edit's text is on its page or in a note in `sources/notes/`, and every job and edit is in the line;
- every `lastSyncCommit` recorded exists on every laptop;
- in the folder, files were only added, each laptop wrote only in its own subfolder, and no name was written twice.

After seeds 1 to 3 (the ones `npm test` runs) a last check asks that at least three syncs left a half file waiting and read it later, and at least three left a file waiting for an earlier one and read it later.

Work of a laptop that left counts when it was sent. A seed replays the same moves and the same commit ids. A failure prints the seed and every move. `SHELLIE_SIM_SEEDS=<n>` runs seeds 1 to n (3 by default), `SHELLIE_SIM_LOG=<file>` keeps the moves of passing seeds and `SHELLIE_SIM_KEEP=1` keeps the folders.

### What it found

Seed 1 failed: a merge of the line threw "Expected property name" on `brain/state.json`. After two laptops' merges went crosswise, git's merge base is one git merged itself, with conflict markers in `state.json`, and the JSON rule parsed that base. Every sync of every laptop would then have failed. Fixed in `share/merge.ts`: a base that is not JSON counts as no base (the sides themselves must still be JSON). Test in `merge.test.ts`. This is shared code, so a git home with crosswise merges no longer fails there either.

The full test run also found that the time-limited git with a process group of its own (which reads change files) was started without `windowsHide`, which the app's check for console windows on Windows (`windowsHide.test.ts`) refuses. Fixed in `GitClient.ts`.

## Verified

- Every module has its own tests beside it (`*.test.ts` in the folder), with real git.
- The simulation: seeds 1 to 3 in 50 s on a Mac (they run in `npm test`); seeds 1 to 50 once, all passing, in 11.5 minutes. Over the 50 seeds: 118 joins (129 tries before the files had arrived), 288 files delivered half first, 96 half files and 51 files that waited for an earlier one read by a later sync, 19 laptops that left for good, 206 jobs run again.
- Jobs can run again more than twice, as runs again clash with each other: over the 50 seeds 139 sources were run again, 1.5 times on average, at worst 6 times (seed 49). Not asserted.
- Four faults put in on purpose, each undone after:
  - the line puts this laptop's own heads first: caught in seeds 1 to 3 by the check that the same heads make the same line. The end state alone did not catch it, as the last change sent becomes the one head everyone takes; that check was added for this.
  - merges do not record losses: caught in seeds 1 to 3 (a job's source missing from a page it touched).
  - a file that cannot be read yet counts as read: caught in seeds 1 to 3 (laptops end on different commits; with the first version of the test only seeds 2 and 3).
  - a file that waited is never tried again: caught in seeds 1 to 3 (laptops end on different commits, and no half file is read later).
- After the final review's fixes (3 Important, 14 Minor), each with a test that failed first: seeds 1 to 3 in `npm test` and seeds 1 to 20 once (5 minutes) all pass.
- `npm test`, `npm run typecheck` and `npm run lint` pass.

## Known gaps

- The git way's scrub has a fault today, which this change leaves as it is: a scrub of a line that holds the value twice yields only the span between the two, so a colleague's page that holds the value once wins the clash and brings the value back. The folder's line looks for each value; the git way does not, as its behaviour must not change here.
- The tests of a move that fails half-way on a read-only folder are skipped on Windows, which has no such folder; the one with a branch lock left over runs there. The listing of an install folder that reads as a link is tested with a junction on Windows, never with a real OneDrive placeholder.
- Never run through a real OneDrive folder. Hard links and files that are not downloaded yet (placeholders) were never tried there, nor whether OneDrive uploads a file put in place with a hard link.
- Never run on Windows outside CI. The time limit that stops a hanging git was not tried on Windows. How long the three seeds take on the Windows CI runner is not known yet.
- A large starting point on a slow OneDrive may need more than the 60 seconds a file gets, and then wait on every try.
- The simulation's laptops never leave a file uncommitted, never hold a brain for a secret, and never write a starting point (that takes more than 200 files). Those paths have their own tests only.
