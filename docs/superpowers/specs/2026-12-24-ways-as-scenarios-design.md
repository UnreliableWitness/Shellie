# A way is a scenario with steps

Date: 2026-12-24. Changes release 1 of [ways of working](2026-12-24-how-we-work-design.md) before it is released.
Everything in that design that is not named here stays as it is.

## Why

Release 1 was built with a way as one habit in one line, in general words that name no system. The owner, on seeing
it: "I especially want the ways and steps to hold needed info to get to desirable results in typical scenario's and
training on sessions." They asked whether a way holds a chain of actions that leads to success. It did not.

An agent that is told "ground the investigation in real data" still has to find out which API, which call and which
sign-in. The sessions already show that. A way should carry it.

## Decided by the owner (2026-12-24)

- A way holds a typical scenario, its steps in order, and what each step needs.
- A way may name the project's own systems: API paths, commands, where data lives, which named sign-in to use.
- One page per scenario (approach A below).
- Release 1 is held until this is in: no merge, no training on one-line habits.

## Goals

- From a task's sessions the brain learns the route that was walked: the steps, in order, with what each needed.
- An agent that starts the same kind of work gets that route in full and can walk it without asking where things are.
- A person can read a way on the tab as a short recipe, and change any step.

## Non-goals

- Measuring whether a way led to success, per way or per step: release 2, as designed. This change only makes sure a
  step is something that can be measured later (it has a number and stable words).
- Letting a bot reach a system outside the repositories: release 4 (the lock).
- Sharing one step between several ways (approach B). It can be added on top later.

## Anti-goals

- A real value in a shared brain: a customer's name, an id of a real record, a token, a person. Naming the system is
  wanted; naming what is in it is not.
- A step nobody did. A way is what the session shows, never what the model thinks would be wise.
- A way so long that agents stop reading it, or one so specific that it only ever fits the task it came from.

## Approaches

- **A. One page per scenario (chosen).** A way is the scenario: when, numbered steps, what each needs, how it ends
  well. A habit is a way with one step. One thing to learn, show, edit and measure; a step used by several scenarios is
  written out in each.
- **B. Small ways, plus routes that string them together.** A shared step exists once and is measured once, but there
  are two kinds of page to learn and review, and the learning job must match steps to existing habits.
- **C. Small ways with a "comes after" link, facts on ordinary pages.** Smallest change; a chain is never visible as
  one thing and the agent has to assemble it.

The owner chose A.

## What a way is now

```
When a customer reports a wrong total on an invoice

1. Get the invoice as the system has it.
   Needs: the billing API, `GET /invoices/{id}`, with the read-only sign-in `billing-read`.
2. Compare its lines with that month's export.
   Needs: the export in the reports storage, one file per month.
3. Reproduce the difference in a test before changing code.
   Needs: the test data builder in `tests/invoices`.
4. Show the old and the new total to whoever reported it, then fix.

Ends well when the reporter confirms the new total.
Seen in 4 tasks
```

- **When**: the scenario, as now (a lower-case clause after "When").
- **Steps**: 1 to 8, in order. Each has what to do (one sentence) and, optionally, what it needs (one or two
  sentences: the system, the call or command, where the data is, which named sign-in). **(call: at most 8 steps, 200
  characters for the step, 300 for its needs.)**
- **Ends well when**: optional, one sentence.
- A step says whether it stays **inside the repositories** or **reaches another system** (an API, a database, a
  portal, a server). The learning job sets it; a person can change it.
- States **(call, please confirm)**: **worth trying** (a person let it in at the look), **pinned**, **removed**. "Seen
  once" goes: it existed because ways entered unseen, and now every way is looked at first. So a way a person ticked
  is given to agents from the next task on, marked worth trying; scenarios recur too seldom to wait for a second task.
  "Seen in N tasks" stays as a figure on the card.

The page stays `wiki/way-<name>.md` with `type: shellieWay`. Its `when`, `ends` and state are front matter; the steps
are the page's text as a numbered list, a step's needs on an indented line that starts with `Needs:`, and a step that
reaches another system marked in a way Shellie can read back **(left to the builder)**. Shellie writes and reads the
page; a hand edit that it cannot read as steps shows as one step holding the text.

## Learning a way

The job stays as built (no tools, a digest of the task's sessions, an answer Shellie parses and checks, the person's
quote never stored). What changes:

- **Numbered lines.** Shellie numbers the digest's lines. Every step names the lines that back it.
- **A step needs backing.** A step is kept only when at least one of its lines is something the person typed or a
  command or tool that ran. A step backed by the agent's talk alone is dropped. A way left without steps is dropped.
- **The person steered it.** As now, a way needs the person's own words as proof that they asked for it or corrected
  the agent towards it: one quote per way, checked against the session, never stored. A route the agent walked
  unasked is not a way.
- **Needs come from what ran.** A command, path or address in a step's needs (written between backticks) must be
  found in one of the step's lines, where `{…}` in the way stands for any value in the line. When one is not found the
  step loses its needs and stays.
