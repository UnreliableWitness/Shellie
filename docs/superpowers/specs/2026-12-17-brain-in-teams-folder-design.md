# A shared brain in a Teams channel folder

Date: 2026-12-17. Status: approved by the owner on 2026-12-17.

Builds on `2026-11-13-shared-brains-design.md` (called "the shared-brains spec" below), which stays in force for
everything this document does not change. Points marked **(call)** were decided by Claude, not by the owner.

## Intent

Colleagues keep getting stuck on signing in to the company's GitHub repository that holds a shared brain. Every project
already has a Microsoft Teams channel, every team member already has access to its files, and OneDrive already syncs them
to laptops. The owner wants a brain shared through a folder in that channel, so Shellie needs no sign-in of its own.

People who do not use Shellie should be able to read the brain in the same folder, also from Claude.

## Goals

- Share a brain by choosing a synced Teams channel folder. Join it by confirming the folder Shellie found.
- No account, token or sign-in window in Shellie for this home.
- Two clearly separate ways, Teams or git, chosen first. Each then guides the person through every step they have to do,
  in and outside Shellie, for the one who shares and the one who joins (the owner, 2026-12-17).
- Every Shellie that has read the same files has the same brain, whatever order the files arrived in and whoever is
  online. No one machine has to be on for changes to flow.
- Nobody ever resolves a conflict, and OneDrive never has one to make a duplicate for.
- A readable, read-only copy of the pages in the same folder, for people and for Claude.
- A brain already shared in a git repo can move to a folder without losing its members' unsent work. Its history stays
  behind.

## Non-goals

- Adding to the brain without Shellie (an `Add here/` folder). The owner chose read-only first; this is the next step.
- Signing in to Microsoft 365 from Shellie (Microsoft Graph).
- One brain in two homes at once. Git and Teams are both offered; each brain uses one.
- Moving a brain from a folder to a git repo.
- HTML, Word or PDF copies of the pages for Microsoft Copilot.
- Managing access. Whoever can open the channel's files can read the brain, and whoever can edit them can change it.

## Anti-goals (a failure even if it works)

- A git repository, or any file that two machines write, inside the synced folder.
- Two Shellies sending merges back and forth without anyone having changed anything.
- A colleague's work lost silently: overwritten in a clash without its job running again or its text being kept.
- "Up to date" shown while OneDrive is not running or a colleague's file could not be read.
- The brain folder a person reads from passing through half-merged states.

## Constraints

- A git repo inside OneDrive gets corrupted; files written once by one machine are safe.
- Files arrive late, out of order, half-written, or as cloud-only placeholders that download on first read.
- There is no server to accept one push at a time. Today a rejected push is what decides who was first
  (`BrainSync.pushNow`), and the machine that was late does the merge and runs its own jobs again
  (`share/merge.ts`, `BrainSync.runAgain`).
- Commit ids recorded in `brain/state.json` and `brain/reads.json` must stay reachable.
- A colleague still needs git, and the brain's project added in Shellie. Unchanged.
- Team bots do not depend on the brain's push order: a run is claimed elsewhere, and `brain/bots.json` is "a courtesy
  list, not a lock". The bot files keep their merge rules.
- Finding OneDrive's folders differs per system and goes behind the `Platform` interface.

## Approaches

**Where the truth lives**

- **A git repo in the synced folder.** Simplest, and ruled out: OneDrive corrupts it.
- **The brain's plain files in the folder, edited by everyone.** Readable by all, but two people changing a page gives
  OneDrive duplicates, and the history, the job re-runs and the merge rules are lost.
- **Change files, each written once by one machine** (chosen). Nothing for OneDrive to conflict on, and the existing
  merge rules are kept. The cost is a new way to decide who wins.

**Who decides a clash**

- **The keeper's Shellie** merges and publishes. Simpler, but the brain stalls while that laptop is off.
- **A fixed rule every Shellie applies** (picked by the owner, 2026-12-17). Nothing stalls. It is the hardest part to
  build and needs the simulation under Verification.

**How Shellie reaches the folder**

- **Through the OneDrive app** (picked by the owner, 2026-12-17). No sign-in. Needs OneDrive running, and Shellie cannot
  see or hurry an upload.
