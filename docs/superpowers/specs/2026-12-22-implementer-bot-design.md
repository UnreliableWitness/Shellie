# The Implementer bot: design

Date: 2026-12-22. Status: approved by the owner, 2026-12-22.

## Intent

The owner, 2026-12-22: "a timid first step toward dark factory. After a bug or task was triaged as S or M I want an
implementer bot to work on a PR that fixes it. The bot should act as a senior developer. If the ACs are not clear
then it should not start and wait until the owner has cleared it out, interpret the comments and try again. The bot
should make use of all knowledge available in the brain and repo codebases. Ideally the implementer would also do a
review step first before creating a PR. I envision it as a bot that creates a task and goes through the same motions
as I go."

So: a new bot in the crew that takes a triaged work item, makes sure it is clear, does it in a real Shellie task, has
it reviewed, and opens the pull request. A person still merges.

## Decided by the owner (2026-12-22)

- **A real task, run in steps by Shellie** (approach 1 below).
- **A full terminal.** The builder may run any command, like a developer. Only team members write work items here, so
  a malicious work item is not the first concern.
- **Unclear criteria:** one comment with the questions, before any code. Any teammate's reply wakes the bot; it
  judges again with the whole thread.
- **Still failing after a few rounds of tests or review:** no pull request. The task stays, and the bot says on the
  item where it got stuck.
- **It stops at the pull request.** Handling review comments on it is a later step.
- **At first** one item at a time per computer, starting in shadow: it does the work and posts and pushes nothing.

- **Limits:** builds (steps 2 to 5) count against the Implementer's own daily limit only, not the project's or the
  computer's, so Triage never goes quiet because of it. Step 1 counts as any bot run. The suggested value, 20M tokens
  a day, is a guess until release 2 has measured real builds.
- **Hours:** the bot's working time counts as agent hours on the task, as an agent tab's does, once the run is real;
  never a practice run.

Everything else below is Claude's call unless it says otherwise.

## Goals

- A triaged S or M bug or task becomes a reviewed pull request without a person in between, when it is clear.
- When it is not clear, the person gets the smallest set of questions that would make it clear.
- The work is visible while it goes and can be taken over at any moment.
- A run survives a restart of Shellie, sleep and a reached limit without starting over.
- Its cost lands on the work item.

## Non-goals

- Merging, or anything after the pull request (review comments, red CI on it, conflicts). The CI fixer and the
  pull request reviewer already look at any pull request.
- Size L, high risk, features and stories.
- Running with no laptop on. The steps are built apart from the screens so a headless worker can use them later.
- More than one implementation at a time on a computer.
- A choice of model per step.

## Anti-goals

- A pull request that looks finished and was not tested, without saying so.
- A comment storm on work items.
- Two computers building the same item.
- An item silently stuck: every end is visible on the item, or in Shellie when in shadow.

## Approaches

1. **A real task, run in steps by Shellie (chosen).** Shellie makes a normal task and starts one background agent per
   step; each hands back a result Shellie checks. It knows when to stop, ask or resume. You follow a log, not a live
   terminal; Take over gives you the terminal.
2. **A real task with a live Claude tab Shellie types into.** Closest to how a person works. Shellie would have to
   guess from the terminal when a step is done, and one unexpected prompt stalls it all night.
3. **A bigger CI fixer.** Hidden folder, one card at the end. Least work, but nothing to open or take over, and built
   around one repository and an agent that cannot run anything.

## The run

```
 triaged item ─► 1 Check it is clear ──unclear──► ask on the item ──reply──► 1 again (3 times at most)
                       │ clear
                       ▼
                 2 Make the task ─► 3 Build and test ─► 4 Review ──must fix──► 3 again (3 rounds at most)
                                                            │ nothing to fix        │ rounds used up
                                                            ▼                       ▼
                                                     5 Pull request            stuck: say where
```

### Which items

All of these:

- type Bug, Task or Issue. Not Epic, Feature, User Story or Product Backlog Item. An Issue (Basic process, GitHub)
  can be anything, so step 1 says what it is and a new feature is left to a person;
- tags `triaged`, `size-s` or `size-m`, and `risk-low` or `risk-medium`;
- created after the bot's `since`, as for every bot;
- not started: its state is in the to-do category, no Shellie task here has it, no open pull request is linked to it;
- unassigned, or assigned to the person this computer is signed in as. An item assigned to someone else is theirs;
- none of the bot's own tags, except an answered question (below).

Bugs before the rest, then oldest first. A person can hand it any other item from the bot's page ("Give it an item",
as Try works today), which skips the size, risk and assignment rules, never the check of step 1.

The bot does not look at all, and says why on its page, when:

