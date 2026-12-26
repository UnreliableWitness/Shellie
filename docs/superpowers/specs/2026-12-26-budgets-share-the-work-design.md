# Budgets that share the work: design

2026-12-26. Status: approved by the owner on 2026-12-26 ("Yes to all"). All five releases of its order are built. On the same day the owner asked for the fallback and the sharing to be the person's to configure, with the model, in "a visually strong configurator", and said yes to its design: the page Who does the work (`docs/changes/2026-12-26-who-does-the-work.md`). Goes with `2026-12-26-codex-design.md` and builds on the brake of `2026-12-25-ai-and-cost-design.md`.

## Why

The owner, 2026-12-26: "I want a monthly budget on all the harnesses so that shellie could eg ratelimit tasks per day or chores per day according to spend. Also it would be cool to loadbalance tasks based on spend".

Today only Claude and Copilot have a monthly budget. Unattended work may use a whole month's money in the first week, and then stands still for three.

## Goals

- Every AI request is in a monthly budget, whichever agent made it.
- Unattended work (bots, builds, dreams, the brain's own jobs; "chores" below) is spread over the month.
- New work goes to an agent that has room, and Shellie says why.
- All of it is very visible (owner, 2026-12-26: "This should all be very visible to the user"): what is left today, what waits and until when, and which agent was taken and why.

**Not goals:** stopping a person's own work; moving a task that runs to another agent; limits for a whole team.

**It has failed if** a person cannot start a task because of a budget, if work waits or moves to another agent without the user seeing why, or if one euro counts in two budgets.

## Decided by the owner

- A monthly budget for all agents.
- When today's share is used up and a person presses Start, the task starts on an agent that still has room and Shellie says so. With no room anywhere it warns, and the person can still start ("A").
- From 2026-12-25, unchanged: a used-up month stops chores; a person can say "Go on this month", but not past a budget the company's cost server set.

## 1. A budget per bill

A budget belongs to whoever sends the bill, not to the agent. OpenCode can spend from any of them, so a budget for OpenCode itself would count the same euro twice.

| Budget | What counts |
| --- | --- |
| Claude | Claude Code; OpenCode through Anthropic |
| Copilot | Copilot CLI; OpenCode through GitHub Copilot |
| OpenAI (new) | Codex; OpenCode through OpenAI |
| Other (new) | every other provider, and work whose provider is not known |

`Vendor` gets `openai` and `other`, and `vendorOf` never answers null. Settings gets the two budgets, empty at first: no amount means nothing stops, as today. The company's cost server can set them like the other two, once it knows them.

A Codex or OpenCode request without a price costs nothing in a budget. The band says how many there are, as it does today.

## 2. Spread over the month

**Today's share** is what was left of the budget this morning, divided by the days left, today included. Shellie already works it out and shows it (`todayAllowanceEur`). A day that uses less leaves more for the days after it.

- A chore starts only while today's spend is below today's share. All spend counts, the person's own too, because it is one budget.
- A chore that runs is not stopped, so a day can end somewhat over its share. The next days get less.
- Held chores go on after midnight, by themselves.
- What a person starts by hand always runs: Run now, Dream now, a question, a bot started on an item.
- It is said wherever the chore would have been seen: see "What the user sees".
- A setting per budget, "Spread over the month", is on as soon as there is an amount. Off gives today's behaviour.
- The daily limits stay. Whichever is reached first holds.

## 3. Sharing the load

**Tasks.** Start and New task use the person's own agent while its budget has room today. When the share is used, they take the agent with the most euros left today, out of those that:

- are on this computer and signed in,
- start with the work item and the brain (`briefed`), so not Copilot CLI,
- have a budget with an amount: without one there is nothing to compare.

Shellie says it where the task starts: "Started on Codex: Claude has used today's share." The start menu shows what each agent has left today. An agent the person picks in that menu is never changed. A setting, **Share tasks between agents**, goes further: every new task then goes to the agent with the most left. It is off at first, because a person has a favourite for a reason.

Which budget an OpenCode tab spends from depends on its model. Shellie goes by what OpenCode's tasks here were paid from in the last seven days. When that is more than one budget, or none, it never moves a task to OpenCode.

**Chores.** A bot and a brain may get a second agent and model, chosen in the same picker and tested in the same way. When the first one's share is used, the second does the work if its budget has room. Without a second choice the chore waits. Shellie never picks a model nobody approved, because a cheaper one may do worse work. The run's page says which one did it, and why.

## 4. What the user sees

Nobody should have to look for it, or wonder why something did not run.

**Always in view, at the bottom of the left bar.** A name and a thin bar per budget that has an amount, nothing else (owner, 2026-12-26: "absolute minimalistic ; users can always click on the bars to a detailed usage screen"). The bar fills as today's share is used: amber from 80%, red when it is gone. The amounts are in its title. A click opens the tab "Budgets" of AI and cost.

```
Claude   ━━━━━━━━──
OpenAI   ━━────────
Copilot  ━━━━━━━━━━
```

**Home**, above the tasks: the same with the month beside it, and one sentence on what it means now.

```
Today's budget                                                    (i)
Claude   €3.30 of €4.10     month €62 of €150    on pace for €118
OpenAI   €0.90 of €4.00     month €18 of €100    on pace for €41
Copilot  used               month €30 of €40     3 chores wait until tomorrow
New tasks go to Claude Code. When its share is used: Codex.
```

**Where a task starts.** The Start button names the agent it will take. When that is not the favourite, the reason stands beside it before the click, not only afterwards. The start menu shows what each agent has left.

```
[ Start on Codex ▾ ]   Claude has used today's share
   Claude Code   used today
   Codex         €3.10 left        will be used
   OpenCode      paid from Claude, used today
   Copilot CLI   €0.40 left        does not get the task
```

**On the task**, for as long as it exists: "On Codex, because Claude had used its share", at the agent's tab and in the task's Usage tab.

**What waits.** The Bots page, the bot's own page, the Dreams tab and the brain's activity each say it at the thing itself: "Waits until tomorrow: Claude's share for today is used", with **Run now**. A run by a second model says which one and why.

**A notice** at the moment something changes: a share is used up (once a day per budget), or a task was started on another agent. It names what happens next. It follows the notification settings that exist.

**"Needs you"** keeps to what asks something of a person: a used-up month, as today. A used-up day is not in it, because it solves itself.

Every figure has its `HelpTip`. Without any amount set, the left bar shows nothing and Home one line: "No budgets set", with "Set one".

## Approaches

**What a budget belongs to:** the bill (chosen), or the agent. The agent is what the owner's words say, and it is simpler to explain, but it counts OpenCode twice or leaves it out.

**How chores are spread:**
1. *Today's share in euros* (chosen): it exists already, and corrects itself.
2. *A number of chores a day.* Easy to picture, but one build can cost as much as fifty triage runs, so a count says little about spend. AI and cost can still show "about 6 more today".

**How a task is given an agent:**
1. *The favourite first, another when its share is used* (chosen), with a switch for the next one.
2. *Always the one with the most left.* Spreads best, but changes the agent under a person's hands from the first day.

## Parts of the code

- `src/shared/budget.ts`: the vendors. The names and settings keys per vendor, now in five files, go to one table first, as was done for the agents.
- `src/main/budget/brake.ts`: `stops` also answers for today's share, with the reason (`month` or `today`), so each caller can say it.
- `src/shared/roomToday.ts` (new): from the budgets and the agents, who has room and who has most. No screen or start decides this itself.
- `startTask.ts`, `NewTaskScreen`, `StartAgentMenu`: ask it, and show the reason.
- Bots and brains: a second model beside the first.

## Risks

- **Stored records.** The ledger keeps `vendor` per record, null for a provider in no budget. Old ones must be read as `openai` or `other` from their provider, without sending them all to the cost server again.
- **The cost server** must accept the new vendors. Its code is not in this repository, so records keep null there until it does.
- **A small budget.** With €20 a month the share is about €0.65, less than one build. A chore may start as long as anything is left today, so a build still happens, and the days after it are quiet.

## Order

| Release | What |
| --- | --- |
| 1 | The four budgets, with today's share in the left bar and on Home |
| 2 | Codex, by its own design: counted first, then briefed |
| 3 | Chores spread over the month |
| 4 | Tasks go to an agent with room, and the switch |
| 5 | A second model for bots and brains |

## How it is checked

- One made-up ledger: the four budgets add up to the cost report's total.
- Per kind of chore: it does not start when today's share is used, starts after midnight, and the same work started by a person runs.
- Choosing an agent: the favourite with room, the favourite without, none with room, an agent that is not there, one without an amount, OpenCode paid from two budgets.
- For every chore that is held and every task that is moved, a test that the reason is on its page.
- The left bar, Home, the start menu, the Bots page, AI and cost and Settings seen in dark and light at 960 x 600.