- **Directly to Microsoft 365.** Knows when a change arrived, but is a new sign-in an admin may have to approve.

## Design

### The folder

Shellie makes one folder inside the channel folder the person chooses:

```
Shellie brain - Webshop/
  Read me first.md
  Pages/                         the readable copy, written by the keeper's Shellie only
    index.md
    wiki/…  reads/…  pictures/…
  Shellie/                       the change files
    brain.json
    dries-3f2a9c/
      000001-ab12cd34ef56-all.bundle
      000002-9e8f7a6b5c4d.bundle
    anna-77b01e/
      000001-5c4d3e2f1a0b.bundle
```

- `brain.json` is written once, at share, and never changed: format version, an id for this shared brain, the brain's
  name, the tracker organization and project, the root commit (the share's), who shared it and when. A change file not
  built on that root is skipped. The keeper stays in `brain/origin.json` inside the brain. A format newer than this
  Shellie knows says "update Shellie" and syncs nothing.
- Each install has one subfolder: the person's name as a slug plus the start of the install id. Only that install
  writes there.
- A change file is a git bundle: the commits the sender has that no change file it knows of holds, with the commits
  they build on named as prerequisites. Its number is one above the highest in both the folder and the machine's own
  record (nine digits at most). After the number come the first 12 characters of the file's last commit, and a
  starting point ends in `-all`. A name is never used twice, and Shellie never changes or deletes a change file.
- A file is written under a temporary name, then put under its own name as a hard link, or where the volume has none as a
  copy that fails if the name is taken. So nothing is ever replaced. The temporary file then goes, also when that
  failed. Readers ignore every name that does not match the pattern.

### Sending

As today: after a brain commit, once things have been quiet, and only after the secrets scan of the unsent commits. The
wait is 2 seconds, as now **(changed 2026-12-18; was 20 seconds)**. A held brain sends nothing, as now.

Sending cannot be rejected. It works while OneDrive is offline too: the file waits in the folder for OneDrive.

### Receiving

Shellie lists the folder when the app starts, before each job, when the Brain page opens, on Sync now, and every two
minutes while the app is open **(call: listing a local folder is cheap; changed 2026-12-18, was every minute)**. It does
not rely on file-change events.

Each change file not read before is read in place by git, checked and fetched into the brain's own repo, with git's
object checks on. git gets 60 seconds per file, and after two files ran out of time the rest wait for the next look. A
file that is incomplete, or whose prerequisites have not arrived, is left and tried again at the next look. Every file
is read once. An install folder is listed also when it reads as a link, as a OneDrive folder kept in the cloud does on
Windows.

### The line: one result from the same files

The **line** is the brain as the change files make it. Every Shellie computes it the same way:

1. Take the last commit of every change file.
2. Drop each one that another already contains. Those left are the **heads**.
3. One head: the line is that head.
4. Several heads: put them in order by the fixed rule and merge them one at a time, the first being the line so far.

**The fixed rule.** From the commit all the heads share, count what each head adds, merges left out. Earlier in the order
is the head with:

1. changes from more installs, then
2. more commits, then
3. the older newest commit, then
4. the lower commit id.

The line so far wins each clash, in the role "the server" has in the shared-brains spec's table, and the head being
merged has the role "ours". The team's work therefore beats one laptop that was offline for a week, which is what
happens today. **(call: the order itself)**

A brain file of Shellie's own (`brain/state.json` and the others with a merge rule) that one side cannot read, as it is
not JSON or not of a shape this Shellie knows, loses to the other side. If neither side can be read, the line so far
wins. Only the two texts decide, so every laptop makes the same merge, and one bad file never stops the team. The side
that loses only loses that file's bookkeeping: its pages are in the merge. The git way still stops on such a file, as
there it never leaves the laptop that made it.

**Merges are the same everywhere.** A merge commit's content, parents, author, dates and message depend only on the two
commits merged: a fixed Shellie identity, the later of the parents' dates, no signing, no use of the current time (a kept
note in `sources/notes/` is named and dated from the commit it came from). Two machines with the same heads then
make the same commit.

