# Ways of working: the brain learns what works and improves itself

Date: 2026-12-24. Status: approved by the owner, 2026-12-24. Second version: the first described one way of working
per type of task; the owner asked for something generic.

## Why

The owner, 2026-12-24: "I want the implementer to learn from the human sessions so that it knows how I would approach
problem solving for each type of task." Their example: "I would ground investigation in real data by querying an API
first." And: "I especially want this generic because everybody may work a little different. The core idea is that the
brain learns successful ways and improves itself."

Today the brain knows the project, not how work on it goes well. What people type to their agents shows that, and it
is lost when a task ends.

## The idea

A **way** is one small habit: when it applies, and what to do.

> **When** another system answers differently than expected
> **Do** ask its API for the very item in the report, and look at the real answer before naming a cause.
> *Seen in 4 tasks · used 6 times, 5 of them accepted without changes*

The brain runs one loop, for every kind of work:

1. **Observe.** From people's sessions, and from what reviewers say, it writes down ways.
2. **Offer.** An agent that starts work gets the ways whose "when" fits that work, the best proven first.
3. **Measure.** When the work ends, each way that was used gets the outcome on its record.
4. **Improve.** Ways that keep working rise. Ways that do not help fade. A way that works in one situation and not in
   another gets a sharper "when". Doubles become one.

Nothing in this is about one bot, one type of task or one person. People may work differently: their ways stand side
by side, and the outcomes say which to offer first.

## Decided by the owner (2026-12-24)

- The knowledge lives in the brain, and is part of its ontology.
- Everyone's sessions feed it. It is generic: no fixed way per type of task, since people work differently.
- The brain learns **successful** ways and improves itself.
- It is first trained on all existing sessions of Claude Code and OpenCode.
- There is a feedback loop on tasks whose pull request was not accepted or got comments.
- When a bot reads real systems, it only ever reads, on every environment.
- Claude may change how the Implementer works and looks.

Everything else is Claude's call; the ones worth a look are marked **(call)**.

## Goals

- Work by agents and bots goes more like the work that went well before, and it shows where that came from.
- Nobody has to write anything down, and nobody has to agree on one way.
- The brain gets better without a person keeping it up, and a person can always overrule it.

## Non-goals

- One agreed way of working, or settling who is right.
- Judging people: no way and no record names a person.
- Changing repository rules or skills. That stays with dreams.

## Anti-goals

- A manual. A way is a few sentences; an agent gets at most 8 for one piece of work **(call)**.
- One odd day that becomes a habit of every agent.
- What someone typed in a session showing up in a shared brain.
- A way that looks proven because of three lucky tasks. Records are shown as counts, never as a percentage.
- An agent claiming a way it did not follow.

## Approaches

1. **Ways with a record, in a loop (chosen).** Small habits with their own "when", weighed by outcomes.
2. **One page per type of task** (the first version). Easier to read, but it needs a fixed list of types, one way per
   type, and people to settle differences. It cannot say which way works.
3. **No stored ways: agents read similar old sessions each time.** Nothing to keep up, but dear, only on the computer
   where the sessions are, and nothing improves.

## Observe

### Looking back at a task

- Finish gets a brain option, **"Learn from how I worked"**, ticked by default **(call)**; unticking is remembered per
  project and computer.
- The run reads what the person typed, what the agent answered, and which commands and tools ran, in order, one line
  each. Stored secrets are masked first; the output of commands stays out.
- It hands back at most 6 ways **(call)**. Each needs the person's own words as proof (they asked for it, or corrected
  the agent towards it); Shellie checks that quote against the session and drops the way when it is not there. The
  quote stays on the person's computer: the brain gets the way in general words, and the work item.
- For each it says whether the brain has that way already (then it is one more sighting) or it is new.
- A session with nothing to learn gives nothing.

### Initial training

All existing sessions of Claude Code and OpenCode on the computer, also from outside Shellie, started by a person from
the brain. Before it starts it says how many there are, per agent and from when.

- Only sessions of this brain's project: their folder is, or was, a checkout of one of its repositories. Sessions it
  cannot place are listed for the person to place, never read by guess.
- Only people's sessions, with three or more messages of a person; the sessions of one branch are one task.
- It ends with one look by a person at what was learned, before it goes into the brain. After that the loop runs by
  itself. On a shared brain every colleague can do it for their own computer.
- Claude Code deletes sessions after about 30 days unless `cleanupPeriodDays` says otherwise; Shellie says so.

### Reviewers

When a pull request closes, a comment that led to a change, or the reason it was not accepted, becomes a way too
("when adding a field to an answer, test the empty case"). Comments by bots never count.

## Offer

- Chosen by the work, not by a type: the way's "when" against the work item and what the agent finds, with the brain's
  ranking and the ontology's links (a way about a component is found by work on that component).
- **Proven** ways are given as how to work. **New** ones are marked "worth trying". A way a person **pinned** is
  always given where it fits; one a person removed never is.
- Two ways for the same situation that differ are both kept. The better record goes first. Nobody is asked to choose.
- Every agent gets them: a person's agent in a task (in its brief, to follow unless the person says otherwise), and
  every bot.
- When nothing fits, the agent works as it does today and says so.

## Measure

- **Used:** the agent says for each way it was given: followed (with what it ran and saw), not followed (why), or could
  not. Shellie checks "followed" against its own log of what the agent ran. For a person's task, the look back says
  which given ways were followed.
- **How it ended**, the same for a person's work and a bot's:
  - *good*: the pull request was merged and no change was asked for;
  - *mixed*: merged after changes were asked;
  - *bad*: not accepted, or, for a bot, a person had to take the work over.
  - Work without a pull request counts as a sighting, and says nothing about the outcome.
