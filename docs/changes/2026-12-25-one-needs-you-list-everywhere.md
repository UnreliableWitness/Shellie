# One list of what needs you: everything on it, and the nav reads it

The rest of step 3 of `docs/superpowers/plans/2026-12-25-one-story.md`. Design:
`docs/superpowers/specs/2026-12-25-one-needs-you-list-design.md`; before it:
`docs/changes/2026-12-25-one-needs-you-list-model.md`.

## What changed

- **Home's "Needs you" has the rows that were missing:** a command an agent asks to run on UAT or Production; a
  repository whose commands from the project wait for this computer's yes; what the bots need (fixes, the
  Implementer's questions and builds, a bot that needs an OK); a daily limit that stopped a brain or the bots;
  kept proposals on a branch without a task; an answer that came while nobody looked.
- **This computer's failing check is a row** in the same list, no longer a line of its own above it. Putting it away
  still lasts until a different set of checks fails.
- **What holds work up says so** under its text, and comes first.
- **The nav's "For you" is "Needs you"**: the first three rows of the same list, then "n more" to Home. A running
  dream and a brain to join keep their line below it, without the heading when they stand there alone.
- **A brain's Home** also lists ways of working that wait for a look, and its tab counts them.
- Under it: `NeedsProvider` (around the shell) gathers the list once, and `useNeeds` hands it to Home and the nav;
  `botNeeds` is the one place that says what the bots need, for the Bots page and the list; `useNeedAct` goes to
  where a row is answered.

## Claude's calls

- The nav leaves out what it already shows (a waiting task's own row, the brain's reading dot) and release news, and
  shows no rows while Home is open, where the whole list stands beside it.
- A brain's Home keeps its own words (`homeWaiting`), which say more than one row per brain can. It counts from the
  same calls.
- The Brain keeper's proposals and questions are the brain's row, so they are not listed again as a bot's.
- A build that waits for a person is the bot's row; its task gets no second one.
- A limit is last of what holds work up: it goes on by itself tomorrow.
- `from` and `brainId`, and the filters on them, are gone from the model: no place needed them.
- Commands are asked for the project in front only, as the brain rows are.
- The design's `needs.shown` event stays unbuilt: a row's click says enough. A click in the nav is `home.clicked`
  with `nav-needs-<kind>`.

## Verified

`npm run typecheck`, `npm run lint` and the whole renderer test project (4623 tests). In the full local run three
file-watcher tests failed (`GitDirWatcher.test.ts`, two; `handlers.part2.test.ts`, one), and again on their own;
this change touches nothing in `src/main` or `src/shared`. Seen by eye with test data in a browser: Home's list and
the nav's block, dark theme.

## Known gaps

- Not seen on Windows, nor with real bots, a real approval or a real limit; the check by eye used test data.
- A row for the monthly budget comes with step 5, when the budget can stop work.
