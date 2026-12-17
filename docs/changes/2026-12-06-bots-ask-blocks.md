# An ask may change what a bot is made of

Date: 2026-12-06. Step 2b (first half) of `docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md`, section
"Changing a bot by asking". The second half, "Make a bot", is its own change.

## What changed

- "Ask for a change to this bot" on the page of a bot made of blocks (Scope guard, later ones) may now change what
  the bot is made of, not only its name and job: where it starts, what it reads and writes, the tags it may set.
- The draft says each such change in a plain line above the job: "May read the repositories", "No longer sets the
  tag scope-unclear", and under them "Every colleague ticks again before it runs for them." A change that **gives
  the bot more** is in the warning colour, and the line begins with "This gives the bot more." 
- Saving the draft for the team writes the blocks to the page; colleagues' computers then wait for the tick, as for
  any bot that may do more than was agreed.
- Triage and the Brain keeper are as they were: an ask changes their name and job only, and an ask for more is
  answered with "a new bot can be made for that".

## How it works

- `src/shared/botAsk.ts`: a draft's text (`BotText`) carries `blocks` for a bot made of blocks. `checkAskReply`
  takes the parts of a reply that name blocks (`starts`, `reads`, `writes`, `tags`), keeps what the reply leaves
  out, and puts the whole through `checkBlocks`, the same rules a page in the brain must keep; a bot Shellie cannot
  run is a failed ask and never a draft. `sameText` compares the blocks too, so Undo, Redo and "the team changed
  the page since" go by the whole bot.
- `src/main/bots/ask/prompt.ts`: for a custom bot the agent is told the menu and its rules, and to give the bot no
  more than the ask needs.
- `src/shared/bots.ts`: `blockChanges(before, after)` gives the plain lines and which of them give more.
- `bot:draftSave` checks the draft's blocks once more before the page is written. A try of the draft runs with the
  draft's blocks.

## From the review of the branch

- A draft that only took away said nothing of ticking, yet any change to the blocks asks for the tick: the line now
  always shows, in the warning colour only when the bot gets more.
- A draft made before drafts carried blocks had none: it showed as changed by the team and could not change
  blocks. A draft is now read as fitting the page (`fitted`): the page's blocks where it has none.
- Saving a draft that changed only words wrote the blocks as they were when the draft began, over what a colleague
  made of them since. Such a draft now leaves the page's blocks alone.
- A reply could change the bot's face without a line saying so: the face is no longer taken from a reply. A reply
  that drops the tags write no longer fails for the tags it did not mention. The prompt names all tag rules. A
  try of a draft checks its blocks like a page's.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`.
- New tests: the reply check (a change within the menu, parts left out, a bot off the menu refused, Triage's blocks
  never taken from a reply), the lines of `blockChanges`, the handlers (an ask changes blocks into a draft, the
  brain's page stays, saving writes them and what was ticked no longer covers the bot; an unrunnable reply leaves
  no draft), the page (lines, warning only when it gives more).
- Two real asks about Scope guard with Claude Code Haiku
  (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/ask/realAsk.test.ts -t "made of blocks"`):
  "also look in the code … and tag such items scope-exists" added the repositories and that one tag and nothing
  else; "let it close the work item when it is out of scope" was answered with "A bot cannot do that" and changed
  nothing.
- The page with such a draft rendered in dark and light with sample data.

## Known gaps

- The rail on the right ("What it may do") shows the team's bot while a draft is open, not the draft's.
- Not seen in the running app, on Windows or on OpenCode.
- An ask cannot change a bot's face.
- A draft that changed blocks is still saved whole over what a colleague changed since; the page says the team
  changed the bot, and the lines show what saving would do.
