# A brain shared through a Teams folder (step 2a: everything but the screens)

Design: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`. Plan: `docs/superpowers/plans/2026-12-18-brain-folder-home.md`. Step 1, the exchange itself, is in its own note.

A brain can be shared through a channel folder that OneDrive syncs, instead of a git server. Each laptop adds change files to the folder and reads the others'; nothing in it is ever changed or removed.

## How it works

- **One syncer for the app.** `share/brainSyncing.ts` makes both syncers (`BrainSync` for git, `folder/FolderSync` for Teams) behind one `SyncRouter`, listens for git writes once, and stops both at quit. The stop kills a git that is reading a file and waits for nothing. `brain:syncNow` is one sync for a folder brain, a pull and a push for a git one.
- **Status.** It is "up to date" only when nothing is missing: with a colleague's file that has not come in for over an hour, a person's own file in the way, or files gone from the folder it says which. A sync that failed with nothing to send reads "Not in sync yet · trying again". The brain page and Sources use the same words (`teamsStatus`, since the guides: see `2026-12-18-brain-folder-guides.md`). An emptied folder is not "can't find the folder" (`noFolder`) but "files are gone", with the fill.
- **The folder's `brain.json`** can hang when OneDrive cannot bring it. The app has one reader for it (`folder/markers.ts`), which gives up after 30 seconds, and the syncer reads it before it takes the brain's git, so a job goes on. The sync is tried again after 15 minutes.
- **Is OneDrive running?** When the system does not say, the syncer and the look at Teams take it as running, and a take-over is refused.
- **Jobs.** A job syncs its brain first. When a job ends (done, failed or stopped) the folder syncer is told before the runner's other hooks, so an error in one of them never makes lost work run, and cost, again.
- **Scratch files** are in `<userData>/brain-work/<brain id>`; deleting the brain removes them.
- **Taking over as keeper** (`takeOverFolder`). There is no server to ask, so it goes by the keeper's last sign of life: the later of its newest change file's time and its newest commit. More than 14 days ago allows it. Times more than a day ahead are ignored: they come from a clock that was wrong. It is refused whenever this laptop may not have everything: OneDrive is off or that is not known, the folder is gone or empty, a file was not read, or the brain is not on the latest yet.
- **Scrub** (`folder/scrubUnsent.ts`). The commits that were not sent are made again without the value, one by one, also the ones a sync kept aside and those left from a share that stopped. Ids that the brain's records name follow. Sent commits stay, and the answer then carries `sentBefore` and a `note`. When the value was sent and there are newer unsent commits, a scrub commit goes before them: a merge reads what was taken out from a scrub's own commit.
- **A scrub that did not finish** (`folder/scrubMarker.ts`). Before a scrub changes anything that could be sent, it leaves a note in the brain's git dir, and removes it at the end. While the note is there nothing is sent, also after a restart: the brain is held with the reason `scrub`, and says "Nothing is sent until you remove the secret again". Doing the same scrub again ends it; a scrub of another value does not. The note has a salted scrypt hash per value, never the value. A brain that stopped sharing in this state cannot be shared through a Teams folder before the scrub is done.
- **index.md.** On a folder brain the index is rebuilt and committed only when the pages changed since the last index: when the brain's page opens, around a job, and with an edit made by hand. A sync commits only edits in the files a job may write. Without both, two laptops that write the index differently (another version of Shellie, a page that git ignores on one, an accent in another form) sent each other index commits without end.
- **Telemetry** scrubs the path of the Teams folder.

## For the next change of a brain file's `schemaVersion`

Raise the folder's `format` in `brain.json` with it. An older Shellie lets a `state.json` it cannot read lose a clash, and would drop a newer one's records.

## Verified

- Tests: the suite, the share tests with CRLF checkouts, and 20 seeds of the simulation.
- In the app, on a Mac: two dev apps with their own data folders and one plain folder as the Teams folder. One shared a brain, the other joined, each added a page by hand and pressed Sync now (through the app's own channels). Both showed both pages, were on the same commit, and their brain page read "Shared through Teams · up to date". A scrub of a sent value gave the note; a take-over was refused as the keeper was active.
- OneDrive does not run on that Mac: a stand-in told the two apps that it did. Not seen in the app: the sync that follows by itself, a job, a held brain, and the other statuses.

## Known gaps

- Never run on a real OneDrive folder, and on Windows only in CI.
- The screens came with step 2b: `2026-12-18-brain-folder-guides.md`.
- What is left of the spec's "What step 2 must handle":
  - A merge that keeps failing is not shown, nor from whom it comes: the status only says that the brain is not in sync yet.
  - An install folder that cannot be read fails the whole read, not only that person's files.
  - Files moved aside to make room for a colleague's are kept in the brain's git dir, and not reported.
  - A starting point that ends in a merge is read in full by every member, though they have it already.
- "Scrub them" (`brain:scrubFound`) is no way out of a held brain when the files were already cleaned, as it then finds nothing. Scrubbing the same value by hand is, and so is the confirmed release ("I checked it myself", `brain:releaseHold`).
- On Windows a work account whose folder has an accent is found through OneDrive's own environment variable, which names one work account: a second one with an accent is left out.
- A note of an unfinished scrub that is damaged holds the brain until someone removes `shellie-scrub.json` from its git dir: what it stood for is not known.
- A scrub leaves the old commits in this laptop's git until git prunes them, as the git way does. They are never sent.
- With two versions of Shellie, each laptop can commit its own index once for an edit. When both edit at once, each can stay on its own merge of the same commits until the next commit; the pages are the same.
