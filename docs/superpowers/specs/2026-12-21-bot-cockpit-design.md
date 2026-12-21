# Bots: an agent per bot, and a cockpit per bot

Owner, 2026-12-21: "bot pages and make a bot should allow a user to select the agent that they want the bot to run on, each shellie should be able to do that. can you also rework and streamline the bot views so that users that have no prior knowledge understand exactly what is expected and how it works? a bot should have its own cockpit with runs triggers model costs, .. you name it. right now the whole feature is quite unfocused."

Approved by the owner on 2026-12-21.

Mockups (clickable): https://claude.ai/artifact/QWJxgKqy3o4GZtYr9hCQrB, snapshot in `design/mockups/bot-cockpit/`. Where this text and a mockup differ, this text wins.

## Why

A person who opens Bots today meets our own words ("crew", "shadow", "tick"), a page that leads with the job's prose, and a separate setup page where one model is chosen for all bots. What a bot costs is one line at the foot of a side panel, and its model is nowhere on its page. Someone who has never seen a bot must understand from the screen alone what it does, when it starts, what it may do, which agent runs it and what that costs.

## Goals

1. Each Shellie chooses the agent and model of each bot, on the bot's page and while making a bot.
2. Each bot has one page, its cockpit: how it works, its agent, its state, cost, runs.
3. The Bots page explains bots in one sentence, says what needs the person, and lists the bots.
4. Making a bot is five plain questions.
5. Every bot screen uses the full width of the window, always.

## Not in this change

- Copilot as a bot's agent (owner, 2026-12-05: Claude Code or OpenCode, as a brain's settings offer).
- Team-wide costs. The cockpit counts this computer only (owner, 2026-12-21). Nothing new is shared.
- A try for the Brain keeper, new triggers, new things a bot may read or write.
- What bots post, their locks, and the safety rules of a run.

It fails if a newcomer still needs our words explained, or if an upgrade silently changes what runs, with which model, or asks everybody to agree again.

## Approaches

- **A, chosen by the owner: a list first, then a cockpit per bot.** Explains before it details, and the cockpit has the whole width. One more click to change bot.
- B: list and cockpit on one screen. Faster switching, but no page that explains or compares, and cramped at 960 × 600.
- C: an agent picker on today's pages. Smallest, and leaves the feature as unfocused as it is.

## 1. An agent per bot

