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
- **A claim of its own.** The wish has the mark of its claims before the first is written, and each run keeps the mark it used. A claim that a sleep or a crash left is known by it: the start goes on at once, or takes the claim off when it ends. A question that was already on the item when Shellie went away is not asked again; its tags and its run are put right, so the reply is read. Only a claim with another mark is "on another computer".
- **Asked twice.** The tracker takes a while to answer. After it did, the OK, the pauses, the mode and the limits are looked at again, and nothing waits between that and the run.
- **After a reply** on an item a person started, what follows is still the person's: the build does not count for the one practice build a day, and a bot that practises makes its practice build. On an item nobody started, a practising bot only checks the answer, and its page and the row say so.
- **Rows go away** after two weeks, and when a page with rows opens and the item turns out closed, or its question answered and read on another computer (asked at most every five minutes). One that says why it could not stays at least a day, unless it is cleared.
- **Taken off the line** after its run was cut off: the question it may have asked is put right first. When the tracker does not answer, the row stays, says so, and goes later without a run.
- A pause, by the person or for the team, lets a start wait. Only Stop on the run itself ends it as stopped by the person.
- **Two computers**: the claim on the item decides, as for a look. The other one says that the item is taken, and by whom when the tracker tells.
- **The rows** get `bot:onItems`, pushed only when it changed. What a bot does in a task stays with `bot:work`.
- The menu asks the bots' names once when the page opens, and why one cannot start when the menu opens.
- Two repairs in the menu that other menus have as well: the first item gets the focus also when the items come a moment later, and a menu low in the window opens upwards.
- Sprint, the left list and Home call the bot by its own name in what it does in a task.
- Telemetry: `bot.implement` has `person`.

## A fault that was fixed

This was also in released versions, for items nobody started. Somebody answered the Implementer's question, the item was clear, and then the setup of its task failed. The item went back as `implementer-asked`, with the answer still there, so every look paid for a new check of the same item, which failed on the same setup. Now it goes back as `implementer-clear`: the check is kept, and the build is tried again after the rest of an hour. After two failures in a row it waits until a person tries or the settings change. While a repository rests, an item that turns out clear is left as clear and is not built.

## Checked

- Tests on both trackers: the wish and its place, a restart, two computers, live and practising, a limit used up meanwhile, a stop, taking it off, and the way from the press to `ready` in the app's test harness.
- For real on 2026-12-23, with Claude Code (haiku) on the Azure DevOps test project: an item without tags, started this way, checked, built across a quit, and opened as a pull request, in two minutes. The item is closed and the pull request abandoned. `SHELLIE_REAL_START=person` in `realBuild.test.ts` does it again.
- The rows and the menus in a browser with sample data, light and dark, 1280 and 900 wide.

## Also: a setup on Windows whose end was not known

On Windows a terminal can close just before the exit code of its program is there; node-pty then says that it ended without a code. A person's Setup tab only missed the number, but the Implementer took it as a setup that may have failed, gave the item back and let the repository rest. The terminal host now waits up to three seconds for the code (`LATE_CODE_MS` in `src/main/terminalHost/host.ts`), for every tab. A host that was started by an older Shellie keeps the old way until its last tab is closed.

## Known gaps

- Not run for real on GitHub, nor on Windows, nor for Triage.
- Only what a person started and what runs now is on the rows. A question the Implementer asked after its own look is on the Bots page.
- GitHub does not say who holds a claim, so the row only says that the item is taken.
- When Shellie crashes between a practising check and the start of its build, the build does not come. The row says that the item was found clear, and it can be started again.
- A practice build after an answer that finds the lane taken, or a limit used up, is not made later. The run and the row say why.
- The list of builds is read when Shellie starts. When that fails, the Implementer cannot be started until the next start.
- A wish waits as long as the pause or the limit lasts; there is no end to it by itself.
- Custom bots and the keepers cannot be started this way. Neither can an item with a task.
