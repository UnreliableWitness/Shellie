# A run is priced request by request

Some models cost more per token when a request is large: Claude Haiku 5.5 five times as much over 100K of input, many
GPT and Grok models up to twice as much over 200K or 272K. Shellie added up everything a run used and priced the sum as one
request, so a long run of small requests got the price of a large one.

## What was wrong

- The price on the Bot tab, and so a bot's limit in euros: up to 5 times too high for Haiku.
- The price of a dream with Claude Code, which counts for the brain's limit of the day.
- The euro limits of bots and dreams with OpenCode: there a whole day was added up.

A bot or a dream could so stop for the day too early. The Cost page and the export were right: the ledger prices each
request by itself. Limits in tokens were right too.

- A bot or dream with Claude Code that hit the subscription's limit had no price at all when it ended without a result,
  and a limit in euros then stopped the rest of the day.

## How it works

- `src/main/pricing/requests.ts` is the one place for it: a request keeps its own size, which picks its price.
- Claude Code's messages tell the input of each request, but the output only in part; the result tells all of it, without
  saying which request it was of. What is missing is spread evenly over the requests of that model.
- A model that only the result names, a small call Claude Code makes by itself, has the price of small requests.
- For OpenCode the day's requests are added up by model and price tier, which gives the same price as one by one.

## What was verified

One real run with Claude Code (Haiku), 7 requests of 5K to 179K of input: USD 0.12312, and Claude Code itself says
USD 0.12316. The old way gave USD 0.20465. OpenCode was checked with the automatic tests only.

## Known gaps

- What was used before the update keeps the price it got then. For the limits that is only the day of the update.
- When a run has both small and large requests, the output that is spread can be a little off.
- A helper of Claude Code whose messages are not printed is priced as small requests, also when they were large.