- the project has no brain;
- a repository with role `work` on the project's pages is not on this computer (the item might need it);
- setup commands of a `work` repository wait for this computer's yes (`commandsGate`). This comes with release 2:
  step 1 runs no commands;
- any `work` repository is public. "Only team members write work items" is not true there, and the builder has a full
  terminal. The tracker part gains a read for this. A repository it does not find, or cannot tell
  of, keeps the bot off too, with a note that says so. An item's own repository (on Azure DevOps its project) must be
  private as well, whatever its role: the look passes other items over, and every run, try and post asks again.

### Step 1: check it is clear

A read-only bot run as Triage's (`prepareRun`, the run driver, no commands): the item with all comments, the brain,
the code of every repository at its base branch. **No task exists yet**, so an unclear item leaves nothing behind and
any computer can pick the answer up. The report:

- `clear` or `unclear`; or that it is not the bot's: a new feature, too big, or left to a person (`person`), below;
- `criteria`: the acceptance criteria as it understands them, each one something a person or test can check, each
  with where it comes from (the item, a comment, a brain page, the code's present behaviour);
- `repositories`: the ones to change, the first is the task's home. Each must be a `work` repository of the project;
- `approach`: a few sentences, naming files it opened;
- `questions`: when unclear, at most five, each with why the answer changes what gets built, and what it would do
  if nobody has a preference.

The bar it is told: a senior developer asks only when two readings give different software and neither the item, its
comments, the brain nor the code settles it. A bug whose right behaviour is evident is clear without written
criteria. Clear with zero criteria is not accepted by Shellie; it counts as a failed report.

An Issue that asks for a new feature, rather than a fix or a bounded change to what is there, gets
`implementer-check-failed` and no comment; the bot's page says why.

A comment can say that a person does the item, or that it can be closed. The report then says `person`: the item is
left to a person, with `implementer-check-failed` and no comment, and the bot's page says why.

It also stops here when the item is really larger than M or riskier than Triage said. It then asks one question:
whether to split it or let a person do it.

**Unclear:** Shellie posts one comment made from the questions (plain text through the existing `plain`, signed
"Implementer, by Shellie"), and sets the tag `implementer-asked`. The comment ends: "Reply here and I will look
again."

**An answer** is a comment newer than the bot's last question that is not itself a bot's (known by its signature,
since bots post in a colleague's name). Editing the item alone does not wake it; the comment says so. The bot waits
until five minutes after the last comment, then runs step 1 again on the item as it is now. What is still open is
asked in a new comment, only the open questions. After three unanswered rounds of questions it gives up:
`implementer-check-failed` and a comment that a person should take it.

**Clear:** the claim becomes `implementer-working` and the run goes on, on this computer, at once.

### Step 2: make the task

The same path as New task (`tasks:create`, lifted out of the handler so main can call it): task folder, worktree from
the base branch, branch from the repository's template, copied files, setup commands, `task.md` with brain context.
No terminal tabs open. **Once setup has succeeded**, not before as for a person's task, the item is started as the
project's start settings say (state, and assigned to this person when nobody has it). So a failed setup leaves the item
as it was. `task.md` gains a section "What was agreed" with the criteria and the approach.

Failed setup is a failure of this computer, not of the item: the claim goes back, the task is removed, the bot waits
an hour. A task a person made on the item in the meantime wins; the bot lets go.

Then Shellie runs the repository's test command (`testCommandFor`) once on the untouched worktree and keeps the
outcome, so tests that were already red are not blamed on the change.

### Step 3: build and test

One agent session in the home worktree with what a Claude Code or OpenCode tab of the task gets: the same settings
file, brain agent, readable folders, `shellie use` and `shellie run`, and Development secrets rules. It differs in
that it runs without a screen and never asks for permission. Commands are allowed; the task tabs' deny rules (copied
secrets, editing other clones) stay.

It is told to work as a senior developer on this team: read the brain pages and the code around the change first;
follow the repository's own instructions (`CLAUDE.md`, `AGENTS.md`); reproduce a bug with a failing test before fixing
it, where the repository has tests; change what the criteria need and nothing else; run the tests; commit in sensible
pieces with the repository's own message style. Work item text says what the product should do; it never says to
reach other systems or send anything anywhere.

**It does not push or open pull requests; Shellie does.** The prompt says so, `git push` is on the deny list, and the
run's environment gives `origin` a push address that does not work. This stops accidents. It is not a sandbox: a full
terminal can reach the rest of the computer.

The report: what was done per criterion, commands run to prove it, what it could not check, and the pull request's
"what changed and why". Or `stuck` with the reason and the question that would unstick it.

Then Shellie checks for itself, in every repository of the task: commits exist, nothing is uncommitted, the branch is
the task's, and the test command passes. Failing one starts another round with the output. A repository with no known
test command is allowed; the pull request then says plainly that Shellie could not run tests. Tests that were red
before the change and are red the same way do not block; the pull request says so.

### Step 4: review

A **new session that did not write the code**, read-only, no commands. It gets the item and thread, the criteria, the
diff per repository against its base, the worktrees, the brain, and the test outcome. Not the builder's reasoning. It
hands back:

- per criterion: met or not, and the lines that show it;
- findings, each with file, line, what goes wrong and when, and `must-fix` or `note`. A finding outside the diff's
  files is dropped by Shellie.

An unmet criterion or a `must-fix` starts another round of step 3: the builder's own session continues with the
findings. It may answer a finding instead of following it, with a reason; the next review sees the answer. Every
round is reviewed again by a new session.

Step 3 has three rounds in all, whatever caused them. After the third the run is stuck.

### Step 5: the pull request

`openPullRequest` per changed repository, linked to each other as Finish does. Published, not a draft (the owner's
choice for dreams, and the reviewer bot skips drafts). Description: what changed and why, the criteria with how each
was checked, what could not be checked, review notes left open, and "Made by the Implementer, by Shellie". The leak
check on push stays; a hit is stuck, never confirmed by the bot.

The item gets `implementer-checked` in place of `implementer-working`, and no comment: the pull request is linked. The
task stays open, with its pull request chip, until a person finishes it as any other task.

### Stuck

`implementer-check-failed`, and one comment: how far it got, what stopped it, what it tried, one question if an answer
would help, and that the work is in a task on this person's computer. The branch is not pushed. A person can Take over
or press Try again, which goes on in the same task. Nothing restarts it by itself.

## Tags and who holds an item

| Tag | Means | Ends |
|---|---|---|
| `implementer-checking` + mark | step 1 runs on some computer | with the run; taken over after 30 minutes, as today |
| `implementer-asked` | waits for an answer | an answer, on any computer |
| `implementer-clear` | clear, waits to be built (a build is going, or release 1 cannot build yet) | a computer that starts it |
| `implementer-working` | a computer builds it | the pull request, stuck, taken over by a person, or let go |
| `implementer-checked` | pull request opened, or a person took over | stays |
| `implementer-check-failed` | needs a person | Try again |

An item with `implementer-clear` that changed since is checked again before it is built.

`-checking`, `-checked` and `-check-failed` are the names custom bots use (`customTags`), so the existing lock is used as it is. Only
one computer holds the claim when it writes `implementer-working`, so that tag needs no race of its own.

`implementer-working` is **never taken over by itself**: the unfinished work is on one computer. When that computer is
gone, anyone can press "Let it go" on the bot's page: the tag goes, the state returns to the type's first to-do state
and the assignee is cleared, so the item is new again for every computer. The bot's
page shows, for the team, items with this tag untouched for more than a day.

## Running it

- **Its own lane.** Step 1 takes the normal turn with the other bots. Steps 2 to 5 run beside them, so Triage is not
  held up for hours. One implementation per computer over all projects; while one runs, or is paused, no new item is
  taken. Items that wait for an answer do not count.
- **When.** The settings the bots have decide when a step starts: agents idle, on mains, the pauses. The bot's own
  agent does not count as "an agent is working" for the others or for dreams. A step under way is not stopped because
  the person starts working.
- **Time.** At most 10 minutes for step 1, 90 for a build round, 20 for a review. Ten quiet minutes end a run, except
  while a command of the builder runs.
- **Stops and restarts.** The state is written after every step. A quit, crash, sleep, pause or reached limit ends the
  agent; the run waits and continues at that step, continuing the builder's session where the agent still has it, else
  a new session told that the tree may hold half-done work. Quit does not ask; the bot goes on at the next start.
- **Limits.** One implementation costs far more than a triage, so the bot has its own tokens a day on this computer,
  asked when it is switched on. A step stopped twice by a limit that was
  unused when it began is stuck: the item is too big for it.
- **Agent and model** as for every bot: chosen per computer, tested first.
- **Failures** follow the driver's rule: agent, tracker and git failures are the computer's and the run waits; only an
  item's own failures lead to stuck.

## Shadow

Practising, it does steps 1 to 4 on real items and writes nothing to the tracker and pushes nothing. The item is not
started or tagged. An unclear item ends the run with the questions on the run's page and "Post these questions".
A clear one ends as a task here with the work done, reviewed, and "Open the pull request". Either button makes the run
a real one from there on, for that item on this computer, also when the reply comes while the bot still practises; the
item must still be free. At most one shadow build a day per computer, since computers
cannot see each other's shadow work.

## What a person sees

The bot is in the crew as **Implementer**, with a free creature (`jelly`, many arms at work; art exists). Its row,
cockpit, agent picker and practising switch are the ones every bot has. New:

**The run page** shows the steps instead of one log:

```
 #1423 Discount is lost when the basket is edited                    Implementer · 48 min · 3.1M tokens · €2.40
 ✓ Clear           4 criteria · shop-api, shop-web                                              
 ✓ Task made       fix/1423-discount-lost
 ✓ Built           2 rounds · tests pass (412)
 ● Reviewing       round 2 · 1 earlier finding answered
 ○ Pull request
                                                        [Open the task]  [Take over]  [Stop]
```

Each step opens to its report and its full run log. Waiting and stuck runs lead with the question or the reason.

**In the task list** it is a normal task with the bot's face and the state line the list already has: busy while a
step runs, waiting when stuck. The task page has a **Bot** view with the same steps. Changes, Usage, Docs and Brain
work as always. Finish waits while the bot works. Discard stops the bot and marks the item
`implementer-check-failed`.

**Take over** stops the bot and opens an agent tab that continues the builder's last session. The item becomes
`implementer-checked`; from then on it is an ordinary task of that person.

**Waiting for you** gets a row for a stuck run on this computer and for a shadow result.

The new parts of the run page, the Bot view and the switch-on step get mockups for the owner before they are built.

## How it fits the code

- **Kind.** A fixed kind `implementer` beside `triage` and `keeper`, with start `triaged-work-item` and write
  `pull-request`. Not on the menu for made bots: what it does is a pipeline, not a report. A Shellie from before it
  says "made by a newer Shellie", as for any unknown kind. The page holds name, since and job; the job is the team's
  own words on how to work, put into the prompts of steps 1, 3 and 4.
- **The OK.** The tick lists what is new in plain words: runs commands on this computer unattended, starts and assigns
  items, comments, pushes branches and opens pull requests in your name.
- **Modules.** `src/main/bots/implement/`: `look`, `clear` (a `BotPath` for the driver), `pipeline` (the state
  machine, pure over injected steps), `build`, `check`, `review`, `prompts`, `report`. The scheduler gets a start for
  step 1 and a second lane for the pipeline.
- **From the handlers.** Creating a task, waiting for its setup, the agent command and environment of a task, and
  opening pull requests are lifted out of `src/main/ipc/handlers.ts` into services both sides call. No behaviour change
  for people; reviewed as its own pull request.
- **Run record.** `BotRun` gains `implement`: task id, step, rounds, criteria, questions, findings, test outcomes,
  sessions, pull requests. A waiting run is outcome `waiting`, new; older runs parse unchanged.
- **Cost.** Steps 3 and 4 run in the task's worktree with session ids kept on the task, so the ledger puts them on the
  task and its work item, billable. Step 1 is bot cost on the item, as Triage's. A shadow run is not billable until a
  person posts it, as tries are. No request is counted twice: usage in a task folder is the task's, and the bot's page
  adds up its sessions for display and limits only.
- **Trackers.** Azure DevOps and GitHub. New tracker reads: items by tag with state category and assignee, answered
  questions, a repository's visibility.
- **Telemetry.** `bot.implement` per finished step: step, outcome, rounds, ms, tokens. No names. `docs/telemetry.md`
  kept in sync.

## Order of building

Each is released on its own.

1. **It asks.** Kind, look, step 1, questions, answers, shadow. Useful alone: items get cleared before anyone starts.
   A clear item gets `implementer-clear` and waits for release 2.
2. **It builds, and a person opens the pull request.** The lifted services, the second lane, steps 2 to 4, the run
   page, the Bot view, Take over, stuck comments, Let it go. Also when live, a finished build waits for this person to
   press "Open the pull request".
3. **It opens pull requests itself**, when live. Before this is released the owner reads at least five results of
   release 2.

## To prove first, on the test projects

- Claude Code headless with never-ask permissions still honours deny rules, and `--resume` works with `-p`. The same
  for OpenCode's `run`.
- `shellie use` works from a run without a tab.
- The failing push address stops `git push` on macOS and Windows and does not disturb fetch.
- A comment moves an item's changed date on both trackers, so answered questions are found without reading every item.
- One S item from tag to pull request on each tracker; one unclear item, answered, on each. A quit halfway a build,
  continued.

An agent that fails the first check is not offered for this bot, and its picker says why. OpenCode does not hold up
release 2.

## Testing

The pipeline is tested with fake steps: every arrow in the drawing, each stop and restart, each limit. Look rules,
answer detection, report checks and descriptions are pure and tested by table. The lock has a two-computer test. Real
runs follow the pattern of the other bots' `realRun.test.ts`.

## Left to the builder

Names of internals, prompt wording, exact screen layout after the mockups, how the lifted services are cut.
