# Bots: the Implementer builds

Release 2 of the Implementer (design `docs/superpowers/specs/2026-12-22-implementer-bot-design.md`, step 2; plan `docs/superpowers/plans/2026-12-23-implementer-2-it-builds.md`, parts B and C; mockups `design/mockups/implementer-2/`). It follows [it checks and asks](2026-12-22-bots-implementer-asks.md) and [tasks without a window](2026-12-23-task-services.md). An item the bot finds clear is now built: in a task on the computer of the person who allowed it, tested by Shellie, reviewed by a fresh agent, and shown to that person. **They open the pull request; the bot never pushes by itself.**

## What a person sees

- **The OK is asked again.** Building is more than checking, so an OK from before does not cover it. The page of the bot shows what is new: a full terminal in the folder of its task, a task and branch of its own, starting the item in the person's name, a comment when it is stuck, and the pull request after they press the button. "Not now" changes nothing.
- **At the first start after the update** somebody who has the bot already sees no difference, live or practising: it goes on checking and asking and **builds nothing before the new OK**. Live, a clear item keeps its tag `implementer-clear` and is built after the OK.
- **From clear to a pull request**: it checks, it builds, Shellie checks (committed, on the right branch, the tests), a fresh agent reviews the change against what "done" means, and the person opens the pull request. What the review wants fixed goes back to the builder, three rounds at most. After that the bot is stuck and says where.
- **The page of a build** says what was built, what shows it, what nobody could check, and each step with its rounds. Buttons: Open pull request, Take over, Stop, Go on, Try again, Let it go.
- **The task of a build** has a Bot view beside its tabs, and the bot's face in the task list: busy, waiting or stuck. What the person's own tabs ask comes first.
- **Needs you** has a row for each build that is done, stuck or waits for the person. It opens the page of the build and goes when the build is handled.
- **While it practises** it builds at most one item a day on a computer, and nothing leaves that computer. The result is on its page. It costs the customer nothing until it is used: a pull request opened from it, or taken over.
- **Tokens a day for builds** is a limit of its own, per bot and project on this computer: 20 million unless changed, between 1 and 200 million. Builds do not use up the limit of the other bots.
- **Claude Code can build, and so can OpenCode 1.17.20 or later**, but not in a repository that has an OpenCode plugin of its own. With an OpenCode that is missing or older the bot checks and asks, and the page says why. See [it builds with OpenCode too](2026-12-23-bots-implementer-opencode.md).

## How it works

- `src/main/bots/implement/`: `lane.ts` holds the one build of the computer and decides when its next step may start; `pipeline.ts` is the path of a build; `buildAgent.ts` runs the builder and the reviewer, `check.ts` Shellie's own check, `item.ts` and `handOver.ts` what happens on the item, `openPulls.ts` the pull requests, `buildHandlers.ts` what the windows see and do. A build is kept in `bots/builds.json` (`BuildStore.ts`, `src/shared/botBuild.ts`) and goes on after a restart, in the same agent session.
- **The OK** is the grant of the bot (`botGrant`), which now has the write `pull-request`. The old grant (`GRANT_BEFORE_BUILDS`) still covers checking and asking; `mayBuild` asks for the new one, both where an item is handed over and before every step. The bot's page in the brain did not change, so an older Shellie of a colleague reads it as before. An OK given with OpenCode is a grant of its own (`|opencode`): one for Claude Code does not cover it.
- **Whether an agent can build here** is `whyNoBuild` in `src/shared/bots.ts`, with the reason. Claude Code always can; for OpenCode it is what Shellie found on this computer.
- **Before a step** the lane waits for a pause, the battery, an agent of the person that is at work, and the limit. A pause, switching off and going back to practising stop the agent that runs, at once; the others let it end its step.
- **Back to practising** with a real build half done: the build stops and waits for the person, who takes it over, lets it go, or lets the bot go live again. The bot writes nothing by itself meanwhile, also not that a build is stuck; that is said once it is live. Letting go still cleans the item, and a build that is ready can still be opened by the person.
- **A build that waits says so everywhere.** As there is one build at a time over all projects, the bot's page in every other project names the project, the item and why. It is in Needs you when the bot is off or gone, or paused for more than an hour.
- **A setup that fails.** After the first failure its repository rests for an hour. After the second in a row nothing starts there until the person presses Try again or the setup of the repository changes; the build is in Needs you with the reason. It is read from the kept builds (`setupFails.ts`), so it is the same after a restart. Setup commands that wait for the person's yes stop the bot before it checks.
- **A clear item is checked again only when a person changed it**: title, texts, fields, other tags or comments. The bot's own tags do not count.
- **A connection** cannot be removed while a build of its project goes on, waits for its pull request or still holds its item. When it is gone in another way, Take over and Let it go still work, and say that the item was not changed.
- **On the item**: `implementer-working` and a mark of that build. No other computer takes the item meanwhile, and the hold never runs out by itself, as the unfinished work is on one computer.
- **A push** goes only to the repository whose visibility was asked about: the addresses git would push to are read again right before it. A repository that became public stops the build. The secret check of a task's push applies.
- **A task goes away by itself only when it is proven empty**: no commit, changed or new file, stash or open terminal. Files git ignores that the setup put there (`node_modules`, a copied `.env`) go with it. One written later keeps the task, and so does anything Shellie cannot tell.
- **What cannot be read is said.** A build of a newer Shellie: nothing else is built in that project, and Finish says to update Shellie. A `builds.json` that cannot be read: nothing is built, the page says why, and the other bots go on.
- Telemetry: `bot.implement`, once per step that ended (`docs/telemetry.md`).
- `BUILDS_ON` in `startBots.ts` switches all of it. While it is false no lane is made and no file is written.

