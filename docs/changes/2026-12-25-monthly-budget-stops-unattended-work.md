# A used-up monthly budget stops unattended work, and a forecast says what it may still spend

Release A of step 5 of `docs/superpowers/plans/2026-12-25-one-story.md`. Spec:
`docs/superpowers/specs/2026-12-25-ai-and-cost-design.md` (approved by the owner on 2026-12-25).

## What changed

- **A used-up Claude or Copilot budget stops new unattended work paid from it**: bot runs, the next step of a build,
  dreams that start by themselves, and the brain's background jobs. Until now a budget only warned. Whoever is over
  budget when this version arrives sees their bots stop.
- **What a person starts still runs**: tasks, questions, adding to the brain, a try, starting a bot on an item, Dream
  now, and learning from past work.
- **"Needs you" says so**, with "Go on this month" for a budget the person set. One the company's cost server set
  cannot be passed.
- **Cost has "Unattended work"**: what it cost this period, about how much more until the period ends, and at most how
  much. Home has the same in one line.

## How it works

- `src/main/budget/brake.ts` decides per budget; `vendorOfModel` (`src/shared/unattended.ts`) says which budget a model
  is paid from. A model of another provider is in no budget and goes on.
- With a budget set and the usage never read yet, unattended work waits for the first read.
- "Go on this month" is kept as the first day of the period it holds for (`budgetGoOn`), so it ends by itself.
- A brain's held jobs stay in its queue, marked `waitsFor: 'budget'`, and go on when the budget has room (looked at
  every 15 minutes, and at once after "Go on").
- The forecast (`unattendedView`) uses the ledger. "About" is the average a day of the last 28 days; "at most" adds up
  the daily limits, never more than what is left of the budget. A limit in tokens counts at the average price of its
  own use.
- A build counts against its own daily limit only, so it is a line of its own in "at most".

## Verified

Tests for each kind of unattended work and for the same work started by a person; the forecast on made-up records;
the Cost band, Home's line and the "Needs you" rows seen in dark and light with made-up data. Not run for real against
a budget that was used up.

## Known gaps

- A brain on OpenCode without a chosen model is in no budget: Shellie does not know which provider pays.
- Held brain jobs live in memory, as those held by the daily limit do: a restart forgets a weekly summary that waited.
- The brain's cost includes what a person asked it, because its use is kept as one.
- All limits on one page, one unit, and one way to choose a model are releases B and C.
