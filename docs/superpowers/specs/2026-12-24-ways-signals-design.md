# Ways of working: more signals for the loop (design, 2026-12-24)

Follows [ways of working](2026-12-24-how-we-work-design.md) and [a way is a scenario with steps](2026-12-24-ways-as-scenarios-design.md). Built so far: releases 1, 2a and 2b (`docs/changes/2026-12-24-ways-*.md`).

## Intent

The owner, 2026-12-24: "Can we riddle the process with telemetry so that the feedback loop is even smarter?" and, asked whether cost and speed should count toward a proven way: "Yes cheap and fast". Of three approaches they chose **B**: cost and speed are part of "proven".

Today the loop sees two things about a way: which steps were followed, and how the pull request ended. It does not see what the work cost, how long it took, that a way was given and ignored, what a person thought of a proposal, or what happened after the merge. And we, as makers, cannot see where ways get lost between a session and a proven way.

## Goals

1. A way is **proven** only when its work is accepted **and** is not clearly dearer or slower than comparable work.
2. Among the ways that fit a task, the cheapest and fastest is given first.
3. The brain notices a way that is given and never followed.
4. What a person leaves out in the look teaches the next proposals.
5. Anonymous counts show us where ways get lost, from session to proven.

## Non-goals

- No per-person figures. Nothing here says how long a named person worked.
- No new screen. Figures go on the way's card and in the weekly look.
- No automatic change of a way's words. Everything with words still waits for a look.

## Anti-goals

- **A careful way pushed out for being careful.** A way with a test or a check against real data costs more. A person's pin always wins over the figures, and the card says why a way is costly so a person can decide.
- **Figures from three tasks deciding anything.** Cost and speed only count from 5 ended uses, against at least 5 comparable pieces of work.
- **A colleague's hours in the shared brain.** See "What is recorded".

## Approaches

- **A. Order only.** Cost and speed decide which proven way is given first, never the state. Safe with little data; an expensive way stays proven.
- **B. Part of "proven"** (chosen by the owner). Accepted but clearly dearer or slower is its own state and is pushed back. The brain actively drops slow ways; the risk is noise with few uses and punishing care, which the anti-goals above bound.
- **C. A now, B later through the weekly look.** Cost only ever proposes; a person ticks.

## How it works

### 1. What is recorded

A use file (`sources/way-uses/<work>-<computer>.json`) today exists only when a step was followed. From this design on it is written for **every finished piece of work that was given ways**, and gains:

