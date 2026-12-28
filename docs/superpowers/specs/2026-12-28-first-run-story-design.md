# First run tells the story

Status: approved by the owner on 2026-12-28, the row on Home included.

## Why

Shellie's story is: the brain is the project, work is a task, every task teaches the brain. A new person does not meet
it. The brain comes last in first run and can be skipped, the page talks about worktrees, setup ends on Home without a
first task, and nothing shows afterwards what the brain learned.

What we saw in the telemetry up to 2026-12-28: three of the four installs that reached the brain step skipped it. Of
the six new installs since 30 November, two created a task. These are small numbers, and some may be test machines.

**The owner decided (2026-12-28):** a project always gets a brain. First run is built around the story. The line is
shown where people see it. The brain is not filled by an agent reading the code. How hours leave the laptop is not
part of this.

**Goal:** a new install finishes a first task within a week, and the person sees what it cost and what it taught.

**Not goals:** a product tour, videos, a demo project inside the app (shellie.dev has a demo), new bots, sending
hours to the company, changes to how dreaming works.

**It fails when** setup gets longer than today, Shellie spends the person's AI subscription without saying so first,
or Home gets busier for people who are past their first week.

## What it rests on

- Help at the moment of use beats help up front in a complex product. In the most complex of three games people played
  29% longer with help in context and 12% longer with help out of context; in the two simpler games there was no
  clear gain ([Andersen and others, CHI 2012](https://grail.cs.washington.edu/projects/game-abtesting/chi2012/chi2012.pdf)).
- Fewer steps, and a checklist, each brought more new users back within a week: 57.3% and 56.0% against 52.9%
  ([Fridell, 2021](https://www.diva-portal.org/smash/get/diva2:1575295/FULLTEXT01.pdf), one product, a master's thesis).
- Instruction files an AI wrote from the code gave coding agents no measurable gain and cost about 20% more. Files
  developers wrote did better than those ([ETH Zurich, 2026](https://arxiv.org/html/2602.11988)). A brain is more than
  one such file, so this is a hint, not proof.

## Approaches

1. **A checklist only.** Keep today's pages, change the words and the order. Cheap, but it still ends without a task.
2. **The first task is the tour (chosen).** Setup makes the brain and ends in a real task; the rest is told when it is
   of use.
3. **A demo project in the app.** Shows everything at once, but it is not the person's work, and it has to be kept up.

## 1. Setup

Five steps, in this order: **This computer, Connect, Brain, Repositories, First task**. Today's order is the same with
Repository before Brain and no first task. The brain goes first because repositories are then added to the project in
the brain, which the add page already does when there is one.

The opening text becomes: "Shellie runs your project. Its brain keeps what your team knows, each piece of work is a
task, and every task teaches the brain." The list "What you get" is rewritten to the same story, without "worktree".

"Join your team's project" by link stays as it is. "Skip for now" for the whole setup stays too.

### The brain step

- **The team has a brain for this project** (the check that exists today): the page offers Join as its main button.
  "Create a new one instead" stays, as a link.
- **It has none:** one question and one button.

```
The brain of Webshop
Every task reads it, and every finished task adds to it.

What should every agent know that is not in the code?
[ For example: we never change the price table by hand.          ]
Add documents…

Your agent writes this up, checks the brain and puts its pages in order: 3 runs on your own
Claude Code subscription.

[ Create brain ]                      More choices: name, folder, agent, wiki
```

- The number counts what was given: each text or document is one run to write it up and one to check the brain after it,
  and the brain's first pages are put in order once (corrected 2026-12-28 from 2 to 3 runs, found in the review).
  With nothing given the line is not shown and nothing runs. Making a brain only makes a folder.
- The name, folder, agent and wiki have the values they have today, folded under "More choices".
- **There is no skip on this step.** A person who chose no tracker has no project, so no brain, as today.
- A skip from before the update no longer counts as done: those people see the step again in Get started.
- **Several projects connected at once:** the step is about one of them, which can be chosen, as today. Each other one
  gets its brain through the offer on Home (part 3) when the person works in it.
- The page checks the agent before it promises a run. Not found or not signed in: the brain is made anyway, what was
  typed is kept as a source, and the page says it can be written up later from the brain's own screen.
- Text that looks like it holds a secret is refused by the brain, as today. The page says so and keeps the text in the box.
- What was typed goes through the brain's existing "add text", as a note with the title "What every agent should know".
  Documents go through "add files".

### The repositories step

As today, with one change: setup tells the page which project it is for, so the repository is added to that project and
its brain also when the two are on different sites (work items on Azure DevOps, code on GitHub).

### The first task step

```
Your first task
Pick something small. You see the whole round in it: start, work, finish.

Bug 412   Date shows wrong in the export          size S     [ Start ]
Task 398  Rename the menu entry                    2 h        [ Start ]
Task 401  Add a unit test for the discount         no size    [ Start ]

[ Something else… ]                                          Not now
```

- At most three of the person's own items in the current sprint that nobody started, the smallest first: `size-s`, then
  an estimate up to 4 hours, then the rest in sprint order. Items of `size-l`, epics and features are left out.
- The items are read fresh when the step opens, for this project only. While they are read the page says so; when that
  fails it says so too, with "Try again" and New task. It never says there is nothing before it knows.
- Start is the same Start as on Home. "Something else…" opens New task.
- With no such items the page says "Nothing in this sprint is yours and still to do" and offers New task.
- The step is done once this computer has a task, of any age. So nobody who already works with Shellie sees it.
- "Not now" goes to Home, where the Get started band keeps this one step until there is a task or it is dismissed.

## 2. After the first task, and after every one

A finished task's page gets one line under its facts, **What this taught the brain**, in one of these forms:

| State | The line |
|---|---|
| Waiting or running | Shellie is looking back at this task. |
| Something went in | 2 ways of working went in. [Look] |
| Something waits | 1 thing waits for your answer. [Look] |
| Held until the work is accepted | 1 way of working goes in once this work is accepted. |
| Nothing | Nothing new to keep from this one. |
| Stopped | Not looked back yet: Claude Code is not signed in. (or: the daily limit is reached) |
| Given up | Shellie could not look back at this task. |
| Not asked | The line is not shown. |

Shellie does not keep this today: a look back that finds nothing leaves no trace, and a way that went in does not know its
task. So the look back writes a small record of what it concluded, by task, on this computer. **The line tells what
happened then**, also when a way was taken back since. Tasks from before this have no record and no line.

Several can be true at once; they are then joined in one line. "Look" opens the brain's Dreams or Ways of working. The
line is on every finished task that was dreamt about, not only the first: it is point 3 of the story, shown where the
work ended. AI cost and hours are on that page already.

## 3. One offer at a time

Home's offers stay as they are: at most one, either button is an answer, none while Get started has steps left. Two are
added. The order is:

1. **Brain** (new): the active project has no brain. "Webshop has no brain yet" / "Create brain". This reaches the
   people who put Get started away, and projects connected later. It is remembered per project, not once for all.
2. **Colleague** (new): a task is finished and the brain is not shared. "Work with colleagues? They can use the same
   brain." / "Share the brain". It opens the sharing guide that exists.
3. Dreaming, as today.
4. Triage, as today.

A project connected from Settings goes to the brain step right after, unless the page was opened by a guide that wants
to go on itself.

## 4. The line on Home

One row on Home, for the active project, above My tasks:

```
Webshop, from item to merged ⓘ   12 to size · 5 sized · 2 being built · 3 in review · 9 merged
```

- A press on a stage opens the Overview with that stage chosen. A project without a Triage bot shows three stages, as on
  the Overview.
- It uses the call and the five-minute memory the Overview uses. The first time in five minutes it asks the tracker, so
  it loads after the rest of Home and never holds Home up. It is not refreshed on a timer.
- It is not shown while Get started has steps left, while every stage is empty, or when nothing could be read.
- This is permanent space on Home; the owner said yes to it on 2026-12-28.

## Measuring

- `onboarding.step` gets `first-task`, with the outcomes it has. A new event `onboarding.firstTask` says `suggested`,
  `other` or `later`, never which item.
- `home.clicked` gets the bands `offer-brain`, `offer-colleague` and `line`.
- The figure to follow: of the new installs, how many finish a task within seven days. It can be read from the events that
  exist, by install. Before: two of six **started** one. No target is set, as there are too few installs for one.
- `docs/telemetry.md` is kept in step.

## Releases

1. **Setup:** the order, the texts, the brain step, the first task step.
2. **What this taught the brain**, and the two offers.
3. **The line on Home.**

Each is a pull request of its own, with its change note, tests, and a look at the real screens in light and dark. Setup is
walked on an empty data folder against both test projects, Azure DevOps and GitHub.

## Constraints

- No AI runs before a button that says so was pressed. Nothing that costs money beyond the person's own subscription.
- The words of `docs/words.md`. A figure has its ⓘ.
- A setup that was half done before the update goes on where it was, with the skipped brain as a step again.
- Works for Azure DevOps and GitHub, and with every agent a brain can run on.

## Left to the builder

The exact words, the layout within the app's own components, where the record of a look back is kept, and
where the per-project answer to the brain offer is kept.
