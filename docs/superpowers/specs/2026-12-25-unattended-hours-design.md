# Hours for work nobody attended

Date: 2026-12-25. Step 6 of `docs/superpowers/plans/2026-12-25-one-story.md`. Status: approved by
the owner on 2026-12-25, yes to all three questions at the end.

## Why

A company invoices from three figures: person hours, agent hours and AI cost. Shellie has all three for a person's
task. For a bot's run, a dream and the brain's own work it has only the cost; the hours show a dash. The nearer the
factory comes, the more of the work is in those dashes.

What the code does today:

| Work | Its cost is under | Its agent hours |
| --- | --- | --- |
| A person's task | People's tasks | measured: Claude Code's own active time, OpenCode's estimated from its terminal |
| The Implementer's build | **People's tasks**, as it runs in a task | Claude Code's on the task; OpenCode's only for a practice build that is used, and then as Claude Code's |
| A bot's run (triage, checks, wiki) | Bots | none |
| A dream | Dreams | none |
| A brain job, a question to the brain | Brain | none |

## Goals

- Every agent run Shellie starts has its hours, on the same line as its cost, on the page and in the exports.
- One figure says how much of the agents' time nobody attended.
- Existing sheets keep working, and no hour is counted twice.

Non-goals: calculating an invoice; sending hours to the cost server (owner, 2026-12-12: not extended now); guessing
hours for runs from before this release.

Anti-goal: an hour figure that a company cannot explain to a customer. Each one says what it counts.

## What counts as an agent's hour

From the moment the agent's process starts until it ends. Nobody is waited for in such a run, so all of it is work.
Not counted: Shellie's own part (making a folder, setup, the tests it runs, git) and the time a run waits its turn.
Two agents at once count twice, as today. A failed or stopped run counts for as long as it ran, like its cost.

## Approaches

1. **Write each run down as it ends** (recommended): start, end, which agent, its session and where its cost belongs,
   kept by month beside the cost ledger and never trimmed. Exact, and it can be shown to a customer.
2. Work it out from the runs the screens keep. It would cover some of the past, but those lists are cut at 200 runs a
   bot and include Shellie's own part.
3. Work it out from the moments of the AI requests in the ledger. It covers all of the past, but the hours are a guess.

With 1, hours start on the day of the update; before it the dash stays.

## On the page and in the files

- **Agent h** has a figure on every line that has cost from a run: bots, dreams, the brain.
- **The Time tile** says "Agent hours 41.20, of which 28.50 nobody attended".
- **By kind** (people's tasks, bots, dreams, brain) shows hours beside cost.
- "Billable only" takes a run's hours away together with its cost.
- A practice build's hours count from the moment it is used, as its cost does.
- Each figure has its `HelpTip`.

## Attended and unattended

Bots, builds, dreams and the brain's own work: all of it unattended. A question a person asks the brain is attended.
A person's task: the agent's time while that person was not active in the task in Shellie. Both are measured already,
so this part also covers tasks from before the update, as long as the task still exists.

## Order of building

| Release | What |
| --- | --- |
| A | Runs written down, hours on the page and in the files |
| B | Attended against unattended, on the Time tile, by kind, and in the files |

## How it is checked

- For each kind of run a test that its hours are the agent's own, and that a failed and a stopped one count.
- A build counts once: its sessions' active time no longer adds to the task's own.
- One seeded ledger with runs: the page, the Summary and the Work items file give the same totals.
- One real bot run and one real brain job, their hours beside the clock.

## For the owner

1. **The Implementer's builds: under Bots instead of People's tasks?** Recommended: yes, cost and hours both, on the
   same work item. It moves cost in the Work items file from `cost EUR people` to `cost EUR bots`, also for earlier
   months when they are exported again. The totals do not change.
2. **The files: new columns at the end, or the columns that are there?** Recommended: new ones (`bot hours`,
   `dream hours`, `brain hours`, `unattended hours`), so a sheet that adds up `Claude Code hours` keeps counting what
   it counts now. A build's hours move from `Claude Code hours` to `bot hours` if 1 is yes.
3. **"Unattended" on a person's task: when that person was not active in the task?** Recommended: yes. The other way
   is to call everything in a person's task attended, which is simpler but hides an agent that works on alone for
   an hour.

## As built (release A)

A run is not given a place of its own: its hours go where the ledger puts the cost of its session. A build's hours come
from its runs, and are taken out of its task's agent time in the report only, so Home, Week and the Usage tab stay as
they are. Hours of builds from before the release cannot be told from the task's and stay there.
