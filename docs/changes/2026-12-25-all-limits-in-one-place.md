# All limits in one place

Release B of step 5 of `docs/superpowers/plans/2026-12-25-one-story.md`. Spec:
`docs/superpowers/specs/2026-12-25-ai-and-cost-design.md`.

## What changed

- **Cost is now "AI and cost"**, with two tabs: "What it cost" (the page as it was) and "Limits".
- **Limits shows every daily limit of this computer in one table**: each brain, each project's bots, each bot, the
  Implementer's builds, and all projects together. Each has what it used today and is changed where it stands.
- **Every limit can be in euros or tokens.** Before, only a project's bots could. A limit stays in the unit it was
  typed in and reads "about" in the other. Limits already set are the same as before.
- **The old places say the limit and lead here**: Settings (Brains), Brain (what runs by itself), Bots (how bots run)
  and a bot's page. The card that asks for the OK for builds still lets their limit be typed.
- **A brain's header says what it cost today** and how much of its limit that is.

## How it works

- `src/shared/dayLimit.ts`: a limit with its unit, and what was used in that unit. The euros are kept beside the
  tokens (`dailyEurCap`, `limitsEur`, `buildLimitsEur`, `computerLimitEur`) and go before them, so an older Shellie
  goes by the tokens it knows.
- A use without a price leaves no room under a limit in euros, so such a limit is refused for a model without a price.
- `limits:get` (`src/main/budget/limits.ts`) gives the rows. "About" uses the average price of the same work over
  four weeks. Saving goes through the channels that were there.
- Bots and builds now also keep the euros of a day (`BotStore`, `BuildStore`).

## Verified

Tests for each limit in both units, for what is kept, and for the table; the page seen in dark and light at 960 wide
with made-up data. Not run for real over a day in which a limit in euros is reached.

## Known gaps

- What a bot or a build used on the day of the update before the update has no euros, so a limit in euros on one bot
  or its builds counts from the update on that day.
- A bot's own row counts a run when it ends, as its limit always did.
- Models are not on the page yet: that is release C.
