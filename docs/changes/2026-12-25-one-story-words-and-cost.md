# One story: the words, and one figure for cost

Steps 1 and 2 of `docs/superpowers/plans/2026-12-25-one-story.md`, which follows the concept sweep of 2026-12-25.
The owner agreed to the sweep's findings and asked for everything in the plan to be built.

## What changed

**The story and the words (step 1)**

- `CLAUDE.md` and the README open with one sentence, "Your agents write the code. Shellie runs the project.", and
  `CLAUDE.md` lists the five points every feature has to fit, with the dark factory as the aim.
- `docs/words.md` is new: one word per thing, and the words that are retired.
- The README says what it left out: the brain's structure, the brain as the project, the Implementer, ways of
  working, and hours as what a company invoices from.
- On screen a day's limit has one name, "daily limit": it was "Daily token cap" (brain), "Limit a day" (bots) and
  "How much it may spend a day" (dreams), with "daily budget" in some texts.
- The Dreams page's list is "Needs you", as on Home and Bots. "Waiting for you" stays as the state of one thing.
- The Dreaming setting says that dreams can also propose brain updates; the Sources row for task sessions says they
  are read for ways of working too.

**One figure for cost (step 2)**

- A price set in Settings › AI cost now reaches dreams, bots and builds (`priceDreamEur`, `hasPrice` read the price
  book, as the ledger does). A model the person priced can have a euro limit, and its runs show a cost.
- Finish and the Done page take each tool's cost from the ledger (`usage:costByTool`, `ledgerEurByTool`), so the
  lines add up to the total above them. Without ledger records for the task they show the usage store's, as before.
- Home's "AI cost · this month" said "in Shellie's tasks" while it counts tasks, bot runs and dreams. It says so now,
  with a `HelpTip` on what is in it and what is not. The budget note says budgets run over their own month and count
  use outside Shellie too.
- The Cost page's "Agent time" tile says that it counts two agents at once as one, and that the report's agent hours
  add each agent's own. "Active time" says it is the report's person hours.
- The Sprint page's Task column says its cost is the task's whole cost, also from before the sprint.
- Cost has a place in Home's Places (it could only be reached from the palette and two links).

## Verified

- `npm test`, `npm run typecheck`, `npm run lint`.
- New tests: own prices in `src/main/dreams/limit.test.ts`; the per-tool split in
  `src/main/ipc/handlers.part3.test.ts` and `src/renderer/screens/FinishScreen.test.tsx`.
- Not seen in the running app.

## Known gaps

- A bot run's cost on the bot pages is still the euros stored when it ran; it does not follow a later change of
  price or rate, while the Cost page's ledger figure does. Repricing needs the run's tokens per model in its record.
- Project's "AI cost this month" still shows a count of tasks beside a sum that includes bot runs and dreams.
- The Usage tab still counts live from the usage store and says "as invoiced" when the ledger differs (the owner's
  choice of 2026-11-29).
- Tile labels "Active time" and "Agent time" are not yet "person hours" and "agent hours"; that comes with step 5's
  page.
- The site (`shellie-site`) already opens with the sentence; its sections were not touched here.
