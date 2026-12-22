# Prices for Claude Opus 5.6 and Sonnet 5.6

Date: 2026-12-22. Asked by the owner.

## What changed

`src/main/pricing/officialRates.ts` knows both models, from
https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-22), in dollars per million tokens:

| Model             | Input | Cache hit | 5m cache write | 1h cache write | Output |
| ----------------- | ----- | --------- | -------------- | -------------- | ------ |
| Opus 5.6          | 4     | 0.20      | 5              | 8              | 20     |
| Opus 5.6, fast    | 8     | 0.40      | 10             | 16             | 40     |
| Sonnet 5.6        | 2     | 0.10      | 2.50           | 4              | 10     |

They are the prices of the 5.5 models. Requests already recorded without a price get one after the update: the
ledger and the usage store price them again when Shellie starts, the budget on its next pass with a new request (or the next day). A price the person set for one of these models
under Settings › AI cost › Prices gives way to the official one.

## Known gaps

- The other Claude rates were compared with the same page and still match. The Copilot rates were not read again,
  so "official prices as of" stays at 2026-10-14.
