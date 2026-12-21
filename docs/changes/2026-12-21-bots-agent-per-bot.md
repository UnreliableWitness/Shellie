# Bots: an agent per bot

Pull request 1 of 3 of the bot cockpit (design `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`, sections 1 and 4; mockups `design/mockups/bot-cockpit/`). Each Shellie chooses the agent and model of each bot, and an agent that fails holds only the bots that use it. The Bots page, the cockpit and New bot (pull requests 2 and 3) are not built: the picker sits on the pages as they were.

## What a person sees

- **The picker** (Agent, Model, Test again) is at the top of the side column of a bot's page, and in "How it runs" of Make a bot in place of "Runs with". Step 1 of the setup page is the same picker, for this computer's default.
- The first choice of Agent is "This computer's default (Claude Code, Haiku)". A bot on it follows the default when that changes. The line under it says which model that is now. Going back to it needs no test.
- Picking an agent chooses no model. Picking a model tests it with one small call, and only a model that answers is kept. While it tests, and when it fails, the bot keeps what it had: "Not changed: Claude Code · Opus failed the test (<reason>).", with Try again, which shows that model again while it tests.
- An agent that is not installed is listed with "(not found)" and cannot be picked. A saved model OpenCode no longer has stays shown, marked "(not listed any more)".
- **A bot that waits** says why at the top of its page: no agent, a model OpenCode does not list, a model switched off after failing, one that waits an hour, one without a price under a limit in euros, or the bot's own limit. While OpenCode's list was not read yet in this session it says that, not that the model is gone.
- **A bot that waits for the person** (no agent, a model that is gone, switched off or without a price) has a line under "Waiting for you" on the Bots page with why and "Open its page". Its chip says "Choose an agent" instead of "On here", on the Bots page, its own page, the project band and Home, and the left bar shows its mark. Its card says why. When every bot is held, the line leads to one the person can help.
- An ask and a try need a model for that bot, not a default.
- **Setup page.** "Switch on" needs a model for each bot it switches on and names one that has none. When Shellie switched bots off here, "Switch on again" starts the ones allowed before. A limit in euros keeps its field while a bot waits for a price, so it can be lowered.

## How it works

- `BotsSettings` (this computer, per project) has `agents` (bot id to model) and `limits` (bot id to tokens a day). Neither goes into the brain. `botModelOf` in `src/shared/bots.ts` is the one rule: the bot's own model, else the tested default, else none. Settings and `bots.json` from before parse unchanged, and nobody is asked for an OK again.
- `bot:test(project, model, botId?)` keeps the model for the bot, and as the default too when there is no tested one. `bot:useDefault` drops the bot's own. Each choice has a number, so a slow test never overwrites a later choice; the picker therefore shows what is saved, never what a test answered. Test again on a bot that follows the default tests the default, so the bot goes on following it.
- A bot being made keeps its choice under `NEW_BOT`; adding the bot moves it to the bot's id.
- **Failures count per model** (`BotStore`, `run/driver.ts`, `scheduler.ts`). A run that fails on its agent, or that another model took part in, counts for the model it ran with: that model waits an hour, or is switched off here. The tracker, git and posting still count for the project. A run stopped by a limit counts for neither, and a run that needed no agent (a closed item with nothing left to read) does not take a model's failures back. A test that passes clears the model.
- **An item that is too big for a limit** counts as the item's own failure: when the limit that stopped the run was wholly unused that day as the agent started, or when a limit already stopped a run of the same bot on it (`tooBig` in `run/driver.ts`). Before, such an item used up every day's limit without end. It is then left for an hour and, after the usual number of failures, left alone until Try again; a failed build keeps its mark, so only a try by hand looks at it again; a practising bot does not get it again. The reason says what helps: a higher limit or another model. Any other limit stop counts nothing and the item stays first in the line. A run that found no room at all never started, so it says nothing about its item.
- Right before a run starts the scheduler asks everything again (switched on, paused, this bot off, its OK, the team's pause, its model and hold), as the look before it can take a while. When something says no, the item goes back in the line.
- An ask that waited for a run takes the bot's model as it is when the ask starts, and ends with the reason when that model can no longer be used.
- `holdOf` in the scheduler decides why one bot waits (`BotHold`); the others are looked for as usual.
- **Limits.** `bot:limitOf` sets a bot's own tokens a day, on top of the project's and the computer's; the least of the three ends a run. Its field on screen comes with the cockpit. Euros are offered only when every bot that is on here has a model with a price.
- What is kept for a bot that left the brain is dropped, its OK too, when a bot screen is opened on this computer. Adding a bot here drops what an earlier one with its id left, before its page is written.
- Telemetry: `bot.agent` (`agent`, `from`, `ok`), never a model or a bot.

## What was verified

- Each part has unit or component tests: the settings, the store, the ceiling, the driver, the scheduler (two bots on two agents, one broken, the other runs on), the handlers, and every state of the picker with the pages it is on.
- The bots area of the tests, typecheck and lint pass. Tests use fakes: no agent ran and no tracker was asked.
- One real run (2026-12-21): Scope guard with `claude-code:haiku` on the test project. It posted, used 61 905 tokens, about €0.004, and took 12 s.
- The picker was looked at in a browser render, at 960 and 1280 wide. The app itself was not started by the builders.

## Known gaps

- A run cut off by a quit or a crash adds nothing to its bot's use of the day.
- A bot that a colleague removed and added again with the same permissions keeps its OK on this computer, and runs here, unless a bot screen was opened here in between: only opening one drops what is kept for a bot that is gone. The scheduler does not.
- Beside a waiting bot, an expired token shows on the other bot, which looks again every five minutes; it does not switch the project off, as Azure DevOps answers a missing scope the same way.
- A test that is still going when a new bot is added, or its draft dropped, is not kept: the bot follows the default until a model is picked again.
- If the limit is changed to euros while a model without a price is being tested, the model is kept and the bot waits.
- When OpenCode cannot be read at all, a bot on one of its models keeps saying that its models were not read yet.
- For a moment after a test passes the picker still shows the earlier choice, until the saved one arrives.
