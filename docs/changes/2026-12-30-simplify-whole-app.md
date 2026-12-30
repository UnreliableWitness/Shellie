# Simplify pass over the whole app

The owner asked for a simplify on all the code. No spec. Four reviews (reuse, simplification, efficiency, altitude) read all of `src`, `reader` and `tools`; about 130 findings were merged into one list and applied per area. What a person sees and gets stays the same: words, figures, safety checks, stored data.

## What changed

**One copy of each rule.** Shared now, instead of 2 to 25 copies each:

- `src/main/async.ts` `serialByKey()` (and the existing `serial()` in the stores that built their own queue)
- `src/shared/text.ts` `orList`, `spacedNumber`, `round6`, `sameName`, `capital`, `escapeRegExp`; `src/shared/time.ts` `weekStart`; `src/shared/guards.ts` `asRecord`; `src/shared/trackers.ts` `onTracker`, `trackerWords`
- `src/renderer/localStorage.ts` `readText`, `readJson`, `writeStored`: no hand-written try/catch around local storage any more. Keys and stored text are the same.
- `src/main/usage/wire.ts` `readBody`; `src/main/brain/answerJobs.ts` for the two jobs that only answer; `src/main/time/timeHandlers.ts` `baselineKeyOf`; `goesOffWithOthers` in `src/shared/bots.ts`
- `tools/agents/start.mjs` and `tools/ado/client.mjs` for the start of the scripts

**Code where it belongs.** Moved unchanged:

- The runner of every headless agent left the pull request summary: `src/main/agents/{run,claudeOutput,endRun}.ts`. Bots and dreams no longer import each other.
- `src/main/ipc/handlers.ts` went from 6,089 to 4,504 lines: connections, repositories, secrets, the line, the cost server, the pull request writer and sending a dream have files of their own beside their subject.
- `brainHandlers.ts` 3,330 to 2,595 (`jobOutput.ts`, `ontology/ontologyHandlers.ts`, `project/projectPageHandlers.ts`), `store.ts` 1,413 to 962 (`store/askSlice.ts`), the queries of Azure DevOps in `trackers/azure/wiql.ts`, the item pickers in `bots/itemPicks.ts`, four pieces of logic out of `main.ts`.

**Dead code out.** `LimitStep.tsx` with its styles, the channels `brain:files` and `brain:azure:overviews`, the euros of a link pass that no screen showed, view fields nobody read, options no caller passed, functions only tests used, and 223 needless `export`s, so lint can find the next dead one.

**Cheaper.** `TimeStore` copies only what changes and writes compact JSON, and points of one message are one write. A task's documents ask for their transcripts several at a time.

## Reviews

Two independent reviews compared old and new code by running both: 40 random runs of agent time gave equal files, 27 requests to the usage server equal answers, 152 starts of the GitHub agents' scripts equal output, exit codes and calls. All channels but the two above are there once. Found and fixed: the Azure DevOps check scripts went on after a sign-in page instead of stopping.

## Seen in the real app (macOS)

The production bundles of `main` and of this branch, each started on the same scratch data: 54 pages, tabs and menus had the same text and the same computed look of every element. A terminal, the change badge against plain git and the live view work, with no new error in the page. The packaged app's smoke check passes.

## Slightly different, on purpose

- When a write of agent time fails, the points of that whole message are lost instead of one of them; there are fewer writes.
- `time.json` has no white space.

## Left out, for the owner to decide

- **The tasks core in `handlers.ts`** (about 2,000 lines) and **the `AdoClient` class** (about 2,300): large moves without a gain a person sees, in code where a mistake costs work.
- **Facts about a page are kept in four lists** (`App.tsx`, `store.ts`). They have drifted: the live view follows a project switch but is not remembered for it. One table would settle that, and changes it.
- **Brain tests on the made-up git**: 14 files went from 141 s to 40 s here, but would no longer prove the git commands.
- Setup tabs as a list of agents, connection status inside the tracker registry, stores that announce their own changes, one delay before Enter in a terminal: each changes behaviour or stored data.
- `tools/ci/test-timings.json` is from 2026-12-22 and lacks a quarter of the test files; a fresh one makes the slowest Windows part about 14% shorter (estimate). It needs a full run on `main` after this change.

## Not verified

- Windows, apart from CI. Real agents. The Azure DevOps check scripts against a real organisation.
