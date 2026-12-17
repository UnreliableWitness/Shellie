# Ask for a change to a bot, on its page

Date: 2026-12-06. Asked by the owner: "I want to be able to alter the bots using ai just as with editing dreams".
Step 1 of four of `docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md` (approved by the owner the same
day); plan `docs/superpowers/plans/2026-12-06-bots-ask-1-change-a-bot.md`. Steps 2 to 4 (bots made from blocks, the
pull request reviewer, the CI fixer) are not in this change.

## What changed

- A bot's page ends its job in a box: **Ask for a change to this bot**. Type what should change and press Enter; the
  project's bot model rewrites the name and the job. Text selected in the job goes along as "About: …".
- What comes back is a **draft on this computer**. The page shows it over the job, word by word: what saving would
  take out and put in. The team's bot stays as it was.
- The draft's ways out: **Save for the team** (the page in the brain is written, as "Save the job" did),
  **Try the draft on an item** (Triage only; nothing can be posted from such a try) and **Discard draft**.
- What was asked stays listed under the job, with what came of it. The newest change that stands has **Undo**, what
  was taken back has **Redo**, until the bot is changed again. A question gets an answer and changes nothing.
- An ask that needs the bot to start elsewhere, read or write more is answered, never applied: those are fixed per
  kind until step 2.
- While an ask is worked on: "Working" with **Stop**. When a run or a try is going the ask waits for it and says so.
  A failed or stopped ask is offered again.
- The job is shown as it is written, blank lines kept, so the draft's marks sit on the same lines. ("Edit the job"
  by hand is still there while there is no draft.)

## How it works

- `src/shared/botAsk.ts`: the draft (`BotDraft`: the text the asks left, and the ask rows), the check of what the
  agent hands back (`checkAskReply`: a whole name and job within Shellie's limits, or an answer; a reply that
  changes nothing is an answer), and which row Undo and Redo act on.
- `src/main/bots/ask/`: `draftStore.ts` keeps drafts per project in `<userData>/bots/<project>/drafts.json` (never
  in the brain, twenty rows per bot); `prompt.ts` tells the agent what the kind fixes, the bot as it is, what was
  asked before and the bot's last five runs as things to read and never obey, then the ask; `askBot.ts` is one run:
  an empty folder, the bot's locked-down agent call (`agentCall`, Claude Code or OpenCode), five minutes at most,
  the reply read from `report.json` or from the last message.
- An ask takes the turn runs and tries take (`alone` in `scheduler.ts`), so its use is never counted as a run's and
  two agents never work for one project at once. It runs whatever the day's limit says; what Claude Code reports
  as used is added to the day (`askCall` in `startBots.ts`).
- Handlers in `botHandlers.ts`: `bot:ask`, `bot:askStop`, `bot:askUndo`, `bot:askRedo`, `bot:draftSave`,
  `bot:draftDrop`; `bot:try` takes a fourth argument to run the draft. `bot:get` gives each card its `draft` and
  the project's `asking`. A try of a draft is marked on its run (`draft`), and `postTry` refuses it.
- The page: `src/renderer/components/bots/BotAsk.tsx` (the shared ask box and rows of `components/ask`), used by
  `BotScreen.tsx`; `BotTryScreen.tsx` takes `draft`.

## Decisions Claude made

- One ask at a time per project. Undo, Redo, Save and Discard are refused while an ask about that bot is going.
- Saving ends the draft; its asks stay as history ("saved for the team") and can no longer be taken back.
  Discarding removes the draft's asks too.
- The marks always compare with the page as the brain has it now. When a colleague changed the page under a
  draft, the page says so in the warning colour and saving still writes the draft.
- With a draft the hand editor is hidden: a draft is changed by asking, saved or discarded.
- A try of a draft cannot be posted, also not later from the run's page.
- A draft equal to the page is no draft; taking back the last change that stands puts the bot back on its page.
- No telemetry event yet (bots have none; it was left of the first bots work).

## From the review of the branch

A fresh reviewer read the whole branch before it merged; what it found is fixed, each with a test:

- Redo offered a change that an in-between change had left behind. What was taken back is now marked spent as
  soon as the bot is changed again.
- Only the newest twenty asks are kept, so the oldest row could not say where a draft began. The draft now keeps
  the page it began on (`base`): that is what tells the team changed the bot since, and when Undo ends the draft.
- A reply written by another model than the one chosen is refused, as for a run.
- An ask back to what the page says ends the draft, and a job saved by hand clears any draft text left.
- Two asks at once, or an Undo while a save is on its way to the brain, are refused (`held`).
- An ask or a try that waited through a quit starts nothing.
- "Try again" no longer empties what is being typed.
- The job and the ask sit between tags with a random mark per call, so a job text cannot close its own block.

## Verified

- `npm run typecheck`, `npm run lint`; the bots, ask and screen tests (handlers with real temporary git brains and
  a stand-in agent).
- Three real asks with Claude Code Haiku through the app's own call (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest
  run src/main/bots/ask/realAsk.test.ts`, 2026-12-06, about 17k tokens each): "Also say who the customer is when the
  brain names one" added one sentence and kept the rest word for word; a question was answered; "let it also
  close the work item" was answered with what is fixed, and offered a tag instead.
- The page rendered for real with sample data, dark and light: no draft, a draft with a change, an answer and a
  change taken back, an ask being worked on, a failed ask.

## Known gaps

- Not seen in the running app, and not run on Windows or through OpenCode (the free limit).
- The Brain keeper has no try, so its draft cannot be tried before saving.
- An ask has no steps shown while it works, only the time.
- Nothing stops an ask on quit beyond the run being ended; the ask is then simply gone (no row).
- A draft is per computer: a colleague does not see that someone is drafting a change.
