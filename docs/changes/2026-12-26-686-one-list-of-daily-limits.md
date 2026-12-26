# The Limits page and the unattended brake share one list of daily limits (2026-12-26)

Issue #686, branch `agent/issues/686-daily-limits-are-collected-twice-limitro`. The nightly agent saw that `limitRows` (Limits page, #670) and `dailyLimits` (unattended forecast and brake, #669) each walked the brains, the projects with bots on, their bot pages and the bots that may build, and each kept its own copy of which ledger records count against which limit. A change to one could make the page and the brake disagree, and each read the bot pages with git again.

## What changed

- `dailyLimits` is the one walk. Each limit now also carries `what` (brain, bots, bot, builds, computer), `short` (its name on the Limits page) and `models` (type `ListedLimit` in `src/main/budget/unattended.ts`). With `{ all: true }` it also lists each bot's own limit and the limit over all projects' bots; without it the list is what the brake always had (brains, the bots of each project, the builds).
- `limitRows` maps over that list: `used` by `what`, `euros` from the models' prices, `eurPerToken` from the limit's own `counts`. Its copied record tests, `isOf` and its read of the bot pages are gone.
- The `limits` handler in `src/main.ts` calls `dailyLimits` once per refresh, so the bot pages are read once per project for it.
- No change for users: row order, names and values of the Limits page, and the brake's limits, stay the same. No telemetry events change.

## Known gaps

- The forecast (`createUnattended`) still reads the bot pages on its own look; no caching across the two was added.
- Not verified in the running app or on Windows; only unit tests on macOS.
