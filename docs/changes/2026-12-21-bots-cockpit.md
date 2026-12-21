# Bots: the Bots page and a cockpit per bot

Pull request 2 of 3 of the bot cockpit (design `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`, sections 2 to 4 and 6; mockups `design/mockups/bot-cockpit/`; pull request 1: `2026-12-21-bots-agent-per-bot.md`). The Bots page explains bots and lists them, each bot has a page of its own that says how it works, how it stands and what it costs, and the setup page is gone. The five questions of New bot and "Change" on a bot's steps (pull request 3) are not built.

## What a person sees

- **The words.** Practising (was: in shadow), Live, Needs your OK (was: waits for your tick), Allow on this computer, This project's bots (was: the crew), New bot. No screen says crew, shadow or tick. What is on disk and the channel names did not change, as colleagues on an older Shellie read the same pages.
- **The Bots page**, top to bottom: what a bot is in one sentence; how bots stand on this computer, with the last 7 days and Pause all or Turn bots on here (it names the bots that start again); Needs you; the bots in one table; Ready to add; How bots run on this computer, closed until opened, with every setting of the old setup page. It asks the tracker nothing. In a narrow window the table shows all six columns: what a bot is for goes, and why it waits is cut to one line (whole on hover and on the bot's page).
- **One state per bot**, the same words everywhere: Can't run, Needs your OK, Off here, Bots are off here, Choose an agent, Practising, Live. A pause is said once on top and is no state.
- **A bot's page.** Under its name and what it does: the state, what it does right now or waits for ("Nothing new, looked at 14:32.", by the clock, as a look that finds nothing tells no screen), and one next step: Stop, Choose an agent, Go live for the team (asks once more) or Back to practising. A practising bot that had its 5 runs of the day here says that it goes on tomorrow, also in its row on the Bots page. That line changes only when something on this computer does, never by a clock.
  - *Needs your OK*: a card with what it may read, write and never do, its agent and model, and in whose name it writes. Allow on this computer waits for the box and an agent that works. Where bots are off here it also turns them on, and the card names the others that start again. A bot that changes while it is read empties the box. "Not on this computer" ends the asking. When the bot changed or was removed since it was read, the OK is refused and nothing starts, the bots allowed earlier included.
  - *Practising*: how many practice runs there were here, how many were right, wrong or not judged, with a link to the newest not judged. "Was this right?" is now also asked of practice runs without a comment (a fix, a change to the wiki).
  - *Overview*: what waits for a person from this bot (fixes, the Brain keeper's proposals and questions), how it works in four steps with the agent and model in the third, the figures, and its runs.
  - *Figures*: cost and the average a run, runs a day with failures, today's limit for all bots, and a limit for this bot alone (tokens a day, empty is none). Each says what it counts under its "?".
  - *Runs*: 50 at a time, with agent and model, tokens, cost and how long. This computer, Whole team, Failed. Whole team asks the tracker on the first click only (up to 51 requests; for Triage its items). Those rows have no cost, and name a colleague only where the tracker knows who it was.
  - *The job*: the text and the asks side by side from 1100 px. What was typed by hand stays while another tab is shown.
  - *What it may do*: four lists, whether the bot is live or practising for the team with the button to change that, and Remove from the project. Live or practising is the team's, so a colleague can put a live bot back to practising here also when their own computer does not run it; every state says on top which of the two it is.
- **Remove from the project** (new) is for the whole team and asks once more. Its page leaves the brain; this computer drops its draft, agent, limit and OK and stops its run. Its past runs, their cost and the fixes it left stay. When the project's page in the brain still expects the bot, the person is told to untick it there. History says "removed the bot".
- **Turn off here stops a run** of that bot that is going, and says so; a try by a person goes on. Pause all says that a run that is going ends first.
- Every bot screen uses the full width of the window. The boxes to edit a job, a proposal and a note are again as tall as they were meant to be (they were one line high).

## How it works

- `botState` and `STATE_WORDS` (`src/shared/botState.ts`) give the one state; `nowOf` in `botWords.ts` the right-now line. `botFigures` and `botJudged` (`src/shared/botFigures.ts`) count: a run that used no agent cost nothing, a run whose use is not known has no known cost, and a try by a person is in the cost, not in the runs.
- The run store keeps 200 runs per bot, not per project. `bot:runs` gives one bot's, `bot:remove` takes a bot out.
- `BotScreen.tsx` holds the head and the tabs; each part is a file in `components/bots/cockpit/`. Each part has its own actions, so a refusal shows where it was asked.
- `runRows.ts` makes the rows. Main marks in `bot:team` and `bot:teamWeek` what this computer did itself, and on a failed run that a newer one took care of it, as it has every run it keeps and a list has only some.
- The scheduler's `dropBot` stops one bot's run and empties its line; the others keep theirs. It serves a removal and Turn off here. A colleague's removal that comes with a sync is noticed at the next read of the pages, and at the next minute while a run is going.
- What is kept for a bot that left the brain is now also dropped by the scheduler, without a bot screen being opened (a known gap of pull request 1).
- `{ kind: 'bots', panel: 'limit' | 'when' }` opens the settings there; `{ kind: 'bot', botId, tab }` opens a part of a bot's page.
- The project report counts a bot without a working agent as waiting, and all of them when Shellie switched bots off here.

## What was verified

- Unit and component tests for the states, the figures, the rows, every state of a bot's page, allowing, removing and the words on each bot screen; the scheduler and the handlers with fakes. Typecheck and lint pass. No agent ran and no tracker was asked.
- The screens were looked at in headless Chrome with test fixtures, dark and light, at 960, 1280, 1920 and 2560 wide.

## Known gaps

- A colleague who edits a bot's page before the removal reaches them brings the page back. It then needs an OK on this computer.
- A bot removed and added again with the same permissions keeps its OK on a computer that never read the pages in between (Shellie closed, both in one sync, or bots off with no bot screen open).
- A run cut off by a removal that arrives by sync stops at the next read of the pages, up to a minute later. It can still post in that minute.
- The cost of a try that was thrown away is not counted.
- Failed tries from before this version count as failed runs until they are seven days old.
- Whole team shows the last 7 days (Triage: 14), and only what leaves a mark in the tracker: no practice, no failed runs. A fix whose bot is not known is only on the team's page.
- "Try it now" on a bot with a draft tries the team's bot; the draft has its own Try it first under The job.
