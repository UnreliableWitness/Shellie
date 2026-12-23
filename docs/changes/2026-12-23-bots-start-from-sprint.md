# Bots: start one on an item yourself

The Start menu of an item that has no task here also offers the **Implementer** and **Triage**. Until now a bot only took what its own look found, or tried an item without building it.

## What a person sees

- The menu is on the rows of Sprint, of a GitHub project's Issues, and of Up next on Home. The bots are under the agents, one that practises as "Implementer (practising)". A bot the project does not have is not there. One that cannot start now is grey and says why: no OK, no model, paused, the day's limit used up, a public repository, setup commands that wait for a yes, a closed or taken item. With several repositories in a project the menu has only the bots, because New task asks for the repository and the agent.
- The bot's own limits do not count: an item needs no `triaged`, and may have any size, risk, type, assignee and age.
- The Implementer checks first whether the item is clear. When it is not, it asks, and it reads the answer later, also on an item without `triaged`. When it is, it builds, and the person opens the pull request. A bot that practises does the same and changes nothing outside this computer.
- The row then says what the bot does: "Implementer waits, 2nd in line", "checks it", "asked something", "is building", "is done, your turn", "could not: why". A click opens the page of the run, or the Bot tab once there is a task. A row that waits has a button to take it out of the line. A row where it is over keeps the menu, with **Clear this message**. A narrow list leaves the bot's name out; the tip and a screen reader still have it.
- It goes first: ahead of what the bot found itself, after what runs now.
- **Try again** on a run that a person started starts it this way again.
- An item with a task on this computer has no such menu.

## How it works

- **A wish** (`BotWish` in `src/shared/botStart.ts`) is the start a person asked for. It is in `bots.json` with its project, one per item, so a restart keeps it and a double click finds the first. The field is optional: an older Shellie reads the file and drops it. Ended wishes stay for 14 days, at most 50, for the rows.
- **The scheduler** serves wishes before its queue, through the same `runBot` as a look. `itemBlocked.ts` says in words why an item cannot be taken; it is asked for the menu, at the press, and again when it is the wish's turn.
- **What ends a wish and what makes it wait.** A pause, a used up limit and a provider that is down make it wait, with why on the row. A withdrawn OK, a bot that is off, a mode that changed since the press, setup commands that wait, and an item that is closed, taken or has a task end it, with why. A stop by the person ends it too; quitting does not.
- **The build** has `person: true`. It does not count for the one practice build a day, and the check's prompt no longer turns down an item for its type, size or risk.
- **Two computers**: the claim on the item decides, as for a look. The other one says that the item is taken, and by whom when the tracker tells.
- **The rows** get `bot:onItems`, pushed only when it changed. What a bot does in a task stays with `bot:work`.
- The menu asks the bots' names once when the page opens, and why one cannot start when the menu opens.
- Two repairs in the menu that other menus have as well: the first item gets the focus also when the items come a moment later, and a menu low in the window opens upwards.
- Telemetry: `bot.implement` has `person`.

## Checked

- Tests on both trackers: the wish and its place, a restart, two computers, live and practising, a limit used up meanwhile, a stop, taking it off, and the way from the press to `ready` in the app's test harness.
- For real on 2026-12-23, with Claude Code (haiku) on the Azure DevOps test project: an item without tags, started this way, checked, built across a quit, and opened as a pull request, in two minutes. The item is closed and the pull request abandoned. `SHELLIE_REAL_START=person` in `realBuild.test.ts` does it again.
- The rows and the menus in a browser with sample data, light and dark, 1280 and 900 wide.

## Known gaps

- Not run for real on GitHub, nor on Windows, nor for Triage.
- Only what a person started and what runs now is on the rows. A question the Implementer asked after its own look is on the Bots page.
- GitHub does not say who holds a claim, so the row only says that the item is taken.
- When Shellie crashes between a practising check and the start of its build, the build does not come. The row says that the item was found clear, and it can be started again.
- A wish waits as long as the pause or the limit lasts; there is no end to it by itself.
- Custom bots and the keepers cannot be started this way. Neither can an item with a task.
