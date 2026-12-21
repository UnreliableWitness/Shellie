# Bots: an agent per bot

Pull request 1 of 3 of the bot cockpit (design `docs/superpowers/specs/2026-12-21-bot-cockpit-design.md`, sections 1 and 4; mockups `design/mockups/bot-cockpit/`). Each Shellie chooses the agent and model of each bot, and an agent that fails holds only the bots that use it. The Bots page, the cockpit and New bot (pull requests 2 and 3) are not built: the picker sits on the pages as they were.

## What a person sees

- **The picker** (Agent, Model, Test again) is at the top of the side column of a bot's page, and in "How it runs" of Make a bot in place of "Runs with". Step 1 of the setup page is the same picker, for this computer's default.
- The first choice of Agent is "This computer's default (Claude Code, Haiku)". A bot on it follows the default when that changes. The line under it says which model that is now. Going back to it needs no test.
- Picking an agent chooses no model. Picking a model tests it with one small call, and only a model that answers is kept. While it tests, and when it fails, the bot keeps what it had: "Not changed: Claude Code · Opus failed the test (<reason>).", with Try again, which shows that model again while it tests.
- An agent that is not installed is listed with "(not found)" and cannot be picked. A saved model OpenCode no longer has stays shown, marked "(not listed any more)".
- **A bot that waits** says why at the top of its page: no agent, a model OpenCode does not list, a model switched off after failing, one that waits an hour, one without a price under a limit in euros, or the bot's own limit.
- An ask and a try need a model for that bot, not a default.
- **Setup page.** "Switch on" needs a model for each bot it switches on and names one that has none. When Shellie switched bots off here, "Switch on again" starts the ones allowed before. A limit in euros keeps its field while a bot waits for a price, so it can be lowered.

## How it works

- `BotsSettings` (this computer, per project) has `agents` (bot id to model) and `limits` (bot id to tokens a day). Neither goes into the brain. `botModelOf` in `src/shared/bots.ts` is the one rule: the bot's own model, else the tested default, else none. Settings and `bots.json` from before parse unchanged, and nobody is asked for an OK again.
- `bot:test(project, model, botId?)` keeps the model for the bot, and as the default too when there is no tested one. `bot:useDefault` drops the bot's own. Each choice has a number, so a slow test never overwrites a later choice; the picker therefore shows what is saved, never what a test answered. Test again on a bot that follows the default tests the default, so the bot goes on following it.
- A bot being made keeps its choice under `NEW_BOT`; adding the bot moves it to the bot's id.
- **Failures count per model** (`BotStore`, `run/driver.ts`, `scheduler.ts`). A run that fails on its agent, or that another model took part in, counts for the model it ran with: that model waits an hour, or is switched off here. The tracker, git and posting still count for the project. A run stopped by a limit counts for neither. A test that passes clears the model.
- `holdOf` in the scheduler decides why one bot waits (`BotHold`); the others are looked for as usual.
- **Limits.** `bot:limitOf` sets a bot's own tokens a day, on top of the project's and the computer's; the least of the three ends a run. Its field on screen comes with the cockpit. Euros are offered only when every bot that is on here has a model with a price.
- What is kept for a bot that left the brain is dropped, its OK too.
- Telemetry: `bot.agent` (`agent`, `from`, `ok`), never a model or a bot.

## What was verified

- Each part has unit or component tests: the settings, the store, the ceiling, the driver, the scheduler (two bots on two agents, one broken, the other runs on), the handlers, and every state of the picker with the pages it is on.
- The bots area of the tests, typecheck and lint pass. Tests use fakes: no agent ran and no tracker was asked.
- The app was not started by the builders, and the picker was not seen in a real window.

## Known gaps

- A run cut off by a quit or a crash adds nothing to its bot's use of the day.
- A bot that was removed and added again with the same permissions, before this computer looked in between, keeps its OK.
- Beside a waiting bot, an expired token shows on the other bot, which looks again every five minutes; it does not switch the project off, as Azure DevOps answers a missing scope the same way.
- A test that is still going when a new bot is added, or its draft dropped, is not kept: the bot follows the default until a model is picked again.
- If the limit is changed to euros while a model without a price is being tested, the model is kept and the bot waits.
- When every bot is held, the Bots page says that no bot can start, without the reason; that is on each bot's page.
- For a moment after a test passes the picker still shows the earlier choice, until the saved one arrives.