- **Values become placeholders.** The job is told to write `{id}`, `{customer}`, `{date}` for what belongs to one
  case, and to name a sign-in by its name, never its value. Secrets are masked before the model sees the session, as
  now. The rule against copying the person's words in a row holds for the plain words of a way (not for what stands
  between backticks), at eight words instead of six **(call)**: six dropped plain habits such as "run the tests before
  you commit", and every way is now looked at before it is shared.
- **Fewer, larger.** At most 3 ways per task **(call; it was 6)**. One task usually shows one route, and perhaps a
  habit or two.
- **Seen again.** When the task walked a scenario the brain already has, the job names that way. That is one more
  sighting. If its steps differ, the job also gives the steps as it saw them: a **proposed change**. It holds only
  what this task walked. Accepting it replaces the way's steps with what the person leaves in the form, which opens
  with the proposed steps beside the current ones; nothing is replaced step by step by Shellie itself **(call)**.
- **More of what ran (call).** Today the digest shows a shell command in full and every other tool by its name only.
  A route through a fetch or a connected tool would lose exactly what the step needs. So the digest also keeps, for a
  web fetch, the address without its query; for a tool of a connected server, the server's and the tool's name; for a
  file read or search, the path inside the repository. Never the input beyond that, never any output. The same for
  Claude Code and OpenCode; masking and the size limits apply as to commands.

## Nothing specific enters the brain without a look

A way now names systems, so the rule for what goes in by itself changes **(call, please confirm)**:

- **Goes in by itself:** one more sighting of a way the brain has, with no change to its words.
- **Waits for a person:** a new way, and a proposed change to a way's steps. They wait on the Ways tab of the computer
  that learned them, in the same list the training ends in ("New", "Already in the brain, seen again", and now
  "Proposed changes", each showing the steps as they are and as proposed). Nothing is shared with colleagues before
  someone there ticked it.
- **The look can change words.** Every waiting way opens in the same form as Change, so one wrong value does not cost
  the whole route. Only what stands between backticks is checked by Shellie; a real name in plain words is what this
  look is for, and the list says so.
- A way left unticked is gone; the task is not read again. A later task may bring the same scenario back. "Never
  again" is not remembered in this release **(call)**.
- The tab's badge counts what waits. Finish says "2 ways wait for your look" where it reports what it learned.

This replaces "after the training the loop runs by itself" for new ways. The counting still runs by itself.

## Giving ways to an agent

- The **three** ways that fit the work best are given in full: when, every step with its needs, and how it ends well
  **(call: 3; it was 8 one-liners)**. Up to five more are named in one line each, with their page, for the agent to open
  when it finds it is in that scenario.
- Which fit is decided as now (pinned first, then worth trying; ranked on the words of the work), with the steps'
  words counting too.
- The words above them say: this is how this kind of work went well here; walk the steps in order unless the person you
  work for says otherwise, and say which step you left out and why.
- **Bots.** A step that reaches another system is given to a bot marked "not yours to do": the bot goes on without it
  and names it under what it could not check. That holds until the lock of release 4. A person's own agent gets every
  step.
- Hidden characters are taken out of everything given, as now.

## The Ways tab

- A card shows the when as its heading, the steps as a numbered list with each step's needs in smaller words under
  it, then "Ends well when …" and "Seen in N tasks". A step that reaches another system carries a small mark with a
  help tip.
- **Change** opens the way as a form: when, then one row per step (what to do, what it needs, a tick "reaches another
  system"), with add, remove, move up and move down, then ends well when.
- The review list shows every way with its steps, so a person sees what they tick.

## What this does to what is built

Nothing was released, so there is nothing to migrate: no brain holds a one-line way. Skills stay at version 23.

- The model, the skill's text, the check of the answer, and how a page is written and read.
- The digest gets line numbers.
- Finish stages new ways and proposed changes for a look.
- What agents and bots are given.
- The cards, the Change form and the review list.
- The real run and the change note.

The session reading, the placing of sessions, the queue, the guard, the merge rule and the training's survey stay.

## Constraints

- As in the first design: only the owner's Claude subscription for checks; no real transcripts in tests; session text
  never in logs, telemetry, commits or pull requests; plain words on screen.
- A brain's own page named `way-*.md` that is not a way stays untouched.
- Windows is the release target; nothing here may depend on the shell.

## How we know it works

- A real run on a made-up session that walks four steps, two of them with a command: the way comes back with those
  steps in order, the commands in the needs with placeholders for the made-up ids, and no typed sentence in it.
- The same run with a step the agent only talked about: that step is not in the way.
- A task whose brief shows a way in full, and a bot's `ways.md` where the outside step is marked.
- Tests for each check above with made-up digests.

## Not checked

- Whether real sessions give good scenarios: the owner's real sessions are on another computer. The training's look is
  where that shows first.
- Anything on Windows.

## Left to the builder

- How steps and the "reaches another system" mark are written in the page's text.
- How a proposed change is kept while it waits, and how the review list shows old against new.
- The exact matching of a backticked fragment against a line.
