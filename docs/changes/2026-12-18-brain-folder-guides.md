# Sharing a brain through Teams: the guides and the status (step 2b)

Design: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`. Plan: `docs/superpowers/plans/2026-12-18-brain-folder-guides.md`. What is under it: `2026-12-18-brain-folder-home.md` (step 2a).

A person can now share a brain through a folder in a Teams channel, and join one, on screen. **Teams is off by default**: Settings › Appearance › "Try sharing a brain through Teams" (`teamsSharing`). It stays off until the test on two laptops below has passed; then the setting goes away. With it off nothing says Teams, and sharing through git has new screens with the same steps and calls.

## How it works

- **Two ways, each a guide** (`components/brain/share`, `join`, `guide`). A guide is a list of steps. Shellie checks each step itself, ticks it, and opens the next one. While a Teams guide is open it looks every 3 seconds (`brain:teams:look`); a worse answer counts only when the next look says it too. On Windows the accounts and libraries are read from the registry at most once a minute, as starting processes is slow there; whether OneDrive runs is asked every time.
- **Libraries added with "Sync" count too.** On Windows they stand outside the account's folder (`%USERPROFILE%\<Organization>\<Library>`) and come from the registry (`libraries` in `OneDriveState`). On a Mac they are in `OneDrive-SharedLibraries-<Organization>`, which is listed as an account.
- **A share belongs to the brain, not to the card** (`shareWait.ts`), and a join to its place, not to the screen (`joinRun.ts`). Closing the screen changes nothing about them, and opening it again shows them. Nothing is shared twice, and a sync that costs tokens is never queued a second time by itself.
- **The team's brain is found.** Home, Get started, the project page, the left list and the create page offer "Your team has a brain" for a Teams folder too, when the search in git found none. While there is nothing to offer, Shellie looks again once a minute and when its window shows: one look for the whole window (`useTeamBrains.ts`).
- **The status says one thing**, the first that holds (`teamsStatus` in `src/shared/brainShare.ts`). What is well stands in the header. What is wrong stands under it, with the button that helps: Open OneDrive, Choose it again, Fill the folder again, Remove it, I checked it myself, Got it. Sources shows the same words and buttons.
- **After sharing or joining** it says "First sync with the Teams folder…" until that sync ended, for at most 10 minutes.
- **A scrub** says what it could not undo, until the person closes it.
- **Telemetry:** `brain.guide` counts where people stop: `way`, `kind`, `step`, and `opened`, then `done` or `left`. See `docs/telemetry.md`.

## Verified

- Tests: the suite, typecheck and lint.
- In the app, on a Mac, by pressing the controls: two dev apps, Anna and Bert, each with their own data folder and home folder. In each home a plain folder stood in for OneDrive, and a script copied new files between the two every 2 seconds. Seen at 1440 × 900 and 960 × 600, in dark and light:
  - the setting off and on; the choice; changing over to git and back
  - OneDrive stopped and started while the guide was open: the step ticked by itself
  - the channel folder picked, the warning, the share, the text to paste
  - the card on Home and Get started, the join, and the brain's page
  - a page Anna added by hand, at Bert's after 40 seconds without Sync now
  - OneDrive stopped; the folder moved away and chosen again, with a wrong folder first; the files removed and filled again; archived and restored
  - a scrub of a value that was sent; the sharing line; leaving and joining again; the words of Stop sharing
- Stand-ins, so not seen for real: OneDrive, `pgrep` (whether it runs), `open` (opening OneDrive and Teams), and the system's window for choosing a folder. Requests to other machines were blocked.

The app check led to these fixes: "Not in sync yet" no longer shows just after a share; the brain's name is no longer cut at 960 px by the status; the steps that come later are readable; the scrub form speaks of the Teams folder and not of a server; the buttons of Leave and Stop sharing stay in view at 960 px.

## Known gaps

- **Never on a real OneDrive folder, nor on a real Windows laptop.** That is the test below.
- Not seen in the app: a held brain and its release, "Waiting for a file from …", a file in the way, lost jobs, a share that runs its sync to the end, possible secrets while sharing, and Add project on the way to a join.
- **An edit made by hand in the brain's files** can take up to 15 minutes to be noticed, and until then the status does not count it. Opening the brain's page or Sync now takes it at once.
- **OneDrive stopping or starting** is seen within 2 minutes on the brain's page (in a guide within seconds).
- **OneDrive paused, offline or signed out is not seen**: Shellie only sees whether the app runs and whether the folder is there.
- On Windows a sign-in to a work account, or a library that was just added with "Sync", can take a minute to show in a guide.
- Whether something syncs the folder is stored when it is shared, joined or chosen again (`sharing.folder.synced`), and not looked at after that.
- A library whose name the Windows console cannot print is looked up under the home folder only. One elsewhere is not listed; Choose the folder myself works.
- Joining from Get started goes on with the next step of the setup, not to the brain's page.
- The "Sources" link in the share card closes the card; a share that waits for its sync goes on when the card is open again.
- "I checked it myself" does not send when a file too large to check has a possible secret that Shellie does find: the brain is held again. Such a file that was not sent yet has no way out but removing it.
- Choose it again refuses a channel folder while another brain in it is not downloaded yet, or has a copied file. Choosing the brain's own folder works.
- The count of files too large to check includes files that Shellie merges line by line.
- A folder emptied of everything, its `brain.json` too, offers only Choose it again. A brain folder that was deleted does too, as that can be a colleague's way to end the sharing: share anew.
- After Fill the folder again the header shows the time of the last change that was sent, not of the fill.
- At 960 px the name is a little shortened while the chip with a colleague's news shows, and the status gives its place to that chip, "Archived · not synced" too. Sources does show it.

## The test on two laptops

For the owner. Two laptops, one with Windows, each signed in to OneDrive with a work account, and one real Teams channel without customers in it. Take a small brain. If one of the laptops has an accent in the name of its OneDrive folder (such as "OneDrive - Société"), use that one: it is worth testing. "First" is the laptop that shares, "second" the one that joins.

1. **Both:** update Shellie to the same version. Turn on Settings › Appearance › "Try sharing a brain through Teams". _You see:_ Share on a brain now asks "Through Teams" or "Through git".
2. **First:** quit OneDrive. Open the brain, Share, Share through Teams. _You see:_ "OneDrive isn't running". Press Open OneDrive. _You see:_ the app starts, and the step ticks by itself within some seconds.
3. **First:** if the channel's folder is not in your OneDrive, follow the two lines in the guide. _You see:_ the folder appears by itself. On the laptop with the accent: the folder is in the list, with its name written right.
4. **First:** pick the channel's folder and press Use this folder, then Share in …. A brain with new sources syncs first, which costs tokens and can take minutes. _You see:_ "Shared. Tell your colleagues".
5. **First:** press Copy the text and Open Teams, go to the channel, and paste it there. _You see:_ Teams opens, and the channel's files hold "Shellie brain - …".
6. **Second:** in Teams, choose Add shortcut to OneDrive on the channel's files. Open Shellie. The project must be in Shellie, without a brain of its own, an archived one included: delete that first. _You see:_ "Your team has a brain for …" in the left list and on the project's page, and on Home while the setup there still offers a brain. It can take a minute after the folder is on the laptop.
7. **Second:** press Join and follow the steps. On Windows the files can still be in the cloud: the guide then says that OneDrive is still bringing them, and goes on by itself. _You see:_ the brain's page with the same pages as on the first laptop, or the next step of the setup when you came from Get started.
8. **First:** add a short text in Add, and wait for it to be captured. _You see:_ "Sent to the Teams folder", and within some minutes the page on the second laptop, with a chip that says who added it. Note how long it took.
9. **Both at once:** add a different text on each laptop in the same minute. _You see:_ after some minutes both laptops have both, and both say "up to date". Nobody is asked anything.
10. **Both at once, the same page:** change the same sentence of one page on both, and press Sync now on both (Sources › Colleagues). _You see:_ both end with the same page. The text that lost is kept as a note in the sources.
11. **Second:** turn off Wi-Fi for an hour and add something. Add something on the first too. _You see:_ the second goes on working. With Wi-Fi back, both have everything within some minutes.
12. **First:** add a large source file: a deck or PDF of 50 to 150 MB (one over 200 MB comes in only after Sync now). _You see:_ the first stays usable. The second gets it after a while; if it takes over an hour, it says "Waiting for a file from" and the name.
13. **Second:** right-click "Shellie brain - …" in OneDrive and choose Free up space, then restart Shellie. _You see:_ the brain still opens, and new changes still come in.
14. **Second:** remove the shortcut in OneDrive. _You see:_ within 2 minutes "Can't find the Teams folder". Add the shortcut again. _You see:_ when it comes back at the same place, Shellie goes on by itself within 2 minutes. Only when it is at another place, such as under another name: press Choose it again and pick it.
15. **Both:** look in the brain's folder in Teams. _You see:_ no files with "copy", a laptop's name or "conflict" in their names.
16. **Second:** Settings › the project › Brains › Leave. _You see:_ the first laptop keeps the brain, and the files in Teams are still there.
17. **The Windows laptop:** remove the channel's shortcut from OneDrive, and delete the brain in Shellie if it has one. In Teams, choose Sync on the channel's files instead. _You see:_ the folder in Explorer under the name of your organization, next to OneDrive. Within about two minutes Shellie finds the brain in it, and the card "Your team has a brain for …" shows. Join, and add a short text. _You see:_ it reaches the other laptop.
18. **Second:** pause syncing in OneDrive, add something, and look at the status. Then do the same signed out of OneDrive, and sign in again. Write down what the status says each time. Shellie only sees whether the OneDrive app runs and whether the folder is there, so it can say "Sent to the Teams folder" or "up to date" while nothing is uploaded.

All through the test, on Windows: note any moment Shellie freezes while a guide is open, with the time and the step.

Write down for each step what you saw when it was different, with the time, and which laptop. If all is well, the setting can go and Teams is there for everyone.