**A merge is never sent on its own.** It travels only underneath a person's or a job's later commit. So Shellies do not
answer each other's merges. This holds for Shellie's merges: a merge a person resolved by hand is sent, so their choice
is never dropped, and a starting point's last commit can be a merge. If two Shellie versions, or two git versions, merge slightly differently, the machines differ
only until the next real change is sent: that change is then the single head and everyone takes it.

**Moving the brain onto the line.** Always in this order: commit outside edits (as now), send what is unsent without
waiting for the quiet period, compute the line with the file just sent included, move the brain's branch to it. Clashes are
therefore only ever decided by the fixed rule, never by a local merge. The branch moves also when the line does not
contain its last merge: only merges Shellie made itself can be left behind this way. If a commit was made between sending
and moving, Shellie starts over. A commit made during the move itself is kept and sent.

An ignored file in the move's way is no person's work in progress: it is moved into the brain's git folder, where it is
kept, and the move goes on. If git fails half-way through a move, what it wrote goes back: each path the move changes
that now holds exactly the line's text, or is gone where the line deletes it. A path holding anything else is the
person's and stays.

A brain **held** for a possible secret cannot send, so it does not move either: it stays as it is until the scrub, jobs
go on, and the status says colleagues' changes wait too. (With a git home a held brain still pulls; that does not
change.) **(call)**

The line is computed away from the brain folder, which then changes once, from one whole state to the next. A person's
uncommitted file is never overwritten: the move waits for the next look.

A later head can change the order and so who won an earlier, not yet built-upon clash. The cost is one extra run of a
job. Accepted as rare.

### After a clash

The machine that lost may not be the one that merged, and it may never come back. So losses are recorded in the brain's
history, where every Shellie can read them:

- A merge commit names at the end of its message each commit that lost a page, and the page.
- The commit that makes up for it is an empty commit of its own that names the lost commit as redone.
- A loss in the line's history with no such commit after it is **open**.

Who acts on an open loss:

- **The machine that made the lost commit** runs the job again as soon as it sees the loss. It remembers what it has
  started, so it starts each lost commit once. Today's limit on repeats is not in step 1: a job run again is a new
  commit, which can lose again, and one source ran again 6 times in the simulation.
- **The keeper**, for any loss still open one working day (24 hours, weekends left out) after the keeper's Shellie first saw
  it, whatever the job: capture, long read or settle. A job is run again at most twice. The day counts from that moment,
  not from the date of a commit, which can be days old. **(changed 2026-12-18 by the owner; was an hour)**
- A job that fails or keeps losing is shown as failed with Retry, as today, and its loss stays open.

A lost **outside edit** is kept by the merge as a note in `sources/notes/`, as today, and so is a lost dream change.
When a scrub of the head wins a page, as the line so far still holds the value, the line's jobs on that page are named
as lost and its edit is kept as a note with every scrubbed value masked. The machine that made the edit
captures the note. For this home the existing keeper rule for uncaptured sources also counts its hour from when the keeper
first saw the source. The list of captured sources in `brain/state.json` keeps its format and its merge rule.

### Starting points

A new colleague should not have to download thousands of small files, and a folder somebody emptied should be
repairable. Both use a change file that holds the whole line, with no prerequisites.

- The keeper's Shellie writes one when more than 200 change files have been added since the last **(call)**. A new
  keeper writes one extra, as its own count starts at nothing. A joining Shellie reads the newest one first, and then
  only files it still needs. Older files stay.
- When change files this machine once read are gone from the folder, it says so and offers **Fill the folder again**.
  It never does this on its own, because a OneDrive that was just signed out looks the same.

### Two ways, each a guide

**(changed 2026-12-18)** Until the test on two laptops has passed, Teams is offered only with the setting `teamsSharing`
(Settings › Appearance, off by default). While it is off, sharing opens on the git guide and joining on the field for a
link, without a word of Teams.

Share opens with one choice and nothing else. The person sees only the chosen way's steps after it; no field or word of
the other way appears.

```
Share with colleagues                How do you want to share?

  [ Through Teams ]                    [ Through git ]
  A folder in your project's Teams     A repo on GitHub, Azure DevOps or
  channel. Everyone in the channel     another git host. Everyone needs
  can use it. No extra sign-in.        an account with access to it.
```

