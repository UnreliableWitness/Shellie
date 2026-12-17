# Bots: a line in the left bar, and an overview made for many bots (2026-12-06)

## Why

The owner did not find the Bots page ("it is not accessible at all"), found it looking "Pretty bad", and on the first
design said: "We Will have n number of type of bots and you can only accomodate triage". They asked for a Bots entry in
the left bar below the brain and a pleasing overview, and approved the second design ("Looks good"):
https://claude.ai/artifact/NqtaQa9xfhWnVRrDM4QoMV

## How it works

- **Left bar** (`TaskNav.tsx`, `BotsItem`): a Bots line below the brains, shown when there is a project. `navMark` in
  `botWords.ts` decides what stands beside the name: "Working" with a green pulse while a bot runs on this computer,
  the dot other places use when something waits for the person, "Off here" when the project has bots this computer
  does not run, nothing when all is quiet. `NavItem` got a `trail` for those words; in the rail they become the dot.
- **Bots page** (`BotsScreen.tsx`), top to bottom:
  - one strip with how things stand now and its action (the old "Now" fact);
  - three tiles: today's tokens with a meter against the limit and when this computer takes work; this computer's
    week as a bar a day (`weekDays`: posted and failed runs, tries left out); the team's computers;
  - "Waiting for you", only when something waits;
  - "The crew": a grid with a card a bot (`repeat(auto-fill, minmax(290px, 1fr))`), so any number fits. A card is one
    button that opens the bot: its creature on a round ground in its own colour, name, chip, what its kind does, and
    a foot line (what it is working on, or its week). The bot that runs has a green edge.
  - "Runs": the table kept, each row with a mark for how it ended and the bot's creature; chips above it show All,
    one per bot when there are several, Failed when something failed, This computer when colleagues' runs are listed.
- `BotFact` and the four-facts card are gone.

## Verified

- `BotScreens.test.tsx` (crew card, chips, marks, the week), `TaskNav.test.tsx` (the Bots line, working), `botWords.test.ts` (`navMark`).
- The real page and left bar rendered in a browser with sample data (four bots, dark theme) and looked at.

## Known gaps

- Only Triage exists: every card says Triage's sentence until other kinds bring their own (`KIND_DOES`), and a
  colleague's run has no bot in Azure DevOps, so it shows the first bot's creature.
- Not seen in the light theme, in the rail, in the packaged app or on Windows.
- The design's "Add a bot" card is not built: there is no second kind to add.
