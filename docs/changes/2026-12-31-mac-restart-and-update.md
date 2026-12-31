# "Restart and update" works on a Mac again

## What went wrong

On a Mac "Restart and update" closed the window and did nothing else. Shellie kept running without a window, and opening
it again showed the same version with the same card.

Shellie goes on checking for updates while a downloaded one waits. On a Mac each check went straight to Squirrel.Mac. For
an update it already has, that answers "nothing new", and Electron takes it for "there is no update"
(`g_update_available` in its `auto_updater_mac.mm`). After that `quitAndInstall` closes the windows and gives up with "No
update available, can't quit and install". So the button worked only until the first check after the download, at most
about ten minutes. Electron's main branch still does this (2026-12-31).

## What changed

- On a Mac too, Shellie asks the feed first, as it did on Windows (`probeFeed`).
- While an update waits for its restart, only a version known to be another one starts the updater. When the feed cannot
  be asked or read, Shellie waits for the next check.
- When the updater says "nothing new" all the same, the download no longer counts as ready. It is fetched again at the
  next check. Until then the button says that no update is ready, instead of closing the window.

## Verified

- Seen on the owner's Mac: v1.207.0 had run since 23 December, ShipIt waited for it to end, and its request still said
  `launchAfterInstallation = false`, which a restart that works sets to true. The cause was then read in the source of
  Electron 45.7.0 and Squirrel.Mac.
- Unit tests, seen to fail first. Not tried with a signed build: that takes two releases.

## Known gaps

- A version before this one cannot be helped from here: quit it with Cmd+Q and open it again. Squirrel installs the
  waiting update once Shellie has quit.
- When Squirrel fails after the windows closed for another reason, Shellie still stays open without a window.
