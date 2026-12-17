# Team week reader uses the shared helpers

Issue #490, branch `agent/issues/490-team-week-reader-rebuilds-maplimit-refsu`. A chore: users see no change. The page sends the same requests and shows the same rows.

## What changed

The team week reader (`src/main/bots/teamWeek.ts`, #489) had its own copies of three things the code already had:

- `inTurns`, a batching helper. It is gone; the reader calls `mapLimit(list, 5, fn)` from `src/main/async.ts`. The results keep their order. One small difference: when a request fails, `mapLimit` lets the requests already running finish before it throws. The part is still counted as unread.
- `AdoClient.refsWithCreator`, which sent the same `refs?filter=` request as `refsUnder`. There is now one method. `refsUnder` returns `{ name, creator }[]`, and `refsWithCreator` is removed from `AdoClient`, `MarksPart`, `AzureDevOpsTracker` and the test fakes. The callers that need only names map to `.name`: the fix bot (`fix.ts`), the merged pull request bot (`merged.ts`) and the bot item lists in `botHandlers.ts`.
- Two regexes and a literal `'shellie/bots/'` prefix that copied the mark and branch formats. `src/shared/botFix.ts` now has `BOT_MARKS_PREFIX` (used by `buildMark` and `buildMarks`), `parseBuildMark(ref)`, which takes a name with or without `refs/`, and `buildOfFixBranch(branch)`. The team week reader uses them. If the mark or branch format changes, the reader changes with it.

## Why

Before, a change to `buildMark` or `fixBranch` would have made the team week page stop showing builds and fixes, and no test or type error would have caught it.

## Tests

- `src/shared/botFix.test.ts` (new) checks round trips: `parseBuildMark` on `buildMark` and `buildMarks` names, `buildOfFixBranch` on `fixBranch`, and null for other names. It failed before the change.
- `teamWeek.test.ts`, `AdoClient.bots.test.ts`, `botHandlers.test.ts`, `fix.test.ts` and `merged.test.ts` now use the merged method, with the same expected rows.

## Not verified

- I did not run the app against a real Azure DevOps project. The real-run test `merged/realRun.test.ts` is updated but skipped without credentials.
- `mergedMarks` in `src/shared/botWiki.ts` still writes `shellie/bots/` itself. It was left alone because the spec keeps other bots' code out of scope.
