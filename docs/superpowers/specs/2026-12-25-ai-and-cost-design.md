# AI and cost: limits and models in one place

Date: 2026-12-25. Step 5 of `docs/superpowers/plans/2026-12-25-one-story.md`. Status: approved by the owner
on 2026-12-25 ("1 yes 2 yes 3 yes", see Decided).

## Why

Limits are the brakes of the dark factory, and today nobody can see them together:

| Limit | Counts | Unit | Set on |
| --- | --- | --- | --- |
| A brain's | its jobs, questions and (since #667) the dreams of its project | tokens | Settings, Brains |
| A project's bots | all their runs there | tokens, euros or none | Bots, How bots run |
| All bots on this computer | the bots of every project | tokens | the same page |
| One bot's own | that bot | tokens | the bot's page |
| One bot's builds | the Implementer's builds | tokens | the bot's page |

The monthly Claude and Copilot budgets stand beside these and only warn: bots go on when the money is gone. Nothing
says what all limits together allow in a month.

## Goals

- One page shows every limit with what it used today, and is where each is changed.
- An exceeded monthly budget stops unattended work (owner, 2026-12-25).
- Shellie forecasts what unattended work may still spend, unless unlimited is allowed (owner, 2026-12-25).
- An agent and model are chosen in one way everywhere.

Non-goals: stopping a person's own work; calculating an invoice; limits for the whole team (every limit is about this
computer, as today, and the page says so).

Anti-goal: a brake that stops without saying so. Whatever it stops is on "Needs you", with what to do.

## Approaches

1. **The Cost page becomes "AI and cost", with two tabs** (chosen): "What it cost" is today's page, "Limits and
   models" is new. One place for money, no new place in the nav.
2. A page of its own beside Cost. Clean, but two places about money, which this plan is there to end.
3. Leave every limit where it is and add an overview that only links. Least work, but a limit then has two homes.

## Limits and models

```
AI and cost                         [ What it cost | Limits and models ]

This month                                                         (i)
  Claude budget    €62 of €150      on pace for €118
  Copilot budget   none set                                   Set one
  Unattended work  €21 so far
                   about €16 more by 31 Dec, at most €48

Unattended work, each day on this computer              Show in [€ | tokens]
                                    today            daily limit
  Brain Shellie                     €0.40            [ €1.50 ]
    dreams of its project included
  Bots of Shellie                   €1.10            [ €2.00 ]
    Triage bot                      €0.20            [ no own limit ]
    Implementer, builds             €0.00            [ €9.00 ]
  Bots of all projects together     €1.10            [ €4.00 ]

Models
  Brain Shellie                     Claude Code · Sonnet          Change
    Connections between pages       Haiku                         Change
  Triage bot                        Claude Code · Haiku           Change
```

- Every figure has its `HelpTip`. Today's use is what each limit itself counts, so the page never says there is room
  where the limit says there is none (changed while building; the draft said the ledger's figures). The month's
  figures are the ledger's.
- The old places keep showing the limit and today's use as one line that opens this page. They no longer edit it.
- A brain's header shows today's cost and how much of its limit is used, and opens this page (approved 2026-12-21).

## The monthly budget as a brake

- **It stops new unattended work**: a bot's runs and builds, dreams that start by themselves, and the brain's
  background jobs. What a person starts goes on: a task, a question, adding to the brain, a try, "Run now", "Dream now".
- **Only work paid from that budget.** Claude's stops work on Claude, Copilot's work on Copilot. A model of another
  provider is in no budget and goes on; its daily limit holds it. The vendor is decided by `vendorOf`, as in the band.
- **All spend counts, the person's own too**, because it is one budget. A month of heavy work of one's own can so stop
  the bots, and the row says how much was whose.
- A run that is busy ends normally: its daily limit already holds it, and stopping halfway wastes what it cost.
- "Needs you" gets one row for a stopping budget, sorted with what holds work up: what stands still, until which day.
- It goes on by itself in the budget's next period, or when the amount is raised.
- No budget set: nothing stops, as today.
- Not known (the usage was not read yet, or cannot be read): unattended work waits for the first read, and after a
  failed one goes by the last known figure.

## The forecast

For what is left of the budget's period, for unattended work only:

- **About**: the average a day over the last 28 days, times the days left. With fewer than 4 days of use there is no
  "about", and the line says so.
- **At most**: the daily limits added up, times the days left, plus what is left of today. The limit over all projects
  replaces the projects' own where it is lower. A bot's own limit adds nothing: it lies within its project's.
- A budget caps both: "at most" never passes what is left of it, because it stops there.
- **A limit of "none"**: no "at most", and the line names what has no limit. The same for a limit in tokens on a model
  without a price.
- A limit in tokens is worked out in euros with that row's own average price a token over 28 days; without use, no
  "at most" for it, and it is named.
- Home shows "Unattended work: €21, about €16 more" under the month's AI cost, and opens the page.

## One unit

"Show in" is chosen once for this computer and holds for every limit shown or typed. A limit is stored in the unit it
was typed in, so switching only changes how it reads ("about"), never how much is allowed. Typing a new amount stores
it in the shown unit. Where a model has no price, its row stays in tokens and says why.

## One way to choose an agent and model

- The bots' picker (`AgentPicker`: agent, model, a real test before it is kept) becomes the only one, also for a brain
  and its composer. A model whose test fails is not saved. (Built: the composer's "Capture with" offers the same
  models but does not test: it is for one add, and that add shows at once whether the model answers.)
- A brain gets a model for each kind of work, the eight rows approved on 2026-12-21
  (`2026-12-21-brain-redesign-design.md`, "AI and cost"). Every row keeps today's model; only Connections is Haiku, as
  now. The rows are folded under the brain until one differs.
- A brain's own background work stops at 80% of its daily limit, so the last fifth is there for the person's questions
  (approved 2026-12-21). A dream that starts by itself keeps to the same 80%.

## Order of building

| Release | What |
| --- | --- |
| A | The brake and the forecast, on today's Cost page and Home, with the row in "Needs you" |
| B | The page with all limits, the one unit, the old places become lines, the figure in a brain's header |
| C | One model picker, a model per kind of brain work, the kept fifth |

The trial of Haiku for checking and structure (2026-12-21) is not part of it: it needs two real brains from the owner.

## How it is checked

- The brake: for each kind of unattended work a test that it does not start over budget, and that the same work
  started by a person does; one per vendor; the next period; a raised amount.
- The forecast on seeded ledgers: with a "none", with an unpriced model, with the computer's limit as the lowest, on
  the last day of the period.
- One seeded ledger: the page's figures equal the Cost report's.
- A walk of the page in the dev app at 960 x 600, dark and light.

## Decided (owner, 2026-12-25)

1. **Where it lives.** Approach 1: the Cost page becomes "AI and cost" with two tabs.
2. **Euros or tokens to start with.** Euros, because the budget, the forecast and the invoice are in euros.
   Limits already set stay exactly as they are and read "about €…".
3. **May a person let unattended work go on past the budget until the period ends?** Yes for a budget they
   set themselves ("Go on this month" on the row in "Needs you"), no for one the company's cost server set.