- So a bot's own work counts too. That is no bot teaching itself: people judged the result.
- This is a hint and not proof: a way gets the outcome of the whole piece of work, whatever caused it. That is why
  records are counts, and why a way needs several uses before it moves.

## Improve

A way's state follows its record **(call for the numbers)**:

| State    | When                                                             | What agents get        |
| -------- | ---------------------------------------------------------------- | ---------------------- |
| new      | seen once                                                        | nothing yet            |
| trying   | seen in 2 tasks, or once in a reviewer's comment on a bot's work | "worth trying"         |
| proven   | used 3 times with a good end                                     | "how to work"          |
| doubtful | the last 3 uses ended badly                                      | nothing, until it changes |
| pinned   | a person said so                                                 | always                 |

Once a week, with the brain's digest, a **reflect** run looks at all ways and their records:

- makes one of ways that say the same;
- sharpens a "when" where a way works in one situation and not in another (the old way stays as history);
- writes in the digest what changed: which ways became proven, which became doubtful, and which feedback came back
  although a way already covers it. That last list is the sign that learning does not help yet.

A person can change, pin or remove any way. What a person changed is never rewritten.

## In the ontology

A module of Shellie's own, `ontology/shellie-ways.yaml`:

```yaml
module: shellie-ways
version: 1
types:
  way:
    kind: page
    description: 'One habit that helps work go well: when it applies, and what to do.'
    file: way-*
relations:
  refines: { from: [way], to: [way], cardinality: one }
```

- A way is a small page, `wiki/way-<name>.md`, with `when`, its state, and what to do as its text.
- `refines` points from a sharper way to the one it came from. The existing `about` ties a way to what it uses (a
  component), and `livesInRepository` to a repository where it holds.
- Sightings and uses are small files under `sources/ways/`, one per piece of work, so colleagues on a shared brain
  never write the same file. The record is counted from them.
- Brain jobs other than reflect never change a way; a person can.

## The Implementer

(Redrawn 2026-12-24, see 2026-12-24-ways-as-ideas-design.md)

It becomes the first bot that works by the loop. Its fixed order (check, build, review) gets a step and a new look.

- **It starts from the ways.** They are the best ideas the project has, not its orders: when it sees a better route it
  takes that one. A pinned way is a rule, and binds it as it binds any agent.
- **A step "Understand" before building.** There it investigates, names the cause and plans, with the ways it was given
  as a start. When it cannot find the cause it asks on the item, with what it saw.
- **It reports its route:** which ideas it used, and where it went its own way and why. Of a pinned way it says which
  step it left out and why.
- **Evidence, not claims:** it shows what it ran and saw that proves the change works, whatever route it took.
- **It tries:** beside the proven ways it takes at most one "worth trying" per build **(call)**. Otherwise a new way
  never gets a record.
- **The Bot tab shows the route it took**, not Shellie's own steps: beside each part the idea it used, or that it is its
  own way:

```
#412 Wrong VAT on credit notes
✔ Understand   Asked the Orders API for the credit note → rate missing     proven · 5 of 6
✔ Cause        The mapper drops the rate when it is 0
● Build        Failing test from the real answer (made-up data)…            its own way
○ Prove        The same request gives the right value
```

- **Reading real systems needs a lock first.** The bot has a full terminal with the person's sign-ins, so nothing holds
  it to reading today. Until the lock is there, a way that reaches a real system is "could not" for the bot.
  **Changed by the owner on 2026-12-26:** the Implementer works by the ways as a person does, real systems included
  (`docs/changes/2026-12-26-implementer-works-by-the-ways.md`).
- **Test on the past:** for tasks people finished, the bot writes only its approach, and Shellie compares it with what
  the person did. It gives a number before anyone trusts it, and builds nothing.
- **Trust follows the record:** where the bot's pull requests keep ending good, it may open them itself for that kind
  of work. This replaces "read five results first" **(call, for the owner to confirm)**.
- **"Tidy up the change before the review" becomes a pinned way** (release 3), on where the setting was on. What stays
  under the hood, for any way that changes code after Shellie's check passed: the change is kept aside first, checked
  again, and taken back when it broke something or took too long. Until release 3 the setting works as it does.
- **It handles comments on its pull request:** fixes, answers, and the loop learns from them.

## Releases

1. **Observe and offer:** the initial training, looking back at Finish, ways in the brain and its ontology, given to
   people's agents and to the Implementer as it is today. The test on the past.
2. **Measure and improve:** outcomes from pull requests, records, states, the weekly reflect run, reviewers' comments.
3. **The Implementer by the loop:** Understand, evidence, trying, the new Bot tab.
4. **The lock for reading real systems.** Its own design.
5. **Comments on its pull request, and trust by record.**

Releases 1 and 2 are the loop the owner asked for. 3 to 5 make the Implementer use all of it.

## Constraints

- Runs with the agent the brain uses (Claude Code or OpenCode), within the brain's budget. No other service.
- Windows and macOS, Azure DevOps and GitHub, alone or on a shared brain.
- It comes with new brain skills: a colleague on an older Shellie can read the shared brain, and its jobs wait there
  until that Shellie has updated itself.
- Session text is private: never in logs or telemetry. Telemetry gets counts only.

## How we know it works

- Release 1: the test on the past, before and after training.
- From release 2: how work with proven ways ends beside work without, and how often the same feedback comes back.
  With a small team these are small numbers; they are shown as counts.

## Not checked again

A fresh reviewer read the first version. This second version was not read by one.

## Left to the builder

The exact form of a way's page and of the files under `sources/ways/`, the words on screen, how the record is counted
after a sync, and how the runs get the sessions of both agents.