- `BotsSettings` (this computer, per project) gains `agents: Record<botId, model>`, the same one string as `model` (`claude-code:sonnet` or OpenCode's `provider/model`). It never goes into the brain: colleagues have other licences.
- **Which model a bot runs with:** `agents[bot.id]`, else the project's `model` when it was tested, else none. One shared function, used by the scheduler, a try, an ask, the project report (`botsHere.ts`) and the screens.
- **Upgrade:** `model` stays, as the default. Existing bots go on with it; nobody is asked anything.
- **Choosing tests first.** Picking an agent or model runs today's short test (`bot:test`, now with an optional bot id). Only when it answers is the choice kept, so whatever is in `agents` was tested. While it tests, and when it fails, the bot keeps the model it had, and the reason is said beside the picker. Picking an agent selects no model by itself: the person picks one, and that starts the test.
- **Following the default.** The picker's first choice is "This computer's default (Claude Code, Haiku)". A bot on it follows the default when that changes; a bot with a model picked by name keeps it, also when that is the default at the time. Going back to the default needs no test.
- The first model that passes on a computer without a default also becomes the default, so the next bot needs no choice.
- A bot being made keeps its choice under `NEW_BOT`; adding the bot moves it to the bot's id. Dropping the draft, or a bot leaving the brain, removes its choice.
- **A choice while a run is going** counts from the next run.
- **No usable model** holds only that bot: it is left out of the look, its page says "Choose an agent", and the others run. The project waits with `model-missing` only when no bot has one.
- **A failing agent holds only the bots that use it.** Today one project-wide counter switches every bot off after five setup failures, and another model answering than the chosen one switches all off at once. Both now count per model: failures of a run are counted, backed off and switched off under the model it ran with. Everything else stays the project's: looking for work, the tracker, git, a claim, posting. The run driver therefore says which of the two a setup failure was (today it is one kind, `setup`). A run stopped by the day's limit is no failure and counts for neither. The one exception is the item: when the limit was wholly unused as the run began, or a limit stopped this bot on the same item before, the item itself is too big for it and is left alone by the usual rules, or it would use up every day's limit. A new test of that model that passes switches it on again. A switch-off kept from before the upgrade stays the project's until the person turns bots on again (section 3, line 2).
- **Euro limit:** one run without a price makes the day's euros unknown, which stops every bot. So: euros are offered only when every bot that is on here has a model with a price, and with a euro limit set, a bot whose model has no price waits by itself, whichever way it came to that (turned on later, a changed default). It is not looked for, and a try or an ask with it is refused with the same words. A model without a price cannot be chosen then; the picker says "Your limit is in euros and Shellie has no price for this model. Change the limit to tokens first", with a link.
- An ask about a bot runs with that bot's model.
- **A limit for one bot** (owner, 2026-12-21: yes, optional). `limits: Record<botId, tokens a day>` on this computer, empty by default, in tokens. It comes on top of the project's and the computer's limits and never raises them. What counts is every run and try of that bot today on this computer; asks count for the project only. When it is reached that bot takes no new work until midnight and the others carry on; a run that is going ends when the least of the three limits is used, as `withCeiling` does now. A try is refused with the reason. It is set on the cockpit only, so a bot being made has none, and it goes with a removed bot.

## 2. The words

| Now | Becomes |
|---|---|
| In shadow | Practising: "It does the real work and shows the result only here" |
| Go live / Put it back in shadow | Go live for the team / Back to practising |
| The crew, Add to the crew | This project's bots, Add |
| Waits for your tick | Needs your OK |
| The tick | Allow on this computer |
| Make a bot | New bot |
| Runs: what it read / said | Started by / What came of it |

Words only: `kind: shadow` on a page, setting names and channel names stay, as colleagues on an older Shellie read the same pages. Tracker words follow `trackerWords` (work item or issue, Azure DevOps or GitHub).

A bot has one state in words, the first that is true: **Can't run** (with why: the page needs a newer Shellie or cannot be read), **Needs your OK** (also on a computer that runs no bots yet: its OK is what starts them), **Off here** (this bot; also when it was never allowed, so "Not on this computer" ends the asking), **Bots are off here** (the computer runs none, or Shellie switched them off), **Choose an agent** (none, not listed any more, switched off after failing, or without a price under a euro limit; with why), **Practising**, **Live**. Paused (here or by the team) is said once on top of a page and does not change the states.

## 3. The Bots page

Top to bottom:

1. Title, one sentence on what a bot is, **New bot**.
2. One line for this computer: on, paused (by whom and why), or bots are off here (never on, stopped by the person, or switched off by Shellie with its reason); the last 7 days' runs and cost; Pause all or Carry on. When bots are off here and at least one was allowed before, the button is **Turn bots on here**, and the line names the bots that start again. With none allowed yet there is no button: the bots below need an OK first.
3. **Needs you**, only when something does: today's waiting list as it is (fixes, proposals, questions, bots that need an OK, broken pages).
4. **This project's bots**: a table with bot, starts when, agent, state, runs, cost (7 days, this computer). A row opens the cockpit. A failed run in those days shows as "2 failed" beside the runs. One that is working says so.
5. **Ready to add**: the ready-made bots the project does not have. Adding is for the whole team and starts the bot practising, as now; it then opens its cockpit.
6. **How bots run on this computer**, closed until opened: the agent for bots without a choice of their own, the project's limit a day, the limit for all projects, when they may run, mains power, whose name they post in, the team this week (a link to today's page), pause for the whole team, and stop running bots on this computer. Stopping keeps what was allowed, as now.

The run table leaves this page: runs are read per bot. With no bot yet, 2 to 4 are replaced by nothing and Ready to add comes first. With no brain, the page says the one sentence, that bots are kept in the project's brain, and the button to make one.

The setup page goes away. What linked to it (a joined project, the project report, the palette) opens the Bots page, with part 6 open when the limit or the time was meant.

## 4. The cockpit

**Head:** face, name, what it does in a line, Try it now (not for the Brain keeper), Turn off here or Turn on here.

**State card:** the state in words with what it means, what the bot does right now ("Working on PR 231", "Nothing new, looked at 14:32", "Waits: your agents are working"), and the one next action: **Stop** while it runs or is tried, Allow, Go live for the team (asks once more, as now), Back to practising. Live or practising is the team's: every state says which it is, and What it may do can change it also where the bot does not run.

