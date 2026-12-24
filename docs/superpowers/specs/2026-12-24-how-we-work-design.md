# How we work: the team's approach per type of task, in the brain

Date: 2026-12-24. Status: draft, waits for the owner's approval.

## Why

The owner, 2026-12-24: "I want the implementer to learn from the human sessions so that it knows how I would approach
problem solving for each type of task." Their example: "I would ground investigation in real data by querying an API
first."

The Implementer knows the project (the brain) and the code, but not how this team goes about a problem. What people
type to their agents shows exactly that, and it is lost when a task ends: lessons keep single facts ("this error, this
fix"), dreams propose rules. Neither says in which order the team works, or for which type of task.

## How it works

You work → Shellie learns → the bot works that way → people judge the pull request → Shellie learns.

1. **You work as you do now**, with an agent in a task.
2. **When you finish the task, Shellie looks back** at how you got there: what was looked at first, what had to be
   proven before going on, where you corrected the agent. It writes that down as one short note in the brain.
3. **The notes of one type of task become one page**, in a section of the brain called *How we work*. A step counts
   once two different tasks showed it.
4. **The Implementer finds the page for its item** when it checks whether the item is clear, bases its approach on it,
   and builds along its steps.
5. **It says what it did with each step**: followed, or not and why.
6. **What people think of the result teaches too**: comments on the pull request, a pull request that is not accepted,
   a build someone takes over, or a page someone changes.

A page, as an example (made up):

> **Bugs in data or an integration**
> *For: a value is wrong or missing, or another system answers differently than expected.*
>
> 1. Ask the API for the very item in the report and look at the real answer. *(4 tasks)*
> 2. Compare that with what the code expects, and only then name a cause. *(4 tasks)*
> 3. Turn the real answer into the failing test, with made-up names and numbers. *(2 tasks)*
>
> **Done when:** the same request gives the right value. *(3 tasks)*
>
> **Reviewers ask for:** a test for an empty answer too. *(2 pull requests)*
>
> **Seen once, not followed yet:** look at the last deployment first.

## Decided by the owner (2026-12-24)

- The knowledge lives in the brain.
- It is the team's way of working: everyone's sessions feed it, not only the owner's.
- The brain is first trained on all existing sessions of Claude Code and OpenCode.
- There is a feedback loop on tasks whose pull request was not accepted or got comments.
- When the bot reads real systems, it only ever reads, on every environment (release 3, below).

Everything else is Claude's call; the ones worth a look are marked **(call)**.

## Goals

- The bot's approach to an item is recognisably the team's, and a person can see where it came from.
- Nobody has to write anything down for it.
- A person's word always wins over what was learned.
- People's own agents get the same pages.

## Non-goals

- Learning how one person works, or comparing people. Pages and notes name nobody.
- Changing repository rules or skills. That stays with dreams.
- Learning from the bot's own sessions.
- The bot answering comments, or changing its pull request after them. It only learns from them here (open question
  below).

## Anti-goals

- A page that grows into a manual. A page holds at most 8 steps **(call)**.
- One odd day that becomes the team's rule.
- What someone typed in a session showing up in a shared brain.
- The bot claiming a step it did not do.

## Approaches

1. **Look back when a task is finished (chosen).** The session is complete, it is known which task it was, and Finish
   already does this for lessons. Costs one agent run per finished task.
2. **Overnight, in dreams.** Sees many sessions at once, but every step then waits for a review, and it stops for a
   project where nobody dreams.
3. **The bot reads old sessions itself, just before it builds.** Nothing to keep up, but dear every time, only on the
   computer where the sessions are, and nobody can see or correct what it took from them.

## Learning

### Looking back

- Finish gets a third brain option beside the task file and the lessons: **"Learn from how I worked"**. It is ticked
  by default, unlike the other two, because it only works when it happens without thinking about it **(call)**.
  Unticking it is remembered for that project on that computer.
- The run reads what the person typed, what the agent answered, and **which commands and tools ran, in order, one line
  each**. The digest for lessons leaves the last out; without it "asked the API first" cannot be seen. Stored secrets
  are masked before anything is read, and the output of commands stays out.
- It hands back: the type of task, what kind of work showed it, at most 6 steps, what counted as done, and what the
  person corrected.
- **Every step needs the person's own words** as proof: they asked for it, or corrected the agent towards it. Shellie
  checks that quote against the session, as dreams do, and drops the step when it is not there. The commands only show
  whether and when it was done: a step the agent took by itself is the agent's way and not the team's.
- For each step it says whether it is one the page already has, or a new one. So the counting itself needs no agent.
  Two people can add the same step at the same time; a later look back may say that two steps are one.
- A session with nothing to learn gives no note. That is a normal outcome.
- Sessions of the bot are left out, also when a person took the build over: then only what came after that counts.
- The note is a small file per task, under `sources/how-we-work/`, with the steps **in general words** and the work
  item. The quotes are checked on the person's own computer and stay there. Names and customers' data stay out of the
  steps, and the note passes the brain's secret check. Nobody has to approve it first: Finish shows what was learned,
  with Remove beside it **(call)**.
- **Only work that was accepted teaches a step.** With a pull request, the note counts once that is merged; without
  one, at Finish. A pull request that was not accepted teaches through its feedback (below). Discard teaches nothing.

### From notes to a page

- One page per type of task: `wiki/way-<type>.md` (see In the ontology).
- The page is made again from all notes of its type whenever one is added. So two people finishing at the same time on
  a shared brain cannot lose anything: the notes are separate files, and the page is made again after the sync.
- A step is followed once **two different tasks** showed it. Until then it stands under "Seen once, not followed yet".
- There is no fixed list of types. The look back picks a type that has a page or notes, and names a new one only when
  none fits; at most 10 types per brain **(call)**. A person can rename, merge or remove them.
- **What a person changed stays.** A step a person wrote or changed is marked as theirs and never rewritten; one they
  removed does not come back.
- **When the team differs** (two tasks for the one way, two for the other) the page keeps the step it had, and the
  brain's Settle view asks which one it is. The answer becomes a step set by a person. It makes no decision page, as
  other settled conflicts do.
- A step rests on its notes: removing a source from the brain takes its share away too.

### In the ontology

How the team works is part of the brain's graph, in a module of Shellie's own, `ontology/shellie-ways.yaml`:

```yaml
module: shellie-ways
version: 1
types:
  way:
    kind: page
    description: 'How the team goes about one type of task.'
    file: way-*
  step:
    kind: record
    description: 'One thing the team does, or asks for, in that type of task.'
    list: steps
    in: [way]
    fields:
      text: { required: true }
      part: { values: [approach, done, review] }
      status: { values: [followed, seen-once, removed] }
relations:
  shownBy: { from: [step], to: text, cardinality: many }
```

- `part` puts a step under the approach, "Done when" or "Reviewers ask for". `shownBy` names the notes, as paths:
  they are sources and not pages. A step a person set says so in its record.
- **Existing relations do the rest.** `about` ties a step to the page of what it uses (the component whose API is
  asked), and `livesInRepository` a page to a repository when that type of task goes differently there.
- That makes the pages reachable from both sides: work on a component also finds the steps about it, and a component
  page that is removed or renamed shows which steps need a look.
- Shellie writes these pages itself, from the notes. Like the project pages, no brain job changes them; a person does.
- A brain's own ontology can add to `way` with `extend:`, as to any type.

### Initial training

The brain does not start empty: it is first trained on **all existing sessions of Claude Code and OpenCode** on the
computer, also those from outside Shellie. It is part of release 1.

- **Started by a person**, from *How we work*: "Train on the sessions on this computer". Before it starts it says how
  many sessions there are per agent, from when, and about how much there is to read.
- **Only sessions of this brain's project.** A session belongs to it when its folder is, or was, a checkout or
  worktree of one of the project's repositories. When Shellie cannot tell, it does not read the session. It lists such
  folders with a count, and the person can say which project they belong to. One customer's sessions must never reach
  another customer's brain.
- **Only people's sessions.** Left out are Shellie's own runs (bots, brain jobs, dreams, pull request texts), other
  runs without a person, and sessions with fewer than three messages of a person **(call)**.
- **The sessions of one branch are one task**, so a long task in five sessions does not count five times.
- **Accepted or not:** a branch whose pull request was turned down teaches no steps. Of many old sessions nobody can
  tell any more. Those do count **(call)**: leaving them out would leave out most of what there is.
- **The same rules hold** as for a finished task: a step needs the person's own words, and counts once two tasks
  showed it.
- **It ends with one look by a person.** This is much at once, so the pages are shown first, with where each step came
  from. The person changes or removes what is wrong and adds the rest to the brain. After that, learning goes on by
  itself.
- It runs in the background, one task at a time, within the brain's budget. It goes on where it was after a restart
  and never reads the same session twice.
- **On a shared brain each colleague can do it** for the sessions on their own computer. It adds to the same pages.
- With release 2 it also reads the comments on the project's closed pull requests, once.

Claude Code deletes sessions after about 30 days unless its setting `cleanupPeriodDays` says otherwise. So what is
there is the last month for Claude Code, and more for OpenCode. Shellie says so before the start.

## Using

### The Implementer

- **Checking the item:** it gets the pages' names and what each is for, reads the one that fits, and names it in its
  result. Its approach follows the page's steps, translated to this item. No page fits: it works as it does today.
- **Building:** the page's followed steps are part of the build instructions, under "How this team works on this".
  Order of weight: the bot's own safety rules, what was agreed as done, the repository's instructions, then the page.
  A page can never allow what those forbid.
- **Reporting:** for every step it says followed (with what it did) or not, with the reason. A step it had no means
  for is "could not", never "followed". The reviewer gets the page and those answers. When an answer is not true it
  corrects the answer. A step not followed is a remark and never a reason for another round: what was agreed as done
  decides that. The one exception is feedback that came back a second time (below).
- **Showing:** the Bot tab and the pull request say it in one line, for example "Worked as *Bugs in data or an
  integration*: 3 of 4 steps, could not ask the API", with the steps behind it.
- The page is taken as it is when the build starts. A change made meanwhile counts from the next build.

### People's own agents

A task's brief already lists the brain pages closest to the work. The *How we work* pages are listed there too, each
with what it is for, with the line that the agent follows the one that fits unless the person says otherwise.

### The screen

*How we work* is a section in the brain, one card per type: what it is for, its steps, how many tasks showed each, and
which. Change, remove and ask work as on any page. An information icon says what the counts are made of. The step's
tasks are named by work item, not by person.

## Feedback

### Pull requests

This holds for the pull requests of every task, a person's and the bot's.

- **When:** once, when the pull request is closed, merged or not. By then it is clear which comments mattered. The
  computer that has the task looks, so it happens once.
- **Comments:** a comment teaches when the code was changed for it, or when the pull request was turned down over it.
  A question that was only answered, a remark the author talked out of, and praise do not. Comments by bots, Shellie's
  own reviewer too, never count: people's judgement is what the pages are for.
- **Not accepted:** closed without merging, or "changes asked" that was never settled. The reason comes from the
  comments. When there are none, Shellie asks the person of the task one optional question: "Why was it not
  accepted?", with "Not needed any more" as an answer that teaches nothing.
- **What it becomes:** a note like any other, in one of two places on the page. What should have been done differently
  on the way there is a step. What the result lacked goes under "Reviewers ask for", which the Implementer goes
  through before it hands back, and which its own reviewer checks.
- **What is about one piece of code only** ("this name is wrong") is no way of working and gives no note.

### Builds of the bot

- **Taking a build over:** at Finish, the look back reads what the person did from there on, with the bot's steps
  beside it.
- **Letting go of a build** asks one optional question, once: "What should it have done?" The person's answer is the
  proof.
- **Answers on the item** teach nothing here: they say what to build, not how.

### How much it weighs

- Feedback on the bot's own work, from a pull request, a take over or letting go, counts **as two tasks**: it is
  followed from the next build on **(call)**. It is the clearest sign there is, and waiting for a second time means
  making the same mistake again.
- Feedback on a person's pull request counts as one, like any session.
- **When the same feedback comes again** although the page already has it, learning has not helped. The page shows
  that at the step ("asked for again on #123"), and the bot's own reviewer treats it as something that must be fixed.

## Releases

1. **Learn and use**: the initial training, looking back, notes, pages, the section in the brain, people's own agents,
   the Implementer.
2. **Feedback**: pull requests that got comments or were not accepted, take over and let go.
3. **Read real data**: its own design. The owner decided: only ever read, on every environment. The bot has a full
   terminal with the person's own sign-ins, so nothing holds it to reading today. Until this release it is told that a
   step which reaches a real system is **"could not"**, unless the project has a command of its own for it. That is an
   instruction and not a lock, as it is now. The pages from release 1 will show which systems people really ask, which
   is what this design needs to know.

## Constraints

- Runs with the agent the brain uses (Claude Code or OpenCode), within the brain's budget. No other service.
- Works on Windows and macOS, for Azure DevOps and GitHub projects, alone or on a shared brain.
- It comes with new brain skills. As with every such update, a colleague on an older Shellie can read the shared
  brain, and its jobs wait there until that Shellie has updated itself.
- Session text is private: never in logs or telemetry. Telemetry gets counts only (notes, steps, followed, could not).

## How we know it works

After about ten builds with a page, beside builds without one: how many comments that led to a change a pull request
got, how many were not accepted or taken over, and how often the same feedback came again. That last number has to go
down, or the pages do not say what matters.

## Open question for the owner

Should the bot also **act** on comments on its own pull request: change the code, push, and answer? The Implementer's
design left that for "a later step". It is not part of this one; it would be a release of its own.

## Left to the builder

The exact fields of the module (how a person's step is marked among them), the exact form of a note, the words on
screen, how the page is made again after a sync, and how the run gets the sessions of both agents.
