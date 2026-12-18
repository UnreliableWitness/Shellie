# A brain shared through a Teams folder (step 2a: everything but the screens)

Design: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`. Plan: `docs/superpowers/plans/2026-12-18-brain-folder-home.md`. Step 1, the exchange itself, is in its own note.

A brain can be shared through a channel folder that OneDrive syncs, instead of a git server. Each laptop adds change files to the folder and reads the others'; nothing in it is ever changed or removed.

## How it works

- **One syncer for the app.** `share/brainSyncing.ts` makes both syncers (`BrainSync` for git, `folder/FolderSync` for Teams) behind one `SyncRouter`, listens for git writes once, and stops both at quit. The stop kills a git that is reading a file and waits for nothing. `brain:syncNow` is one sync for a folder brain, a pull and a push for a git one.
- **Jobs.** A job syncs its brain first. When a job ends (done, failed or stopped) the folder syncer is told before the runner's other hooks, so an error in one of them never makes lost work run, and cost, again.
- **Scratch files** are in `<userData>/brain-work/<brain id>`; deleting the brain removes them.
- **Taking over as keeper** (`takeOverFolder`). There is no server to ask, so it goes by the time of the keeper's newest change file: older than 14 days. It is refused whenever this laptop may not have everything: OneDrive is off, the folder is gone or empty, a file was not read, or the brain is not on the latest yet.
- **Scrub** (`folder/scrubUnsent.ts`). The commits that were not sent are made again without the value, one by one, also the ones a sync kept aside and those left from a share that stopped. Ids that the brain's records name follow. Sent commits stay, and the answer then carries `sentBefore` and a `note`. When the value was sent and there are newer unsent commits, a scrub commit goes before them: a merge reads what was taken out from a scrub's own commit.
- **index.md.** Opening a folder brain's page rebuilds the index only when the pages changed since the last index. Two versions of Shellie that write it differently no longer answer each other.
- **Telemetry** scrubs the path of the Teams folder.

## For the next change of a brain file's `schemaVersion`

Raise the folder's `format` in `brain.json` with it. An older Shellie lets a `state.json` it cannot read lose a clash, and would drop a newer one's records.

## Verified

- Tests: the suite, the share tests with CRLF checkouts, and 20 seeds of the simulation.
- In the app, on a Mac: two dev apps with their own data folders and one plain folder as the Teams folder. One shared a brain, the other joined, each added a page by hand and pressed Sync now (through the app's own channels). Both showed both pages, were on the same commit, and their brain page read "Shared through Teams · up to date". A scrub of a sent value gave the note; a take-over was refused as the keeper was active.
- OneDrive does not run on that Mac: a stand-in told the two apps that it did. Not seen in the app: the sync that follows by itself, a job, a held brain, and the other statuses.

## Known gaps

- Never run on a real OneDrive folder, and on Windows only in CI.
- The screens are step 2b: the choice, the guides, the Join card and the full status wording. Until then nothing shows the scrub's `note`.
- A scrub whose rewrite fails says so and leaves the unsent commits as they were. Unless the secrets check holds the brain, the next sync sends them with the value still in their history.
- A scrub leaves the old commits in this laptop's git until git prunes them, as the git way does. They are never sent.
- `index.md` is still rebuilt before and after each job and with outside edits. Two versions can each make a commit there, once per job or edit.
