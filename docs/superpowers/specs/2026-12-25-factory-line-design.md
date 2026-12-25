# The factory line

Date: 2026-12-25. Step 8, the last, of `docs/superpowers/plans/2026-12-25-one-story.md`. Status: approved
2026-12-25 ("Yes" to the three questions at the end: the line on top of the Overview, a record per kind of work, merging
stays with a person). Built in releases A to D.

## Why

The aim is a dark factory: the same line of work with fewer people on it (owner, 2026-12-25). Steps 1 to 7 gave the line
its parts: one brain, one list of what waits for a person, one way of dreaming, hours and euros for all unattended
work. Two things are missing. Nobody can see the line, so nobody can say where people still stand on it. And the
Implementer stops at a finished build, whatever its record.

## Goals

- One look says where the project's work is, what each stage took, and where a person stepped in.
- The Implementer starts from what the project learned, shows what proves its change works, and answers its reviewers.
- It gets more room where its work was accepted, and loses it where it was not. The figures decide, a person switches
  it on.

Non-goals: running without a developer's laptop (owner, 2026-12-23: laptops first); a view of colleagues' hours; work of
size L or high risk for the bot.

Anti-goals: a second board beside the sprint; a figure that looks like the team's when it is this computer's; room
that a bot gives itself.

## 1. The line, on the Overview

    From item to merged                                     last 30 days ⓘ

    To size   Sized   Being built   In review   Merged
       4        3          1            2          11

    #412 Wrong VAT on credit notes     In review    Implementer   1.4 h   € 2.10   you answered 1 question
    #405 Export per customer           In review    a person      3.2 h   € 4.80
    #398 Retry on time-out             Being built  Implementer   0.6 h   € 0.90   waits for you: setup failed  [Look]
    …
    Of 11 merged, the bot built 4. A person stepped in on 3 of those: 2 answers, 1 change asked.

(The figures are made up.) A press on a stage shows its items; without one the list holds what is on the line now.

**Where.** A band at the top of the Overview. It takes over "Recently finished", which is its last stage. The sprint band
stays: that is what was planned, this is how it flows.

**What each stage is read from.** Nothing new is kept.

| Stage | An item is here when | Known from |
| --- | --- | --- |
| To size | it is open, new enough for Triage, and has no size | the tracker, for everyone |
| Sized | it has a size and nobody started it | the tracker, for everyone |
| Being built | it has an open task here, or the Implementer's working tag | this computer; the tag for everyone |
| In review | its pull request is open | the tracker |
| Merged | its pull request was merged in the last 30 days | the tracker |

A project where Triage is off starts at "Being built"; the first two are left out instead of shown as 0.

**What it took.** Agent hours and AI cost per item, person hours beside them when they are known, never added together. The
detail of an item splits them: sizing, building, dreaming about it. They come from the cost ledger and the hours of
step 6, so they are the figures the export gives. They cover **what ran on this computer**, and the ⓘ says so. An item
built elsewhere shows no figure instead of 0.

**Where a person stepped in.** Counted for the Implementer's builds only, from what is kept today: a question answered,
Try again, a take over, a change asked in review. Opening the pull request is not counted while the bot may not do it.

**What waits** is the row of Needs you, with its button. The line makes no list of its own.

## 2. The Implementer starts from the ways

Release 3 of `2026-12-24-how-we-work-design.md`, as redrawn in `2026-12-24-ways-as-ideas-design.md`. Approved there; in
short:

- A step **Understand** before building: it investigates, names the cause and plans, with the ways as ideas. If it cannot find
  the cause it asks on the item, with what it saw.
- **Evidence:** what it ran and saw that proves the change works. It is on the Bot tab and in the pull request.
- The Bot tab shows the route it took, and which idea each part came from.
- **The test on the past:** for tasks people finished it writes only its approach, and Shellie compares that with what was
  done. It builds nothing and gives a number before anyone trusts it.

It works without trained ways, and gets better with them.

## 3. It opens its pull requests, by its record

**Now:** a build that is ready waits for a person to press "Open the pull request". The rule of 2026-12-22 is that this
changes for all work at once, after the owner has read five results.

**Proposed:** per kind of work, a kind being the item's type and size ("bug, S").

- A kind is **ready to go by itself** when the last five of its pull requests that ended were accepted, at least four of
  them without a change asked. Needs you then says so once, with the five to look at.
