# Ways of working: cost, speed and more signals for the loop (2026-12-24)

On top of [the brain improves its ways](2026-12-24-ways-improve.md). The loop now also sees what work cost and how long it took, that a way was given and not followed, and what a person left out in the look; and we, as makers, get anonymous counts of where ways get lost.

Design: `docs/superpowers/specs/2026-12-24-ways-signals-design.md`. Plan: `docs/superpowers/plans/2026-12-24-ways-5-signals.md`.

## Why

The owner, 2026-12-24: "Can we riddle the process with telemetry so that the feedback loop is even smarter?" and, on whether cost and speed should count toward a proven way: "Yes cheap and fast". Of three approaches they chose B: cost and speed are part of "proven". Until now a way was proven by three accepted pull requests, whatever the work cost.

## How it works

1. **A record for every finished piece of work that was given ways.** The use file (`sources/way-uses/`) was only written when a step was followed. It is now also written when none was, and gains: `given` (the ways given in full; a way given by name does not count), `looked` (whether the session was looked back at), and, written once together with the end: `size` (the work item's `size-*` tag), `cost` (`tokens` and `eur` from the cost ledger of the computer that did the work, for that work item; brain jobs, dreams and bots' own runs are not the work's), `days` (from the first session to the last merge) and `rounds` (how often a change was asked and followed by a push). No hours worked, no name. When a person unticks "Learn from how I worked", no record is written.
2. **Unknown stays unknown.** No ledger records, or any request without a price: the euro cost is unknown. Not merged: no days. A size that could not be read: asked again later.
3. **Uses of one piece of work from several computers are joined** (`onePerWork`): the ways of all, the cost added up, the end of the side that has one.
4. **Comparable work** (`wayFigures` in `src/shared/ways.ts`): each use of a way is set beside the median of other work of the same size, done by the same kind (a person or a bot), that was looked back at, did not follow the way, and ended in the last 180 days; a group needs 5 such pieces of work. The way's **cost ratio** and **time ratio** are the medians of its uses' ratios, known from 5 uses, counted since the way last changed.
5. **Costly** is a new state: the way would be proven (3 good ends), but its cost or time ratio is above 1.5 **and** at least three quarters of its uses were above similar work. Pinned, removed and doubtful go before it.
6. **What agents get**: pinned; proven, cheapest first; worth trying; a costly way last, as one worth trying. Doubtful and removed to nobody, as before. Nothing about cost is in the text an agent reads.
7. **The tab**: a group "Costly" ("Accepted, but dear", "Accepted, but slow" or both), a line in words on every way with a known figure ("Costs about twice what similar work costs. Takes about as long."), each with an information tip, never a number or a percentage. A way given in full to 5 looked-at pieces of work and followed in none reads "Given to 6 tasks, followed in none."
8. **The weekly look** is shown the same words, the review rounds and "given n, followed k". It is told that a way given and never followed has a `when` that draws work it does not fit, and that of two ways that do equally well the cheaper and faster stays. Costly alone is no reason to propose anything.
9. **The look teaches.** The `when` of a new way a person leaves out is kept on that computer (the newest 10). Finish, training and review jobs are given those lines as "a person did not want these", and a proposed way with the same `when` is dropped. The tab says how many there are and has "Propose them again". Accepting a way with the same `when` removes its line.
10. **Anonymous counts** (`docs/telemetry.md`): `brain.ways.job` (what an answer held and what each check dropped), `brain.ways.look` (ticked, left out, reworded per source), `brain.ways.given`, `brain.ways.state` (from which state to which), and on `brain.ways.end` the size and the cost and days as bands. Never a way's words, a page, a work, a title or an amount.

### Shared brains and older versions

- Skills go to **version 26**. A brain on 25 writes what the released version wrote.
- **Reading changed at every version:** when two computers followed different ways in one piece of work, both ways now count that work and its end. A way's state can change once at the update.
- The released app reads the new use files; it shows a costly way as proven. For work done on two computers it takes one computer's record whole, so a record without followed ways from the other can hide its own until it updates.

## Verified

- `npm test` on the final code: 16,875 passed, 60 skipped, 0 failed; `npm run typecheck` clean; `npm run lint` without errors.
- **A real model on the weekly look with figures** (`realWays.test.ts`, Haiku on the Claude subscription, made-up content), 3 runs, all five cases passed each time: shown four ways, one costly and one never followed, it proposed each time exactly one thing, a sharper `when` for the never-followed way, and nothing for the costly one (under 5 s, about 11,400 tokens in and 700 out).
- The fairness of the comparison was attacked by a reviewer with scripts: one task of 100 times the cost among five does not make a way costly; work nobody looked back at makes no way "never followed"; a pin wins; two computers' costs add up; a brain without sizes works. The same reviewer reproduced, and the fix closed: trivial un-looked work making a good way costly, and partly unpriced work getting a too low cost.
- The tab was looked at as screenshots in light and dark (the components on a made-up API, not the running app).
- Each task was reviewed by a separate agent, the whole branch once more at the end, and the fixes after that once.
- A `/simplify` pass at the end: an unknown price is stored as no value (`eur: null`) and no longer as 0 euro with tokens; the brain is read once per written end instead of twice; the ledger is grouped once per pass.

## Not verified

- The ends pass with a real tracker and a real cost ledger: figures were only computed from made-up records.
- The app itself, OpenCode, Windows by hand, two computers on one brain.
- How often ways really change between proven and costly: see the first known gap.

## Known gaps

- **A way can go back and forth between proven and costly.** A simulation with one use every three weeks and a wide spread in cost gave about two state changes a year for a way that costs what similar work costs; that was measured before comparables were limited to looked-at work and has not been measured again. A costly way is only given last, and `brain.ways.state` counts the real changes. The cure, if needed, is a remembered state (enter above 1.5, leave below 1.25).
- **Cost is frozen when the work ends.** A task that is reopened, or a second task on the same work, adds nothing.
- **Work without a work item has no cost and no size**; work nobody triaged is compared only with other work without a size.
- **Work on a subscription has no euro price in the ledger**, so its cost ratio is unknown; the time ratio still works.
- If the work item's tags cannot be read for 60 days, the work's end is not written at all.
- **Unticking "Learn from how I worked" does not cover a bot's build.** On a task a bot built, the build's own look back still runs when the task is finished and writes its record, whatever the tick says. A task reopened and finished ticked but without new sessions keeps an earlier no.
- A task that is never finished in Shellie leaves no record, even when its pull request merges.
- The 8 best-fitting ways are chosen first and the proven ones among them ordered by cost, so a cheap way that fits loosely can take a full place from a closer one.
- A way whose every step reaches another system can never be followed by a bot; five such builds mark it "never followed".
- A left-out line blocks the situation, not the steps: leaving a way out for poor steps also stops a better one for the same `when` until "Propose them again".
- The not-wanted lines are in the job's local Claude Code transcript, as the session digest is.
- What happens after the merge (a revert, a broken main) is not seen; it needs its own design.
