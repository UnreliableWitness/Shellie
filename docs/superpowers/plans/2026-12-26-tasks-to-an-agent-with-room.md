# Tasks go to an agent with room: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** When today's share of the person's own agent is used, a new task starts on another agent that has room, and Shellie says so before the click, at the start and on the task.

**Architecture:** One pure rule, `agentsFor(room, ticked)` in `src/shared/roomToday.ts`, on what `agents:room` tells: which agents are here, which budget each is paid from and what that has left. Every start asks it; the answer is kept on the task as `setup.agentMoved`.

**Spec:** `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (sections 3 and 4; release 4 of its order).

## Global Constraints

- A budget never keeps a person from starting. With no room anywhere the task starts on the person's own agent, with a warning.
- An agent picked in the menu or ticked by hand in New task is never changed.
- Only to an agent that is on this computer, gets the task (`briefed`), has a budget with an amount, and was used here in the last 30 days: Shellie cannot see who is signed in, and does not open sign-in files.
- "Share tasks between agents" is off at first.
- If the question fails, the start goes on as before.

## Review Focus

- Several agents ticked in Settings: nothing moves while one of them has room.
- OpenCode paid from the same budget as the agent it would replace, from two budgets, or from none.
- Usage still being read at launch: nothing moves on a guess.
- A task file with `agentMoved` read by an older Shellie, and one with an agent this Shellie does not know.
- New task: a tick changed by hand stays when the budgets change meanwhile.

## Tasks

- [ ] 1. `roomToday.ts` with tests; `BudgetService.paidLately`; IPC `agents:room`; setting `shareTasks`.
- [ ] 2. `startTaskFor`, New task, `setup.agentMoved`.
- [ ] 3. Words: Start button, start menu, Sprint, Home, New task, the task's tab and Usage; the setting.
- [ ] 4. Docs, whole suite, a look at the screens, reviewer, pull request.