A guide is a list of steps. Shellie checks each one itself where it can, ticks it when it is done without a button to
press, opens the next, and says what to do when a check fails. It can be left and picked up again. Steps that are already in
order are ticked from the start, so a person who has everything set up sees one thing to do.

**Sharing through Teams**

```
 ✓ 1  OneDrive is running and signed in to your work account
 ● 2  Add the channel's folder to your OneDrive
        1. Open the channel in Teams and go to Files (or Shared).
        2. Choose "Add shortcut to OneDrive".
        3. Wait here. Shellie sees the folder when it appears.
        Looking…            [ Open Teams ]   [ Choose the folder myself ]
 ○ 3  Pick the channel folder
 ○ 4  Check the brain (sync, possible secrets)
 ○ 5  Share, and tell your colleagues
```

- Step 1 finds OneDrive missing, not running, or signed in to a personal account only, and says which with what to do.
- Step 3 lists the folders OneDrive syncs here. It says that everyone in the channel can read and change the brain,
  customers and guests included, and holds the readable-copy setting (on). A folder outside OneDrive is allowed with a
  warning that nothing seems to sync it. When the team already has a brain for this project in any of the folders, nothing
  is shared: the guide says so, and how to join that one (archive your own brain first) **(changed 2026-12-18; was an
  offer to join)**. The readable-copy setting comes with step 3.
- Step 4 is today's checks: a `/sync` first when needed, the secrets scan, the scrub, and one fresh commit without the old
  history. The first change file is that commit.
- Step 5 gives a short text to paste in the channel with the colleague's steps. There is no `shellie://` link for this
  way, since the folder is at a different place on each laptop **(call)**.

**Joining through Teams**: OneDrive runs · add the channel's folder · the project is in Shellie (with a button to add it) ·
git is installed (with the existing setup help) · join, with progress as a first download can take a while. Shellie looks
for brain folders in the synced folders, a few levels deep and by folder name, so nothing is downloaded to find them. One
that matches a project the person has shows the existing card, "Your team has a brain for Webshop. Join?", which opens the
guide at the first step not done.

**Sharing through git** holds what the dialog offers today, as steps: git is installed · where the repo lives (a repo I
made, this customer project, the company brain home) · the repo opens with a sign-in of this machine (the existing search
and token field) · check the brain · share, and send the join link.

**Joining through git**: git is installed · sign in (the existing GitHub sign-in and its diagnosis: no access, an
invitation waiting, read-only, SSO) · the project is in Shellie · join.

The checks and sign-in behind the git steps exist and do not change; they are shown one at a time instead of as errors
after a click. Settings › the project › Brains › "Join a shared brain" opens with the same two choices. A join link opens the
git guide directly. The existing join checks stay for both ways (project added, no brain for it yet, Shellie new enough).

### Joining from Get started

