# One table for where a bot starts, and one place for its marks

Issue #543, branch `agent/issues/543-wiki-bot-copies-bot-wiring-by-start-kind`. Found by the nightly simplify review. No change for users.

## What changed

Each bot that starts on something other than a work item (pull request, merged pull request, failed build) was wired by copying the previous one. Now:

- `startBotScheduler` (`src/main/bots/scheduler.ts`) builds one record, `byStart`, keyed by `blocksOf(bot).starts`, with `{ look, run, tryRun }` for each of the three. The look, the run, the shadow run and the try all take their function from it. A bot with no entry goes the old way: keeper, then a bot made of blocks, then Triage. `onPr`, `onMerged`, `onBuild` and the three ternary chains are gone. `BotSchedulerDeps` keeps its flat fields (`pr`, `tryPr`, `prLook`, …), so `startBots.ts` and the tests that build it do not change.
- `botHandlers.ts` finds the bot once (`startOf`) and picks by its start in `picksByStart`; forgiving a pull request uses the same key. The query parsing the three picks lists each repeated is one `searchOf`.
- `marksIn(marks, place, prefix)` in `src/main/bots/marks.ts` is the one place a bot's marks under a prefix are looked up: one `refsUnder` per repository, `refs/` stripped there. `lookMerged`, `lookBuilds`, `buildPicks` and `mergedPicks` use it. The picks lists still show a mark they could not read as none.

To add a start kind: its three functions in `BotSchedulerDeps` and `startBots.ts`, one entry in `byStart`, and, if it can be tried from the list, one in `picksByStart`.

Not changed: posting a try (`postTry` in `startBots.ts`) chooses by what the run kept (`run.wiki`, `run.pr`), not by the bot's start, since the bot may have changed since the try. `teamWeek` (#490) is left as it is. Mark names, `prKey`/`buildKey` and telemetry are the same.

## Tests

`marks.test.ts` covers `marksIn`: one read per repository for many lookups, a mark with `refs/` found, an unknown repository has none, a failed read fails. `scheduler.test.ts` adds that a bot of each start kind in shadow runs as its own try; the look, run and try per kind were already covered and pass unchanged, as do `merged.test.ts`, `fix.test.ts` and `botHandlers.test.ts`.

## Not verified

Not run in the app, and not run on Windows.