- `given`: the pages of the ways the task was given **in full** (a way given only by name does not count; the agent saw just its `when`).
- `looked`: whether the session was looked back at. Without a look back (a session too short, a failed job) Shellie still writes the use when the work ends, with `looked: false` and no steps. Only in a looked-at use does a way in `given` with no steps count as **given and not followed**. When a person unticks "Learn from how I worked", no use is written at all (changed while building: the tick is their no).
- `size`: `s`, `m`, `l` or null, from the work item's `size-*` tag when the end is written.
- `cost`: `{ tokens, eur }` of the work, summed from the cost ledger for that work item on this computer (task agents and bot builds; brain jobs and dreams are not the work's).
- `days`: calendar days from the first session of the work to the merge of its last pull request, one decimal.
- `rounds`: how many times a change was asked and followed by a push (0 for a good end).

`cost`, `days`, `rounds` and `size` are written together with the end, by the computer that did the work, and like the end they are never changed. Work that was not accepted has its cost and no `days`. Work with no ledger records has no `cost` (unknown, never zero).

**Claude's call, for the owner to check:** speed is **calendar days to merge**, not hours worked. Hours worked per task are in Shellie (`TimeStore`) but a use file is shared with everyone on the brain and carries which computer did the work; hours there would be a colleague's time sheet. Days to merge is already visible on the pull request. Tokens and euros are the AI's, not the person's.

### 2. Comparable work

A use's figures are compared with **other ended uses in the same brain, of the same size and done by the same kind (a person or a bot), that were looked back at and did not follow this way**, of the last 180 days. Work without a size is compared with other work without a size. One piece of work counts once.

For a way with at least 5 ended uses that have figures:

- its **cost ratio** = the median `eur` of its uses ÷ the median `eur` of comparable work that did not follow it, per size, then the median over its uses' sizes;
- its **time ratio** = the same with `days`.

Each group (a size and a kind) needs at least 5 comparable pieces of work; a group with fewer is skipped, and with no group left the ratio is unknown and counts for nothing.

The way's own figures are those of its uses **since it last changed** and of the last 180 days. So a costly way recovers when a person changes it (its figures start again), when a person pins it, or when its dear work ages out.

### 3. States

- **proven**: 3 good ends (as today) **and** no known ratio above 1.5.
- **costly** (new): would be proven, but its cost ratio or time ratio is above 1.5 and at least three quarters of its uses were above similar work (added while building, against flipping). Shown as "Accepted, but dear" or "Accepted, but slow" with the figure in words ("costs about twice what similar work costs").
- **doubtful**, **pinned**, **removed**, **worth trying**: as today. Pinned goes before everything.
- A way that was in `given` for 5 ended pieces of work and followed in none gets the mark **never followed** on its card. It keeps its state; the weekly look is told.

### 4. What agents get

Order: pinned; proven, lowest cost ratio first (unknown ratio after known ones up to 1.0, before those above); worth trying; **costly last**. Still 3 in full and 5 by name, so a costly way is in practice given by name only or not at all when better ones fit. Doubtful and removed: to nobody, as today.

### 5. The weekly look

It is shown, per way, the two ratios in words, `rounds`, and "given to n, followed in k". It may then also propose:

- a **sharper `when`** for a way that is never followed (its `when` draws tasks it does not fit);
- **make one way of two**, keeping the cheaper, when two cover the same situation;
- nothing new in kind: both are today's proposals, and wait for a look.

### 6. The look teaches

When a person leaves a proposed way out, its `when` is kept on that computer (today only weekly proposals are remembered). The jobs that propose ways (Finish, review, training) are given the last 10 such lines as "a person did not want these" and told not to propose the like. Nothing of this goes into the brain: it is one person's taste on one computer.

### 7. Anonymous counts for us

Counts only, no way's words, page, work or name:

- per `ways` job: ways the answer held, dropped by each check (no backing line, copied words, limits, not a `when`), staged, seen again;
- per look: ticked, left out, words changed, by source (finish, training, review, weekly);
- per task setup: ways given in full, by name;
- per end: `end`, `by`, whether figures were known, the size, and the cost and time of the work rounded to a band (`<1`, `1-5`, `5-20`, `>20` euro; `<1`, `1-3`, `3-7`, `>7` days);
- per state change of a way: from which state to which.

`docs/telemetry.md` lists each.

### 8. After the merge (later, own check first)

A way whose work merges and then breaks `main` or is reverted is not proven. Nothing in Shellie knows this today: there is no revert detection, and failed builds are only listed newest per pipeline. This needs its own look at what both trackers can tell before it is designed. It is not part of the first build.

## Shared brains and older versions

- Skills version 26. A brain on 25 works as released.
- New fields in a use file are optional; the released version reads a use file without them and ignores a use with no ways followed.
- A use is written by the computer that did the work, so `cost` is that computer's ledger. Work done on two computers has two use files; figures are summed per work.

## Order of building

1. **Record**: `given`, `size`, `cost`, `days`, `rounds`; a use for every finished work that was given ways; the card shows the figures with an information tip.
2. **Judge**: ratios, the costly state, "never followed", the order of the offer, the weekly look's figures.
3. **Teach and count**: left-out lines to the jobs; the anonymous counts.
4. After the merge: own design.

## Left to the builder

- Where the size tag is fetched (the ends pass already asks the tracker).
- The wording of the figures on the card, in plain words, never a percentage.
- How the ledger is summed for one work item (no function does it today; `LedgerStore.values()` with organization, project and work item).

## Claude's calls, not yet the owner's

- Calendar days instead of hours worked (privacy on a shared brain).
- A bot's work is compared with bots' work and a person's with people's.
- A use is also written for work nobody looked back at, marked as such.
- Only ways given in full count as given.
- The thresholds: 5 uses, 5 comparables, ratio above 1.5, 180 days.
- Costly ways are given last, not withheld.
- Left-out lines stay on the computer.
- After-merge signals wait for their own design.
