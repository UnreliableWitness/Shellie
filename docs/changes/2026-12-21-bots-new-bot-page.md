# Bots: New bot in five questions, and Change for a bot that exists

Pull request 3 of 3 of the bot cockpit (design `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`, section 5; mockups `design/mockups/bot-cockpit/Main.dc.html`, the New bot screen; pull requests 1 and 2: `2026-12-21-bots-agent-per-bot.md`, `2026-12-21-bots-cockpit.md`). New bot is one page of five questions with the bot itself beside them, and the same page changes a bot made of blocks.

## What a person sees

- **New bot**, five questions, and beside them the bot's face, its name, the faces to choose from and "Your bot in one sentence" ("When a work item is created, Claude Code (Haiku) reads it and the brain, and leaves a comment on it."), which follows every answer.
  1. *What should it do?* What is typed is a brief. **Fill in the rest for me** gives it to the agent, which writes the whole job in this box and answers questions 2 to 4, keeping a name that was typed. While it works the page cannot be typed over, and Stop is there. Once filled in, the same place offers "Ask for a change" with the asks so far, and Undo on the first one brings back what was typed. A person who writes the whole job needs no agent. Without an agent Fill in the rest is off and says to choose one under question 5.
  2. *When should it start?* The five starts.
  3. *What may it read?* What the start always reads comes first, ticked and fixed; what it cannot read is not shown.
  4. *What does it write?* Tags are named here when chosen. When a start allows one thing only (a pull request, a merged one, a failed build) it is said, not offered.
  5. *Which agent runs it on this computer?* The agent picker, with the day's limit of the project's bots here.
  - A start that cannot have a read or a write that was ticked takes it out, and the page lists what was taken out under question 2.
  - **Add it, practising** (also without an agent: the bot then says Choose an agent on its page), **Try it on a real item**, **Start over**. What is still missing is listed above the buttons. When the picked model is still being tested, Add waits for the test, so the model goes with the bot.
- **Change** on the steps "It starts when", "It reads" and "It writes" of a bot made of blocks opens the same page on that question (the line that led to The job is gone). Triage and the Brain keeper have no Change; their page says Shellie fixes those steps, and their form page leads to The job.
- **Changing a bot that exists**: titled with its name, questions 1 to 4, its face, and Save for the team, Try the draft, Discard. What is changed is the bot's draft on this computer (as an ask's change is), shown under "What saving changes" with the usual marks; a draft an ask left opens in the form. When the start, reads, writes or tags change, the page says "Saving asks every colleague for their OK again." After saving, the bot's page opens. When the bot leaves the brain while its job was being changed here, the page says so and still shows the text, with Copy.
- The face of a bot that exists can be changed here; another bot's face is not offered.

## How it works

- `{ kind: 'bot-edit', botId, at? }` is the page (`NEW_BOT` for the one being made, which was `{ kind: 'bot', botId: NEW_BOT }`); `at` is `starts`, `reads` or `writes`. `botPage()` in `BotsLoading.tsx` sends a link to the bot being made to New bot.
- `BotEditScreen.tsx` holds the page; `BotForm.tsx` has questions 2 to 4, the name and the faces, and `useBotForm` as before (a change is kept as the draft 400 ms after the last key with `bot:draftEdit`). `botSentence()` (`components/bots/BotSentence.tsx`) makes the sentence, in the project's tracker words.
- Fill in the rest calls `bot:ask(project, NEW_BOT, brief, null, true)` after the typed text is kept.
- `AgentPicker` gives a test that begins to `onTest`; Add waits for it before `bot:addMade`.
- `bot:draftEdit` keeps the face a person picked for a bot that exists (it kept the page's before). `bot:draftSave` writes the draft's face only when the draft changed it, and the blocks only when the draft changed them, so a colleague's face or blocks made meanwhile stay. A face is no part of what a colleague allowed (`botGrant`), so a new face asks nobody again.

## What was verified

- Tests: the sentence for each of the five starts and on a GitHub project; the five questions and what is missing; what a start cannot read is not shown and one possible write is text; a start changed so that a read and a write fall away (form, draft, sentence, the list of what was taken out); Fill in the rest off without an agent, the brief sent, Stop while it works, Undo after it; adding without an agent; Add waits for a model test; Try and Start over; tags; an ask's change taken over; editing an existing bot keeps its draft and saves only on Save; a draft left by an ask opens in the form with its marks and the OK sentence, and a wording draft has no OK sentence; the face of an existing bot; opening on a question; the text kept when the bot leaves; no form for Triage; Change on the cockpit's steps 1, 2 and 4 and none for Triage; the face saved only when the draft changed it (handlers). Typecheck and lint pass. No agent ran and no tracker was asked.
- Looked at in headless Chrome with test fixtures: New bot empty at 960 × 600 (dark), filled in at 960 (dark), 1280 (light) and 2560 × 1440 (light); a bot with a draft at 1280 (light and dark) and 960 (light). Nothing scrolls sideways.

## Known gaps

- The real Fill in the rest was not run from this page (the ask with a brief was run with Haiku in its own test).
- "Try the draft" from this page comes back to the bot's page, not to this form.
- `whyNot` in `src/shared/botMenu.ts` is no longer used by a screen (only its test): the form shows no part a start cannot have.