**Needs your OK** puts a card in the place of the state card: what it may read and write and what it can never do, the agent and model picker, in whose name it posts, the box "I have read what this bot may do in my name", **Allow on this computer** and Not on this computer. The first Allow on a computer is also what switches bots on there (`bot:switchOn` with that one bot): bots never allowed keep needing their own OK. If bots were stopped here and others were allowed earlier, those start again too, and the card names them before the click. It needs a model for that bot, no longer the project's default. The existing rule stays that the OK is for the bot exactly as it was read.

**Three tabs.**

*Overview*
- **How it works**, four steps: It starts when, It reads, This agent does the job, It writes. The third holds the agent and model pickers and the test's result. Below: the agent is this computer's, the rest is the team's.
- **Change** on steps 1, 2 and 4 of a bot made of blocks opens the New bot form with this bot in it, as a draft (the existing draft and its save). For Triage and the Brain keeper these steps have no Change; a line says Shellie fixes them.
- **Figures** (7 days, this computer): cost with the average a run; runs a day as bars, with failures; today's limit for all bots with Change the limit, and under it "Limit for this bot": none, or a number of tokens, with what it used today. Each has a `HelpTip` that says what it counts.
- **Runs:** when, started by, what came of it, agent and model, tokens, cost, how long; newest first, 50 with Show more. Filters: This computer (first), Whole team, Failed. Whole team reads what the tracker shows (`bot:teamWeek`, and Triage's items) only when chosen, as it can take up to 51 requests; those rows have no cost, and name the colleague only where the tracker really knows (pull requests, builds), else "a colleague's computer". What no bot can be named for (some opened fixes) stays on the team page. Bots do not start recording more for this. A run opens its page as now; Try again stays where it is offered today.
- The Brain keeper also shows its open proposals and questions, and what the team answered.

*The job*: the text, edit in place, Save for the team, Try it first, and the ask box with its history and draft marks, as they work today. The job beside the asks on a wide window, under each other on a narrow one.

*What it may do*: today's `BotMay` content as three cards, It may read, It may write, It can never, plus where it runs and in whose name.

**What the figures count.** Cost and tokens: every run of the bot here that used the agent, also practice, tries and failures, as all cost money. A thrown-away try is no longer counted. A run without a known price makes the sum "€1.76 and 2 runs without a known cost". Runs a day: the same runs without the tries. The project's run store keeps 200 runs per project and `bot:get` sends 50; the cockpit gets its own `bot:runs` for one bot, and the store keeps 200 per bot so a busy bot does not push out another's week.

**Practising shows whether to trust it:** the state card counts its practice runs here and the answers to "Was this right?" ("8 practice runs, 6 right, 1 wrong, 1 not judged"), with a link to those not judged. It also says a practising bot runs at most 5 times a day on a computer.

**Remove from the project**, at the foot of What it may do. New: today a bot can only be switched off per computer. It is for the whole team and asks once more, naming that. It removes the bot's page from the brain, drops this computer's draft, agent and OK for it, and stops its run; its past runs and their cost stay in the ledger. When the project's page in the brain expects the bot, the page is left as it is and the person is told to untick it there. A ready-made bot is then offered again under Ready to add, and starts with no OK.

**The agent picker's other states:** an agent that is not installed is listed and cannot be picked ("not found"); a failed test says why, with Try again (a signed-out agent, no usage left); OpenCode's list still loading or unreadable; a model OpenCode no longer has stays shown, marked, and the bot says "Choose an agent". **Test again** is always there.

## 5. New bot

Five questions on one page, a sentence about the bot beside them that follows each answer, and the name and face there.

1. What should it do? What is typed here is a brief. **Fill in the rest for me** gives it to the agent, which writes the full job in this box and answers questions 2 to 4, the name included when it is empty; **Undo** brings back what was typed. A person who writes the whole job needs no agent. Once the page was filled in, the same place offers "Ask for a change", with the asks so far and their Undo, as `BotAsk` does today. Both run with the agent of question 5; without one they are off and say to choose one there first.
2. When should it start?
3. What may it read? What this start always reads is ticked and fixed; what it cannot read is not shown.
4. What does it write? Tags are named here when chosen. One possibility is shown as text, not as a choice.
5. Which agent runs it on this computer?

Buttons: **Add it, practising**, Try it on a real item, Start over. What is still missing is listed above the button. Questions 1 to 4 are today's `BotForm` and `botMenu.ts` rules. Without an agent a bot can still be added; it then says Choose an agent here. Adding a bot does not allow it: its cockpit opens with Needs your OK.

The same page with a bot that exists is titled with its name, has no question 5 (its agent is on the cockpit), and its buttons are Save for the team, Try the draft, Discard. It says when saving will ask every colleague for their OK again: whenever what it starts on, reads, writes or tags changes, also by taking something away, as an OK is for the bot exactly as it was read.

## Where every setting and action lives

| What | For | Place |
|---|---|---|
| Agent and model, Test again | this computer, one bot | Cockpit, step 3; New bot, question 5; the Allow card |
| Agent for bots without their own | this computer, project | Bots page, How bots run |
| Allow, Turn off or on here | this computer, one bot | Cockpit |
| Turn bots on, stop them, pause, carry on | this computer, project | Bots page |
| Limit a day: tokens, euros or none (asks once more) | this computer, project | Bots page, How bots run |
| Limit a day for one bot: none or tokens | this computer, one bot | Cockpit, the limit figure |
| Limit a day over all projects | this computer | Bots page, How bots run |
| When: my agents idle or always; mains power only | this computer, project | Bots page, How bots run |
| Practising or live | team, one bot | Cockpit, state card |
| Pause or resume with a reason | team | Bots page, How bots run; Resume on top of both pages |
| Name, face, start, reads, writes, tags | team, one bot of blocks | Change on the cockpit (New bot form) |
| Name of Triage and Brain keeper | team | The job tab, by asking, as now |
| Job: edit, ask, undo, redo, save, discard, try the draft | team; the draft is this computer's | The job tab |
| Add, remove | team | Bots page; Cockpit, What it may do |
| Try on an item | this computer | Cockpit, Try it now |
| Stop a run or a try | this computer | State card; the Bots page's row |
| Try again, post a practice result, throw a try away, was this right?, log | this computer, one run | The run's page, as now; Try again also in the run list |
| Push, open or discard a fix; answer the Brain keeper | this computer; anyone | Needs you; the bot's cockpit |
| Share the brain, "no computer takes work" | team | The line at the top of the Bots page, as now |

Not offered: a reasoning or effort level (Shellie offers it for no agent), and a schedule by the clock.

## 6. Full width

No bot screen has a maximum width: Bots, cockpit, New bot, try, run, the team this week, also while loading or empty. The space is used, not left: grids get more columns as the window widens and text sits in columns beside something else instead of one capped line. At 960 × 600 nothing scrolls sideways except a table in its own box. Checked at 960 × 600, 1280 × 800 and 2560 × 1440, in dark and light.

The try, run and team pages otherwise change only in words, and the run and try pages name the agent and model.

## Building it

Three pull requests, each leaving the app whole:

1. **The agent per bot:** settings, scheduler, failures per model, test, try, ask, euro rule; the picker on today's bot page and Make a bot.
2. **The Bots page and the cockpit:** both pages, Allow, `bot:runs`, words, full width, setup page removed.
3. **New bot:** the five questions, and Change for bots that exist.

Left to the builder: component split, how failures per model are stored, telemetry names (a chosen agent is counted as `claude` or `opencode`, never the model; `docs/telemetry.md` in step).

**Tests.** Scheduler: two bots on two agents, one broken, the other runs on; no model holds one bot; a tracker failure or a limit stop never counts against a model; a bot without a price waits alone under a euro limit; a bot at its own limit waits alone; upgrade from a file without `agents`. Settings: a failed test keeps the old model; a draft's choice moves with the bot. Screens: each state's words and action, Allow as the first switch-on, stopping and turning on again, no setup page left to reach. The existing real runs with Haiku once after step 1, and one bot on Claude Code beside one on OpenCode in a dev app.

## Calls Claude made

For the owner to check while reading; none of these was asked: the choice stays on the computer and is tested before it counts; a broken agent holds only its own bots; the setup page goes and its settings move to the Bots page; the run list moves from the Bots page to each cockpit; "Practising" for shadow; whole-team runs only on request; the first allowed bot switches bots on for that computer; the brief of a new bot is rewritten by the agent, with Undo; three pull requests; removing a bot is new.
