# Bots: Make a bot is a form with everything a bot is made of

2026-12-16. Asked by the owner, with a photo of the old page: one text box, an ask for a bot that updates the wiki,
the answer "A bot cannot do that", and nothing to do next. "It looks like this is very much unfinished ... a
full-fledged bot creation screen with all input, trigger, output, errors". The owner said to do the screen and the
wiki bot both and to run unattended; this is the screen. The wiki parts (a start on a merged pull request, a write to
the wiki) follow in their own change.

## What it is now

Make a bot (`BotMakeScreen`) is one page, the same before and after anything is drafted:

- **Say it** on top: the ask box as before. Its answer fills in the form; a refusal stays there as an answer, and
  the form under it shows what a bot can be made of.
- **The form** (`components/bots/BotForm.tsx`): name, 1 when it starts, 2 what it may read, 3 what it writes (with
  the tags it may set), 4 the job, 5 its face. Every part shows the whole menu. What a start always has is ticked
  and fixed ("Always"); what it cannot have is greyed with the reason in a line. Choosing another start moves the
  bot to it: what that start always has is added, what it cannot have is dropped.
- **What it may do** beside it: the same text a colleague will read and tick (`BotMay`), said from the form as it
  is at that moment, with the bot's mark under the id its name gives.
- **How it runs** beside it: the model and the day's limit of this computer with a link to the setup, that a new
  bot starts in shadow, what a run that goes wrong leaves, and that every colleague ticks first.
- **The foot**: what is still missing, a line each ("Give the bot a name"), then Add to the crew, Try it, Start over.

A bot can now be made with no model set and no agent run: the form alone is enough.

## How

- `src/shared/botMenu.ts`: the menu per start as data (`menuFor`: always / may / no for each read and write), the
  words a form shows, `whyNot`, `fitBlocks` (move blocks to a start), `tagOf`, `draftProblems`. `checkBlocks` stays
  the judge of a page; a test runs every start with every choice of reads and writes through both and they agree.
- `bot:draftEdit(project, botId, text)`: keeps what the form holds as the bot's draft on this computer, in the same
  place an ask's change goes (`drafts.json`). The text is parsed against the menu's values (`EditedTextSchema`), may
  be unfinished, and is checked like a page where it runs or joins the crew (`bot:try`, `bot:addMade`, as before).
  Only for a bot made of blocks; a bot in the crew keeps its face.
- An edit by hand is a row among the asks ("Edited by hand", `hand: true`). Edits that follow each other grow that
  one row, so Undo takes back all that was typed since the last ask, and Redo puts it back.
- `useBotForm`: what is typed is the form's while it is typed, sent 400 ms after the last change and before Add,
  Try and Start over. A draft changed elsewhere (an ask's answer, Undo) is taken over when nothing typed is on its
  way.
- `bot:try` refuses a draft without a job.

## Verified

- `npm test`, `npm run typecheck`, `npm run lint`.
- The page rendered from the real screen code with the test fixtures in headless Chrome, dark and light: blank,
  after a refused ask, and drafted with tags.
- Not seen in the running app, and no bot was made with it against Azure DevOps.

## Known gaps

- A custom bot that is already in the crew is still changed by asking only; `bot:draftEdit` takes its id, but its
  page (`BotScreen`) has no form yet.
- The model, the limit and shadow are shown, not set, on this page: they are one setting for all bots of a project
  on a computer.
- A draft changed by an ask while something typed is still on its way keeps what was typed (the form is disabled
  while an ask is being worked on, so this needs an ask that ends within the 400 ms).
- No telemetry event says whether a bot was made by hand or by asking.
