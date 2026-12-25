# One learning loop, called dreaming

Date: 2026-12-25. Step 4 of `docs/superpowers/plans/2026-12-25-one-story.md`. The owner approved the shape and the
name on 2026-12-25, and answered the three questions at the end the same day.

## Why

Point 3 of the story: every task teaches the brain. Today five features look back at work, each with its own start,
its own place to say yes and its own limit:

| Today | Reads | Starts | A person decides |
| --- | --- | --- | --- |
| Dreams, rules and skills | the sessions of a repository's tasks | the computer is idle, a merge, Dream now | on the dream's page, then a pull request |
| Dreams, brain updates | the same, with the merged code | the same | on the dream's page |
| "Save what this task taught" | the task's sessions | a tick at Finish | nowhere: the pages are written at once |
| "Learn from how I worked" | the task's sessions, later its pull request | a tick at Finish, training, the weekly look | on the Ways of working tab |
| Brain keeper (a bot) | closed work items, pull requests | an item closes | on the Bots page |

So one task's sessions can be read three times, Finish asks about learning twice, and the same habit can become a
repository rule, a lesson and a way with nothing comparing them.

## What a person sees after this

1. **At Finish, one tick: "Dream about this task".** On unless they switched it off, remembered per project. Under it
   one line: "Shellie looks back at the sessions and proposes what the brain should keep. You decide." "Capture
   task.md into the brain" stays beside it: it files a document and learns nothing.
2. **In the brain, one place: the Dreams tab.** It asks for one proposal at a time, as the Ways look does since
   2026-12-24: what it is, where it came from, what keeping it does; Keep it, Change the words first, Leave it out.
   Three kinds, each named in words:
   - **Something to know**: a page, a decision, a place where documents disagree.
   - **A way of working.**
   - **A rule for a repository**: a rule or skill file for its agents.
3. **Keeping does the right thing by itself.** What is for the brain goes into the brain at the end of the look. What
   is for a repository ends in a pull request, as today, or in a task for an agent.
4. **"Needs you" has one row per brain for it**: "5 things from dreaming to look at", in place of the rows for dreams,
   ways and the keeper's proposals. A keeper's question stays a row of its own: it asks for an answer, not a yes.
5. **Ways of working** stays a tab and lists the ways the brain has. Its look moves to Dreams.

The Dreams page outside the brain goes; its link opens the tab. Its journal ("what was dreamt, when, for how much")
moves under the look.

## One home for a habit

- A habit is a way of working, in the brain. It becomes a repository rule only when a person pinned the way and it is
  about that repository's code; then dreaming proposes the rule, with a link back to the way.
- Before a proposal is shown it is compared with what the brain, the repository's rule files and the open and
  left-out proposals already say. The same thing is dropped; nearly the same thing is shown as a change to what is
  there.
- Lessons stop being a kind. Existing lesson pages stay and are read as today; a new one is "something to know".

## Two releases

**A. One place and one tick. The engines stay.**
- One list of proposals over today's stores (the dream results, `ways.json`, the keeper's file), read by one module;
  each keeps its own way of being applied.
- The lessons job proposes instead of writing.
- The Dreams tab, the one Finish tick, the "Needs you" row; the Dreams page goes.
- Exact duplicates across the three kinds are dropped, by a check in code.

**B. One read.**
- One look back per finished task or build replaces the lessons job, the ways job and a dream's reading of that task.
  It reads the sessions once, with the merged code once there is some, and answers with all three kinds.
- Starts stay as they are: Finish, the idle computer, a merge, a closed item, a pull request's outcome, the weekly
  look. They add work to one queue.
- The comparison above, by the model, for what is nearly the same.
- What a build taught is read the same way, under today's rule: a bot's own route waits for an accepted pull request.

## What stays

- The Brain keeper and Wiki keeper are bots: they also see work done outside Shellie.
- Session text never goes into the brain. The rules on quotes and copied words stay as each kind has them now.
- Only merged code counts as true; a page that rests on a customer's document is never rewritten.
- A pinned way is a rule; every other way is an idea.
- A dream never touches the protected files (`DREAM_PROTECTED`).

## Risks

- **A longer look.** Proposals of five features come together. So: at most five open per task, the ones seen more
  than once first, and what is left out is not proposed again.
- **Release A moves four screens' approvals.** Results that are open at the update must still show; the stores do not
  change for that reason.
- **One prompt with three jobs may do each less well.** Release B is measured on made-up sessions against today's
  three jobs before it replaces them, and does not ship if it finds less.

## Decided by the owner (2026-12-25)

1. **The Dreams page goes and becomes a tab of the brain** ("yes"). A project without a brain then has no dreaming;
   one that dreams today without a brain keeps its open results and is asked to make a brain.
2. **Dreaming follows the brain's agent, model and daily limit from release B on** ("yes"), so its own setup and limit
   go. Today a dream can only run on OpenCode, whose permissions keep it inside its folders; the same lock has to be
   built for Claude Code first.
3. **Lessons no longer go into the brain without a yes** ("yes").

## Found while building release A (2026-12-25)

The Dreams tab is merged (PR #665). The lessons part of release A is not built, for a reason in the code:

- Finish writes the digest of the task's sessions into the brain's `sources/` for the lessons job, so a shared brain
  sends it to colleagues. Behind a tick that is on by default, that would share session text nobody chose to share,
  and it goes against "Session text never goes into the brain" above.
- So lessons cannot keep their engine and only gain a yes. They need what the ways job has: the digest in the prompt,
  no tools, a JSON answer, proposals kept on this computer. That is release B's one read.

Two ways on: a lessons job of its own now, replaced by the one read in release B; or the one read now, for lessons and
ways together, with rules following later. Until then the two ticks at Finish stay as they are: ways of working on,
lessons off.

**The owner's choice (2026-12-25): the one read now.** Built for lessons and ways of working; rules for a repository
follow. What was measured before it took their place is in `docs/changes/2026-12-25-one-read-of-a-task.md`.

## Release B, the second part (2026-12-25)

Dreaming takes its agent, model and daily limit from the brain, on Claude Code as well as OpenCode:
`docs/changes/2026-12-25-dreaming-follows-the-brain.md`. A new rule for a repository comes from a pinned way:
`docs/changes/2026-12-25-rules-from-pinned-ways.md`. That is the last part: step 4 is built.