Today the fourth card of Get started ("A brain for your project", on the page and in Home's band) and the page it opens
offer only **Create brain…** (`GetStartedScreen.tsx`). A colleague whose team already has a brain makes a second one, and
Shellie then refuses the join because the project has a brain. The owner asked for a join choice here (2026-12-17).

- The card has both: **Create brain…** and **Join an existing brain…**. Join opens the same choice and guides as elsewhere.
- When Shellie finds a brain of the team for the connected project (the search behind the existing Join card, and the synced
  Teams folders once they are supported), the card says "Your team has a brain for Webshop", **Join** is the main button
  and **Create a new one instead** the lesser.
- The create page has the same offer at its top, so someone who went past the card still sees it before making a second brain.
- Until a project is connected, both wait for that step, as Create does now. A joined brain ticks the card as a made one
  does.

### Status

What Shellie can know is that a file is in the folder, not that OneDrive has uploaded it. It says so:

| Shown | When |
|---|---|
| Shared · up to date | Nothing unsent, every file read |
| Sent to the Teams folder 14:32 | Just after sending |
| OneDrive isn't running · changes will go when it does | The OneDrive app is not running |
| Can't find the Teams folder · Choose it again | The folder is gone or moved. The id in `brain.json` must match. |
| Waiting for a file from Anna | A change file unreadable, or missing what it builds on, for over an hour |

**(changed 2026-12-18)** One thing is said at a time, the first that holds: archived · a newer Shellie is needed · the folder
can't be found · held for a possible secret · OneDrive isn't running · files are gone · a file of your own is in the way ·
a colleague's file is waited for · the first sync · not in sync yet · sending · no full copy could be written · lost jobs
not run again · just sent · up to date. What is wrong stands under the header with the button that helps. An emptied
folder is "files are gone" (Fill the folder again), not "can't find".

`Choose it again` takes the brain's folder or the channel's folder it is in. It refuses a folder without this brain, with
another one, with two copies of it or of its `brain.json`, or that takes no files, and asks first when nothing seems to
sync it.

None of these block work. History, the arrival chip, the keeper controls and Leave work as for other homes. Stop sharing
says to delete the folder in Teams to end it for everyone.

A member can take over as keeper after 14 days without a change file from the keeper, and only while OneDrive runs and
the folder is there.

### The readable copy

Written by the keeper's Shellie when the line has changed and then been quiet for five minutes, and at least hourly
during steady changes **(call)**. One writer, so no duplicates; it lags while the keeper's laptop is off.

- `Pages/index.md`, `Pages/wiki/` and `Pages/reads/` keep the brain's own layout, so links between pages work.
- Pictures a page shows are copied to `Pages/pictures/` and their links changed to match. Other links into `sources/` become
  plain text naming the source, since sources are not copied **(call: the owner asked for the pages)**.
- Each file ends with a line saying it is a copy from Shellie, that edits are overwritten, and when that page was copied.
- Only files with that line are overwritten or removed. Anything a person put there is left alone; if it sits where a
  page must go, the page is skipped and the keeper is told.
- `Read me first.md` says in plain words what the folder is, when the copy was last updated, to leave `Shellie/` alone,
  and how to use the pages with Claude, with instructions to paste into a Claude project ("start at index.md…").
- A setting of the brain, on by default, changed by the keeper. Off removes the copy.

Claude reaches the pages through its Microsoft 365 connector (an Entra admin approves it once) or, for Claude Code, by
opening the synced folder. Shellie does nothing for either beyond writing the files.

### Moving a brain from a git repo

The keeper gets **Move to a Teams folder** on a brain shared in a repo or Azure DevOps. The folder gets a **fresh start**:
the brain as it is on the day of the move, as one commit, as Share does. The earlier history, with everything removed
or scrubbed since the first share, stays in the old home (the owner, 2026-12-17). History in Shellie starts at the move and
says where the older history is.

1. The guide is the Teams one, with a first step that lists the members and says everyone should have this version of
   Shellie or newer.
2. Shellie syncs with the old home and runs Share's checks (a `/sync` when needed, the secrets scan). It writes the fresh
   commit to the folder, and only then commits a note in the old home that the brain moved (the folder's id and name) and
   pushes it. If either fails, the brain stays where it was and the new folder is removed, as nobody knows of it yet.
   Recorded commit ids are reset as at a share.
3. A member's Shellie that pulls the note shows "This brain moved to Teams" and opens the Teams join guide. Their settings
   for the brain stay. Work they had not sent yet is carried over as one commit on the new start, as the fold after a scrub
   does today (`BrainSync.fold`); if it clashes it is treated as an outside edit, so its text is kept as a note.
4. A member on an older Shellie does not understand the note and keeps sending to the old home. So the keeper's Shellie
   looks there once a day and carries what it finds over in the same way, as a change file of its own. It goes on until
   every member has sent something to the folder, shows the keeper who has not, and lets the keeper end it. **(call)**
5. A member who cannot reach the channel stops syncing and keeps their work, with a status saying so. They do not go on in
   the old home. Shellie never deletes the old repo.

### Safety

- The secrets scan runs before every send, as now, and also looks into merges made by hand, which are sent. Scrub says that files already sent stay in the folder and in
  SharePoint's history, so a real secret must be changed.
- Anyone who can edit the channel's files can change the brain, the skills its agents run included. This is what access to
  the repo means today, but a channel often has more people, so the dialog says it.
- The install name in a change file is not proof of who wrote it. Same as commits today.
- Telemetry: `brain.share`, `brain.join` and `brain.sync` get the new home as a value, plus a count of files that had to
  wait. Never a name, path or channel. `docs/telemetry.md` is updated with it.

## Order of work

Each step is usable and released on its own.

0. **Join from Get started**, with the ways to join that exist today. Small, and helps colleagues before the rest is there.
1. **The exchange**: change files, the line, the fixed rule, clashes, starting points, with the simulation. No screens.
2. **Share and join**: finding the folders, the choice and the guides for both ways, the card, status, the keeper.
3. **The readable copy.** Before building it, put a few pages in a real channel by hand and ask Claude about them through
   the connector. If it cannot read Markdown there, stop and come back to the owner about the format.
4. **Moving** a brain from a git repo, with a fresh start.

## What step 2 must handle (found while building step 1)

**Lock and cost**

- A sync holds the brain's git lock while a cloud-only file hangs, up to two minutes. Looking every minute would block
  jobs and commits almost all the time. Files that ran out of time need a growing pause.
- A sync with nothing to do is 13 git calls, plus about 4 per file that cannot be read. Skip it when the listing, HEAD
  and the waiting files are unchanged.
- `mayStillSend` runs inside that lock and must not call `withBrainGit`, which would wait for itself.

**Big files**

- Decide together on a limit by size, the pause, and clearing `tmp_pack_*` older than an hour. A starting point that
  never fits in 60 seconds leaves a partial pack on every try, so the disk can fill.
- Stop git when the app quits.
- A starting point whose last commit is a merge is read in full by every member, though they already have it.

**Jobs**

- Clear `started` when a job did not end well.
- Put the limit on repeats back, and weigh a keeper's wait longer than an hour. Redoing lost work cost 1.48 runs per
  source on average in the simulation, and 6 at worst.
- Capture the notes on the machine that made the edit.

**Versions**

- Two versions that write `index.md` differently can answer each other with `Brain: index` commits, as `refreshIndex`
  makes a commit that is sent.
- Check that git is at least 2.33 at share and join.
- A new `schemaVersion` of a brain file must also raise the folder's format in `brain.json`. An older Shellie now lets
  a `state.json` it cannot read lose a clash instead of stopping, so without that it would drop a newer one's
  bookkeeping.

**Safety**

- A secrets check that covers merges made by hand.
- A scrub for a folder brain without `BrainSync.fold`, covering `refs/shellie/kept/*`.

**Status**

- Show long waits, a merge that keeps failing and from whom, an install folder that cannot be read, `wholeError`, files
  moved aside, and `dirty` that lasts.

**Share and join**

- Set the commit identity after a join.
- Adopt a start that died.
- Fill a folder again that also lost its marker.
- Catch a duplicate `brain.json`.

**For real, on Windows**

- Placeholder files and folders, hard links being uploaded, and the time limit.

## Verification

- **A simulation** of two to five laptops on plain folders: random edits, jobs, clashes and joins, with files delayed,
  reordered, cut short, or withheld for a week. After everything is delivered: every laptop has the same files, no merge
  of Shellie's goes out on its own (a merge resolved by hand is sent, and a starting point can end in a merge), no
  loss is open, no job ran again more often than it lost (plus once for a
  keeper who stepped in), every lost edit is a note, and every recorded commit id exists. Failing
  runs are replayable from their seed.
- The merge gives the same commit id in two separate folders with different clocks, names and git settings.
- The existing share, join and merge tests keep passing: the git homes do not change.
- **For real, with the owner**: two laptops, one Windows, one real channel. Share, join, add on both at once, one offline
  for a while, then the readable copy. Simulated folders cannot show OneDrive's own delays, placeholders or macOS asking
  for permission to read the OneDrive folder.

## Left to the builder

- Where the line and the installs' commits are kept in the brain's repo. Step 1 keeps the heads as refs in
  `refs/shellie/heads/`, and after a move the line is HEAD.
- How `BrainSync` is split between a git home and a folder home.
- How the line is computed away from the brain folder, and caching it while the heads are the same.
- How to find OneDrive's folders and whether it runs, per platform, and how deep to look.
- File name details within the rules above, time limits, and wording.
