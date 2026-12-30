# The live view from the running app, tidied

A cleanup of #765 (`2026-12-30-live-view-from-the-app.md`). It shows the same.

## What changed

- **It draws less.** While only calls go by it draws about 30 times a second instead of at the screen's own rate, and not at all
  when no line with calls is near the canvas. Files and tiles are placed again only when the moment or a branch changed.
- **The brain is read once a minute, not twice**: the figures use what the view read just before (at most 90 seconds old). What a
  person said yes to is still read each time. Only the pages of repositories are opened, not all pages.
- **`measure()` has `onlyKnown`** for figures of now. Before, made-up counts and days were put in the answers to get past its rules
  for names.
- **The scene judges, the engine draws**: `Lid.isBad` and `Scene.traffic` say what is wrong or still. What each kind of sheet does
  is one table (`LOOKS`).
- One way each to find a service's page (`sourcesOf`), to take a call to an app as one to a service (`targetIn`), to average a
  duration (`msOf`) and to read an encoded name (`decode`).
- The chosen environment is kept under `shellie.ui.liveEnvironment.<project>`; a choice made in v1.247.0 is asked once more.

## Verified

- All tests; the made-up shop in Chrome looks as before. A frame took 2.7 ms, before 6.5 ms (headless, on a Mac), and 9 KB went to
  the graphics card for each.

## Known gaps

- Which clone on this computer is a repository is decided in three places (`main.ts`, `handlers.ts`, `startBots.ts`), each a
  little different. One rule for all needs a choice about clones without a remote.
- As before: not run on a real project whose services call each other, or on Windows.
