# Take over a build for a while, and hand it back

Date: 2026-12-27. Status: draft for the owner.

## Why

The owner, asked what happened the last time they wanted to step in: "It was taking the wrong way. I took over put it in
the right direction and hand it back." Stepping in is **steering**: a person corrects the course, and the bot still
builds, tests, reviews and prepares the pull request.

Today that is not possible:

- **Take over** ends the build for good (`taken-over`), marks the item `implementer-checked`, and counts as a bad end:
  the ways of working it was given score badly and the kind of work loses the right to open its own pull requests.
- **Stop** and **Go on** keep the build, but open no terminal in the bot's conversation. The bot is only told that it was
  cut off, and its rule is to leave changes it does not know alone and uncommitted.
- A build that is stuck or ready cannot be stopped; it can only be taken over, tried again or opened.

On the line (`CLAUDE.md`) this is step 2, work is a task, and it serves the dark factory: a small correction no longer
costs a whole build.

## Goals

1. A person takes a build over, works in the bot's own conversation, and hands it back with one press.
2. The bot goes on in that conversation, so it knows what was said, and it builds on what the person changed.
3. The new direction is written down where people and the reviewer read it.
4. A steered build is not counted as a failed one.
5. A build a person forgot to hand back is found.

**Not goals:** a box to tell the bot something without taking over (may follow; it needs the same "go on with what a
person said"). Handing a person's own task to the bot. Handing a build to a colleague or another computer. Learning a
way of working from a direction; it is kept, so dreaming can use it later.

**It has failed when** the bot undoes or works around what the person did, when the reviewer sends it back the old way,
or when a person has to explain the same thing twice.

## Approaches

- **A. Step in and hand back (chosen by the owner, 2026-12-27).** Take over pauses the bot and opens a terminal in its own
  conversation; Hand back closes that and the bot goes on in it. Costs: a paused build keeps others from being built.
- **B. Tell it, without taking over.** A text box; the bot stops, reads and goes on. Quickest, but no discussion and no
  trying something first.
- **C. Hand back with a note.** A fresh terminal, then a new session with a note and the changes. Drops the wrong
  thinking, but also what the bot had learned, and the person writes everything down.

## What a person sees

**Take over** is the same button in the same places. It now pauses the build. The bot's agent is stopped first, then the
terminal opens in its conversation, as today.

While a person has it, a bar stands above every tab of the task, so it is there beside the terminal, and the Bot tab says
the same:

```
You have #412 · 6 min    The bot waits. Nothing else is built on this computer.
                                            [Hand back]  [Keep it]
```

The second sentence is only there when it is so (see "The lane").

**Hand back** asks one thing, which may stay empty:

```
Hand #412 back to the Implementer?
It goes on in the same conversation, with what you said and changed there.
Anything else it should know?  [                                      ]
2 files are not committed. The bot takes them as part of its work.
                                            [Hand back]  [Cancel]
```

The note is for what the conversation does not have: work in another terminal, or after `/clear`. When the agent in the
tab is still working, the question says so, and handing back stops it.

**Keep it** is the take over of today: the build ends, the task is the person's. It asks first, and says what it means:
the bot is done with it, and it counts as taken over. While practising it also says what it costs from then on. For a build
that changes its open pull request it does what Take over does there today: the pull request stays as it was last pushed,
the bot leaves it alone, and the record goes by how the pull request ends. It is not counted as taken over, and the question
says so.

**After handing back** the Bot tab shows the direction, above the plan:

```
You steered it · 14:20, for 12 min
Use the exporter that is there instead of a new one. Leave the CSV columns as they are.
```

Other rules on screen:

- Let it go stays possible, with its question of today.
- Stop and Go on stay: a pause without a terminal. A stopped build can be taken over.
- Finish and Discard: Finish says "Hand it back or keep it first." Discard works as today.
- In the task list the task shows "You have it" and is not busy. "Open the terminal" on the Bot tab brings the tab back,
  or opens it again when it was closed.

## Which builds

| The build                                                      | Take over                                             | After Hand back                                     |
| -------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------- |
| is making its task (setup, tests before the change)            | for good, as today; the button says **Keep the task** |                                                     |
| looks for the cause, builds, checks, tidies up or is in review | for a while                                           | goes on                                             |
| waits, for whatever reason, after its task was made            | for a while                                           | goes on when that reason is gone                    |
| is stuck                                                       | for a while                                           | goes on; the item is taken again, as with Try again |
| is ready                                                       | for a while                                           | goes on; it is checked and reviewed again           |
| changes its open pull request after comments                   | for a while                                           | goes on; the comments still have to be answered     |
| has its pull requests open, or ended                           | no, as today                                          |                                                     |

Before the first round there is no conversation to steer, and the tests before the change must run on untouched code.

## What happens at Hand back

In this order; when one of the first three says no, the person still has the build and reads why.

1. **The task is in order.** Every worktree is there and on the task's branch, with no repository made inside it. Else:
   what is wrong, and that the person can put it right.
2. **The item is still the build's** (`isHeld`; for a stuck build `takeAgain`). Else: why not, and Keep it is what is left.
   When the tracker does not answer: try again in a while. A build that changes its open pull request holds no item any
   more, so `isHeld` always says no there: for that one every pull request must still be open instead. When one was merged
   or closed meanwhile, there is nothing to hand back, and Keep it is what is left.
3. **The lane is free**, for a build that did not hold it (stuck, ready). Else: "Another build is going on this computer.
   Hand it back when that is done."
4. The agent's tab is stopped and removed from the task. Two agents must never write in one conversation. Other
   terminals stay.
5. The build is saved as going on. The open round ends and three new rounds may follow, as after Try again. A review or a
   tidying up that was under way is not gone on with. Tidying up is not done a second time.
6. The bot goes on as soon as its conditions allow.

**When nothing happened** the build goes back to exactly what it was: ready, stuck, or going on at the step it was at,
with no new rounds and no call for a direction. Nothing happened when there is no note, the commits and files are those of
the take over, and nobody wrote in the bot's conversation since. When that cannot be told, something happened.

**First it writes down the direction.** The first call goes on in the conversation and asks for a short report and no
code: what the person decided, in at most three short lines (null when they decided nothing), and the plan from here. This
takes the place of what `Build.understanding` held. It is the step "Finding out what is going on" again, with its own
prompt and a limit of 10 minutes. A report that is refused twice or not there in time is no reason to stop: it builds.

**What it is told, there and in every later new session:**

- A person of the team stepped in. What they said and changed goes before the earlier plan, the approach and the
  criteria. The note, when there is one, word for word, as the person's own.
- What changed since they took over: the commits, and the files that are not committed. Those are part of the work now: it
  commits what belongs to it, does not undo them, and names in `leftAlone` only what clearly does not belong.

When the conversation is gone, a new session gets the full first prompt with the same words.

**The reviewer** gets the direction and the note, under the rule comments on a pull request have: where they differ from
what done means, the direction goes first, and that is no reason to call a criterion not met. The pull request's text
names the direction, so the team sees why it differs from the item.

## The lane

A build that held the lane keeps it while a person has it: half-done work must not wait behind another build. A build that
was stuck or ready did not hold it, and does not while a person has it.

**Forgotten builds.** After an hour in which neither the person nor the agent in the task did anything, Needs you says
"You still have #412", with "Nothing else is built until you hand it back or keep it" when that is so. Its button opens
the task. It is never handed back by itself.

Nothing the bot does by itself touches a build a person has: it does not go on, open pull requests, look at comments or
write on the item. A restart of Shellie changes nothing about it.

## Record, cost and hours

- **Record of a kind of work:** a steered build whose pull requests are merged ends `mixed`, as one where a change was
  asked. One closed without merging stays `bad`. So one in five may be steered while the kind still opens its own. The
  ways it was given get the same end.
- **Only Keep it is a take over**, but for a build that changes its open pull request (see above). Finishing the task of a build that was handed back and is ready counts as used, as today.
- **A build is steered** when the direction is not null, there is a note, or the code changed.
- **The line** (Overview, "where a person stepped in") counts steered builds beside take overs.
- **AI cost:** what the agent uses while a person has the build is that person's work in the task. It does not count under
  Bots or toward the bot's daily limit. `buildOfRecords` goes by session until the build ends, so it must skip those times.
- **Hours:** the same split. Person hours count as in any task; agent hours in those times are attended.
- **A practising build** stays practising. What the bot did, and all AI cost in its conversation, costs the customer nothing
  until it is used; billable is kept per conversation, so the steering in it cannot be told apart. The person's own hours,
  the agent hours of their tab, and any other conversation they begin count at once, as in every task: a person worked.
  The bar says so while the build practises. Keep it makes the rest count, as today. _Open: this is Claude's proposal, for
  the owner to decide._

## How it is kept

- `Build.state` gets no new value: an older Shellie could not read the build. A build that held the lane is `waiting` for
  `person`; a stuck or ready one keeps its state.
- A new optional field says that a person has it: since when, and where every branch was. A list keeps each time that is
  over: from, until, the direction, the note, whether code changed. Both are optional and `.catch(undefined)`.
- An older Shellie shows such a build as waiting for the person. That is good enough.

## Left to the builder

The names of fields and calls, the split in modules, and the exact words, as long as they keep to `docs/words.md`. "Hand
back" and "steered" go in that list. New telemetry (`docs/telemetry.md`) says that a build was taken, handed back or kept,
from which state and for how long, and never a word of the direction.

## How we know that it works

- Unit tests per row of "Which builds", and for each reason Hand back is refused.
- Crash tests: a quit while a person has it, and between stopping the tab and saving the build.
- With real agents (`realAgent.test.ts`), Claude Code and OpenCode: an interactive tab goes on in the bot's conversation,
  is told something, is closed, and the bot's next call knows it. **This comes first: the design rests on it, and it was
  never tried.** If one agent cannot do it, that agent gets the new session with the note.
- A real build on the test project, sent the wrong way on purpose, steered, handed back, and reviewed by the new direction.
- Windows: stopping the tab and going on in its folder.

## Claude's calls, for the owner to check

1. During setup, Take over is for good.
2. A stuck or ready build cannot be handed back while another build is going.
3. The reminder comes after an hour of nothing happening, and nothing is handed back by itself.
4. The direction goes before the criteria, also for the reviewer.
5. AI cost and hours while you have it count as your work, not the bot's.
6. A steered build counts as one with a change asked, also for the ways it was given.
7. The direction is named in the pull request.
8. Handed back without anything said or changed, the build is as if nobody took it over.
