# Task list motion (edge light)

Approved by the owner on 2026-12-01 in conversation (mockups: https://claude.ai/artifact/7mffgpc3ELo81pQwaTe4iZ, option B).

## Why

The owner wants to see at a glance, in the left task list, which tasks are busy, which wait for them and which an agent just finished, with something "visually soothing and appropriate". Today the list shows only waiting (an amber dot); an agent at work shows nothing, and the agent-finished dot was dropped in the calm sidebar (PR #346).

## Goals, non-goals, anti-goals

- Goal: one thin line by a task row's left edge (in the gutter, 6 px in, so it never reads as the current row's accent bar at the edge) says busy, waiting, done or broken, with slow, soft motion.
- Non-goal: the terminal tabs inside a task, Home, Project pages (they keep `taskMark` as it is).
- Anti-goal: anything that moves a row, changes its size, flashes, or nags forever. This relaxes the calm-sidebar rule "nothing moves on a timer" only for this one line, at the owner's request.

## Approaches considered

- A: breathing dots in the existing right-hand mark.
- **B: edge light (picked by the owner)**: a 2 px line at the row's left edge.
- C: row glow, the whole row background moves.

## Design

Line states, first that applies:

| State | When | Look |
|---|---|---|
| broken | worktree missing, setup failed | red, still |
| waits | an agent is blocked, or a PR has trouble (the existing `waits` signal) | amber, breathes (opacity 0.35 to 1, 3 s) for 5 minutes, then stays still |
| done | an agent finished its turn and the developer has not looked at that tab (an attention entry with reason `done`, so only while "Notify when an agent finishes" is on, as for the tab dot) | blue (`--link`), draws in once (1.2 s), then still |
| busy | an agent tab's last state is `working`, or the task is setting up or finishing | a soft light glides slowly along a faint line (2.6 s, alternating) |

- The right-hand mark stays only where clicking it does something: the green merged check (opens Finish) and the amber dot of a PR's trouble (opens the PR). Red, agent-amber and busy dots leave the right side. Current-row Finish/Discard icons are unchanged.
- The collapsed rail gets the same line at the left of each task; its red/amber/accent dots go, the merged check stays.
- Tooltip text keeps saying what the state is (busy gets "Claude Code is working" style label; done "… finished").
- `prefers-reduced-motion: reduce`: lines show, nothing moves.
- The 5-minute stop is CSS (`animation-iteration-count`), not a timer.

## How it is built

- Main: TabActivity already gets every agent state report. A new broadcast `activity:working` carries the ids of terminals whose last state is `working` (on change only), with `activity:working:get` for the first load; the renderer store keeps the set.
- Renderer: a pure `rowEdge(task, signal, entries, working)` beside `taskMark` decides the line; `TaskNav` renders it on `Row` and `RailRow`; CSS in `shell.css`.

## Left to the builder

Exact tooltip wording for busy and done; test layout.