- A person switches it on, per kind. Nothing switches on by itself.
- One pull request closed without merging, or a build taken over, switches the kind off again, and Needs you says why.
- Setup commands, limits, a used-up budget and practising hold as they do today.

The record is already kept, and shared in the brain: how each piece of work ended, who did it, its size and how often a
change was asked (`sources/way-uses/`). The type of the item is the one thing to add.

**Comments on its pull request.** It reads them, fixes what is asked in the same task, checks and reviews again, pushes and
answers under the comment. Two rounds at most; then it says on the pull request that a person is needed. It follows
only comments of people who may push to the repository: on a public one anybody can write.

**Merging stays with a person**, whatever the record.

## 4. The lock for reading real systems

Not designed here. The builder runs in a terminal with the person's own sign-ins, so telling it to only read is a
request, not a lock. A real lock keeps the sign-ins out of its reach and lets Shellie make the calls, reading only.
What that takes on Windows and macOS has to be tried first. It gets a design of its own, after the other three. Until
then a way that reaches a real system stays "not yours to do" for the bot.

## Approaches

1. **See the line first, then give room by record** (recommended). The view costs little, needs nothing from the owner,
   and shows whether the later releases help.
2. The Implementer first, the view last. More automation sooner, but nobody sees what it does to the line.
3. A page of its own for the line, or stages on the sprint board. The first is one more place to look. On the second the
   stages would sit across the tracker's own columns, and projects without sprints would have none.

## Releases

| | What | Waits for |
| --- | --- | --- |
| A | the line on the Overview | question 1 |
| B | Understand, evidence, the route, the test on the past | nothing; the first training makes it better |
| C | its own pull requests by record, comments | question 2, and a record: five ended pull requests of one kind |
| D | the lock | its own design |

C can be built before there is a record; it stays switched off until there is one.

## Risks

- **Few items.** A record of five per kind can take weeks in a small team. Kinds are not joined to get there sooner.
- **Accepted is not the same as right.** A person who approves without reading makes a good record. The five are shown
  before the switch for that reason.
- **Calls to the tracker.** The Overview would ask for tags and pull requests each time. It uses what Home and the bots
  already fetched, and asks for the rest only while the page is open.

## How we know it works

- A: on the two test projects, one item walked through all five stages, on Azure DevOps and on GitHub. Its figures equal
  those of the export.
- B: the test on the past, before and after training.
- C: a made-up record switched on and off again in tests; then one real pull request opened by itself on each test project,
  with a comment answered.

## For the owner

1. **The line goes on top of the Overview** and takes over "Recently finished". Yes?
2. **A record per kind of work replaces "read five results first"**: five ended pull requests, four without a change asked,
   you switch it on, one bad end switches it off. Yes, or do you still want to read five first?
3. **Merging stays with a person.** Yes?

## As built, release A

- An item's figures have no part for dreaming: that cost is filed under the project, not under the item.
- An item the tracker says is started counts as being built, also without a task here.
- Open items count when they were made in the last 90 days.

## As built, release B

Built in parts: first Understand, evidence and the route; then tidying up as a pinned way; then the test on the past.

- Understand is a call of its own in the session that then builds. When it comes to nothing in 30 minutes, the build goes
  on without it.
- A bot is given at most one way that is worth trying. That holds for every bot, not only the Implementer.
- The route is the builder's own word, and the Bot tab says so.
- The test on the past is a card on the Implementer's page that a person starts. It takes the last five closed items with
  exactly one merged pull request that the bot had no part in, and a second call of the same model judges. It can be done
  again on the same items, to compare before and after training.
- Tidying up is the page `wiki/way-tidy-up-before-the-review.md` with `at: review`. As a rule in the brain it holds for
  the whole team, where the setting was for one computer.

## As built, release C

Built in parts: first opening pull requests by record, then answering comments.

- The record is in the brain (`sources/way-uses/`), so it is the team's. The switch is per computer: pull requests are made
  in that person's name.
- The end of every build is kept now, also of one that was given no ways of working.
- Whether a kind is on follows from the record each time it is asked. A bad end since the switch stops it.
- Builds that were ready before the switch stay for a person's press.
- Answering comments has a switch of its own, per computer, and does not wait for a record: a person opened that pull
  request, or let the bot do it. Only comments from after the switch count.
- The same build goes on and always comes back to "opened". Its item is not touched: it was done when the pull request opened.
- Who may push is asked of GitHub. Azure DevOps cannot be asked that with a token for code only, and lets people comment who
  can only read, so there it is who pushed to the repository in the last 90 days.
