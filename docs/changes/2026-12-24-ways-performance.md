# Ways of working: a performance sweep (2026-12-24)

A sweep over everything built on 2026-12-24 for ways of working (#652 to #655), asked by the owner: "Can you do a performance sweep on all of we built today". Three reviewers measured on made-up brains; nothing was measured on Windows, where file calls and git processes cost more.

## What was slow, and what changed

Measured on a Mac, warm, brains of 100 ways / 1,000 uses / 2,000 sightings and 300 / 5,000 / 10,000:

| | 100 ways | 300 ways |
|---|---|---|
| Callers that only need the pages (`readWayPages`) | 95 → 1.4 ms | 788 → 4 ms |
| Figures, records and states of all ways (`waysOf`) | 39 → 4.8 ms | 621 → 23 ms |
| A full read with unchanged files | 95 → 21 ms | 788 → 106 ms |
| Typing 10 characters in a form on the tab | 331 → 11 ms | 1,015 → 6 ms |

- **Reading.** Five callers read every use and sighting file and used only the pages: they use `readWayPages` (`store.ts`). `prepareUses` (`src/shared/ways.ts`) indexes uses by page, parses each date once and sorts comparable work once per group; results were compared with the old code on 400 random brains and are the same. Way pages, uses and sightings go through `fileCache` as other brain pages do. Task setup, bots and the state event no longer read sightings.
- **The tab.** A card and a look's row redraw only for their own draft; opening another brain page asks `brain:ways:count` for the badge and reads the full view only while the tab is in front and the window visible; an action reads the view once, not twice (`useLiveQuery`, shared with Week, Cost and Home); cards off screen are not laid out (`content-visibility`).
- **Tokens.** A look-back job was sent every live way in full: 52,728 characters at 100 ways, 158,578 at 300. Above a budget of 24,000 characters (`knownWays.ts`) it gets every way's page and `when`, and the steps of the ways the task was given and of the closest others; a change proposed to a way whose steps were not shown is dropped. Below the budget only this changes: a way the task was given is listed in `known` as "(given above)", not repeated. The 60,000-character cap on a session's digest now holds (a made-up session of 1,000 long typed turns gave 2.02 MB; now 58,643 characters): above the cap the oldest typed lines go last.
- **Background.** Leftover look-backs resume after the launch has settled (`launchQuiet`, 45 s at most), not in the first seconds. The training's survey asks one remote per repository, not two git processes per session folder. Digesting a session yields every 200 turns (longest block of the main process on 50 MB: 112 → 4 ms). The hourly pass lists a brain's use files once (2,000 open tasks: 92 → 6 ms) and remembers the final answer of a completed pull request for the app's run. OpenCode's `sessionWork` runs in its worker; a missing Claude session file is looked for without blocking.

## Verified

- `npm test`: 16,913 passed, 60 skipped, 1 failed: `GitDirWatcher.test.ts`, which this change does not touch and which passed 3 of 3 alone (the computer was under load); typecheck clean; lint without errors.
- A separate reviewer compared old and new results (figures, the week, the weekly prompt) on 400 random brains: identical. It reproduced one regression of the sweep, which was then taken out: skipping a tracker connection after a timeout let one pull request that always times out block every later end on that connection.
- The tab before and after as screenshots: the same.

## Not verified

- Windows; the running app; find-in-page and scrolling with `content-visibility`.

## Known gaps

- The first full read after launch still opens every file (72 ms and 258 ms on the Mac).
- Above the budget, a job cannot compare with or change a way it was only shown by name; such a way still counts as seen again.
- The skill text (`templates.ts`) still says every known way comes with steps; the prompt itself explains the two exceptions. To be put right with the next skills version.
- Cache entries of a removed brain are not freed (neither are those of its pages).
- `brainHandlers.ts` imports `reviewRows` from the renderer's folder; it is pure code and belongs in `src/shared/`.
- A training does not show as paused during the 45 s after launch.
- Left on purpose: keeping the session survey's cache between launches; asking a tracker less often about old pull requests.
