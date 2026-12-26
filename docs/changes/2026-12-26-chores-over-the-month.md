# Unattended work is spread over the month

Release 3 of `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (approved by the owner on 2026-12-26).

## What a person sees

- With a monthly budget set, bots, dreams and the brain's own jobs start only while **today's share** lasts. After that
  they wait until tomorrow. Until now they could use a whole month's money in a week. **This is on for everyone who has
  a budget with an amount.**
- What a person starts still runs: tasks, questions, a bot on an item, Dream now.
- It is said at the bot, on the Bots page, at Dreams, in the brain's Activity and in Home's "Today's budget".
- One notice a day per budget when its share is used. It goes with the warning "used up" in Settings › Budgets.
- Settings › Budgets has "Spread over the month" per budget. Off gives what it did before.

## How it works

- `brake.stops` (`src/main/budget/brake.ts`) answers `month`, `today` or null. Bots, dreams and brain jobs ask it before
  each start, so what waits goes on by itself after midnight (the brain within 15 minutes).
- All use counts, the person's own too: it is one budget.
- Work that runs is not stopped, so a day can end over its share; the next days get less. A build that has its
  item goes on, or it would keep every other build waiting; before a new one takes an item, and before a new round on
  what a colleague asked on a pull request, the budget is asked. A used-up month holds all of them.
- "Go on this month" also lifts the day's share: what is left to share is nothing then. With a higher budget there is a
  share again, and it is kept to.
- Work of the brain that waits goes at once when a person asks for it.
- That the notice was given is kept in `budget.json` under `<budget>:today:<day>`, as a kind older versions can read.

## Known gaps

- Someone who uses all of a day's share themselves every day sees their bots wait every day. A higher budget, or
  "Spread over the month" off, lets them go.
- A waiting job of the brain has no button of its own to run now; the same work can be started by hand where it has one.
- A budget with some use without a price has more used than Shellie knows.