## What was verified

- Unit and component tests, with real git, against fakes of both trackers; the lane also in the app's own services (`laneInApp.test.ts`), with an OK from before, live and practising.
- In a browser with sample data, light and dark, 1280 and 900 wide: pictures were made of the states of the bot's page, the list of bots, the task list, the page of a build and of a check. **Part of them was looked at closely, not each one.** The states of the last fixes (off, back to practising, a setup that keeps failing, let go, a practice check that was not built) were made and looked at in the same way.
- The app in development started once on an empty data folder with building switched on.
- `src/main/bots/implement/realBuild.test.ts` is the whole path with a real tracker and a real model. It is skipped in a normal run.

Real runs, 2026-12-23, `claude-code:haiku` on the subscription. Each run: check, build, quit while the agent works, go on in the same session, Shellie's check, review, ready, Open pull request pressed twice at once (one pull request came), then a second item let go of while it was built.

| Run | Outcome | Minutes | Tokens, builds + checks |
| --- | --- | --- | --- |
| Azure DevOps | passed | 1.9 | 384 257 + 100 496 |
| GitHub, 1st | the last expectation of the test was wrong | 3.3 | 306 172 for the first build; the rest was not kept |
| GitHub, 2nd | an expectation near the end was wrong | 3.6 | 312 799 for the first build; the rest was not kept |
| GitHub, 3rd | passed | 3.6 | 332 632 + 98 276 |

After that the fixes of the reviews were made, and both were run again on 2026-12-23: once on the code before the last fixes, and once on the code with them. All four passed, and nothing was left in the test projects.

| Run | Outcome | Minutes | Tokens, two builds |
| --- | --- | --- | --- |
| Azure DevOps, before the last fixes | passed | 2.0 | 307 943 + 219 568 |
| GitHub, before the last fixes | passed | 3.2 | 253 452 + 164 753 |
| Azure DevOps, with them | passed | 2.2 | 346 707 + 55 495 |
| GitHub, with them | passed | 3.6 | 308 666 + 55 628 |

The second build of a run is let go of while it is built, so its tokens depend on when that was. The last fixes themselves (a setup that keeps failing, back to practising, a pause that is long, a connection that is gone) were tested, but not run for real.

**Not verified for real:** anything on Windows, the packaged app, a practice build, a stuck build and Try again. In the real runs the agents were started by the test and not by the app's own process for terminals.

## Known gaps

- **It is not a locked room.** The builder has a terminal: it is told to stay in its folder, but a command can reach the rest of the computer.
- **Git settings of the clone still run at Shellie's push**, as at any push of a person: hooks, a program for ssh or for signing in, a proxy. A builder could change them. Shellie checks the address, not these.
- Between the last look at the address and the push there is a moment in which a program the builder left running could change it.
- Somebody who mirrors `origin` to a second push address is refused, and told where to look.
- The builder can change what the test command does; only the review can see that. A test that was red before and now fails for another reason counts as the same.
- Tests that leave a new file with another name at each run, not ignored by git, count as failed.
- On Windows a process that an agent or a test command leaves behind is not ended, and after a crash nothing is. On macOS the agent and the tests that a crash left are ended at the next start; a few such processes can be missed.
- A task stays instead of being removed when Shellie cannot tell that it is empty: after a restart or a retried setup with ignored files in it, with more than 2000 ignored files, or with a tab it no longer knows. The person discards it. A person's own ignored file in `dist`, `build`, `coverage` and the like does go with an empty task; the bot's page says so.
- Let go while the tracker is away and then a quit: the item is made new at the next start, but the task stays.
- Letting go on GitHub leaves an issue that was on no board in the first column of the board.
- A pull request that was made just before Shellie ended, and closed at once, is not found again: a second one is opened.
- A practice check that is clear while no build can start gets no practice build later, also not after the new OK. Its page says why it was not built.
- A clear item from before these fixes, and any item whose check is not on this computer, is checked once more after its tags moved.
- Whether a setup changed is seen by the repository's settings (`.shellie.yml`, the brain's page, this computer's own), not by its code: a fixed lock file needs Try again.
- When the project's connection vanished in another way than through Shellie, the item keeps the bot's tags; a person takes them off in the tracker.
- The hours of a practice build are measured from what its agents say, not by Claude Code's own active time.
- The limit of 20 million tokens is a guess until more builds were measured.
