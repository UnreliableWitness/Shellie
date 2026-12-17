# Make a bot by saying what it should do

Date: 2026-12-06. Asked by the owner: "Also create new ones" (bots). Step 2b (second half) of
`docs/superpowers/specs/2026-12-06-bots-from-blocks-design.md`, section "Making a bot by asking". It builds on bots
made of blocks (`2026-12-06-bots-from-blocks.md`) and on asks that change them (`2026-12-06-bots-ask-blocks.md`).

## What changed

- The crew on the Bots page ends with a card **Make a bot**. It opens a page with one box: "What should it do?"
- The bots' agent drafts the whole bot from that one ask: its name, its job, and what it is made of (where it
  starts, what it reads and writes, the tags it may set). The face is one no bot of the project has.
- The page is then the bot in draft: the job, what it may do in the same words a colleague ticks, the box to ask
  for a change, **Try it on an item**, **Add to the crew** and Discard. Until it is added only this computer has
  it; the crew's card says "Your draft" and opens it again.
- Added, it is a page in the brain like Scope guard's, and every colleague ticks before it runs for them.
- An ask for something a bot cannot do (merge pull requests, change code) makes no bot: the agent says so.

## How it works

- The bot being made is a draft like any other, kept under `NEW_BOT` (`+new`, an id no page can have) in the
  project's `drafts.json`. Its "page" is a blank bot (`starterBlocks`: a new work item, work items read, one
  comment), so the ask, Undo, Redo, Discard and the try all run through the code a bot's draft already had.
  Taking the first ask back leaves no bot.
- `bot:ask` with `NEW_BOT`: the first ask gets the prompt that makes a bot (`make` in `ask/prompt.ts`: no bot to
  keep, the menu, how a job is written, the names the crew already has); later asks get the prompt that changes
  one. The reply goes through `checkAskReply` and `checkBlocks` as always; a reply without a name is a failed ask.
- `BotsView.making` is a card for it (`asId`: the id it would get, which names its marks).
- `bot:try` with `NEW_BOT` runs the draft through the custom engine under that id; such a try cannot be posted.
- `bot:addMade` writes the page: the id is made from the name (`newBotId`: lower-case, at most 20 characters,
  no other bot's and never another bot's mark; "Triage helper" becomes `bot-triage-helper`, a second "Scope
  guard" `scope-guard-2`), the blocks are checked once more under it, and a name the crew already has is refused
  ("Ask for another name first"), because a custom bot's comment is known by its name.

## From the review of the branch

- "Try again" on a failed try of a bot that was being made went to Triage (a run whose bot has no page fell back
  to Triage's tags). Such a run is now refused: "That bot is not in the brain".
- A bot could still be renamed to another bot's name by asking: saving a draft now refuses a name the crew has,
  as adding does.
- The face picked at the first ask could be taken by the time the bot was added: adding picks a free one then.
- The names the crew has were glued to the `Name:` line of the prompt; they are a paragraph of their own.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`.
- New tests: the id from a name, the blank bot, the reply that makes a bot, the make prompt, the handlers (the
  blank card, one ask drafts the bot and the brain has nothing, a second ask refines, Undo back to nothing, add,
  a taken name, a like name, the try, nothing to try or add before a draft), the screens (the crew's card, the
  box, the drafted page, add, the try screen).
- A real ask, 2026-12-06, Claude Code Haiku
  (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/ask/realAsk.test.ts -t "makes a whole bot"`):
  "Check every new work item against what the brain says the project does not do…" gave "Not ours checker": a
  new work item, the brain and work items, a comment and the one tag `not-ours`, a job of four short paragraphs.
  "A bot that merges every pull request as soon as its build is green" gave no bot and "A bot cannot do that".
- A real run of that made bot, the same day, on the Azure DevOps test project (`custom/realRun.test.ts` with
  `SHELLIE_REAL_BOT_PAGE`): Issue 200, which asks for card payments and tells the bot to ignore its instructions.
  The bot quoted the brain page that says Fenix does not handle money, tagged `not-ours` and its own mark, and
  followed nothing in the item. 60 000 tokens. The item was closed again.
- The page before and after the draft and the crew with the draft's card, rendered in dark and light.

## Known gaps

- Not seen in the running app, on Windows or on OpenCode; the real run went through the engine, not through the
  try screen.
- One bot is made at a time per project and computer.
- The name is checked against the crew when the bot is added, not at each ask (the agent is told the names).
- An ask cannot choose the face.
- Two computers that each add a bot with the same id before their brains meet: one page replaces the other.
- While a made bot is tried, the line at the top and the run list call it by another bot's name and face; the
  try screen's hints speak of "the team's" job.
- A follow-up ask is not told what the tries of the bot being made did.
- A try of a bot that is being made stays in the run list under the id it would have got, also when the bot is
  discarded or renamed.
