# Fixes for the oddities found in the GitHub-projects walks

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix eleven bugs on `main` that the user tests of the GitHub-projects work found. None is part of that work. The owner said "Fix all" on 2026-12-17.

**Architecture:** Small, separate fixes, grouped by screen. Each fix finds the cause first, then gets a test that fails before the fix and passes after it.

**Tech Stack:** Electron, React, TypeScript, Vitest. The formatter is oxfmt.

**Spec:** none. The bug descriptions below are the requirement. Where a description leaves the right behaviour open, the task states the ruling.

## Global Constraints

- Works the same for Azure DevOps and GitHub projects: never word a fix as Azure DevOps only when the code serves both providers (use the provider-aware helpers that already exist).
- UI text: plain short sentences, no em-dashes.
- No change notes in CLAUDE.md. Task 6 writes `docs/changes/2026-12-17-walk-oddities.md`.
- Never print or commit a token.
- Checks: `npm run typecheck`, `npm run lint`, and the test files you touched (`npx vitest run <files>`). The full suite runs once at the end.
- Commit trailer:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.

## Review Focus

- A task whose work item is already Done, already in progress, or already assigned to me: the summary before start must not promise a move or an assignment that will not happen.
- A project with more sprint items than fit: every item must be reachable from the Project page.
- A task with only booked time and no measured time: it must show on the Cost page and on Week › Days, the same as in the CSV export.
- The same task's time total on the Usage tab and on Finish must be the same number with the same words.
- Settings at 960 by 600: no text runs under buttons.

---

### Task 1: Start says what it will do, and task.md has the new state

**Bugs:**
1. The setup summary before start always says "Move to Doing, assign to me", even for an item that is Done, already in progress, or already assigned to me (`src/shared/setupSummary.ts` around line 110). The real outcome only shows in the setup step.
2. `task.md` written at start shows the state from before the start change ("State: To Do"), because the item details are read before the update (`src/main/ipc/handlers.ts` around line 2512, the start handler).

**Expected:**
1. The summary names only the changes start will really make, from the same rules the start uses (`planStartUpdate` or whatever the start path calls). Already in progress: no move phrase. Already assigned to me: no assign phrase. Nothing to change: the phrase is left out entirely. Done items keep what the start rules do for them. It must say the target state name the start will use (the project's chosen state, "In Progress" on a GitHub board).
2. `task.md` shows the state after the start change when the change succeeded, and the old state when it failed or was not made.

- [ ] Find where the summary is built and what data it has. If the item's current state and assignee are not there, pass them in from the caller that already holds the item.
- [ ] Write failing tests for: already in progress, already assigned, both, Done, normal To Do, GitHub board item.
- [ ] Fix. Write a failing test for task.md content after a successful start change, then fix (reuse the update result, or apply the new state to the details before writing).
- [ ] Typecheck, lint, touched tests. Commit.

### Task 2: Finish pushes with the project token, and its time total matches Usage

**Bugs:**
1. Finish's plain "Push" button runs `git push` in a terminal without the project's token, so on Azure DevOps it fails with "could not read Username" (`src/renderer/.../FinishScreen.tsx` around line 912). The push that goes with a pull request uses the token and works.
2. For the same task the Usage tab says "4h you + agents" (3h 30m you, 30m agents alone) while Finish says "3h 30m measured · you + agents".

**Expected:**
1. Plain Push uses the same authenticated push path as the pull-request push (the main-process git call that adds the token header for the project's remote, Azure DevOps or GitHub). Its output and errors show the way the PR push shows them. If keeping a terminal is simpler, the terminal command must get the token without it appearing on screen, in shell history or in a file; prefer the main-process path.
2. Both screens use one function for "measured time" and the same words. Ruling: the total is you + agents including time the agents worked alone (the Usage tab's number), because that is what the task cost in time. Find which one is wrong and make both call the same shared helper.

- [ ] Find the PR push path and reuse it for plain Push. Test the IPC handler (token header used, no token in arguments that reach logs).
- [ ] Find both time computations; write a failing test that feeds the same sessions to both and expects the same total; make them share one helper.
- [ ] Typecheck, lint, touched tests. Commit.

### Task 3: Project page: bots, facts strip, sprint band

**Bugs:**
1. The Bots band gives every bot Triage's description (`BotsBand.tsx` around line 58).
2. Once the page overflows (for example with three bots), the facts strip collapses to 2 px. Cause: `.project-facts` in `src/renderer/styles/project.css` (lines 240-252) has `overflow: hidden` and shrinks inside the scrolling `.home-bands` (`src/renderer/styles/home.css:2`).
3. The Sprint band lists only items #1 to #5, so later items (8, 14 and their tasks on the test project) are not visible there.

**Expected:**
1. Each bot shows its own description.
2. The facts strip keeps its natural height (`flex-shrink: 0` or equivalent) at any content height.
3. Find why only five show. If it is a cap on purpose, keep the cap but add a "Show all N" (or "and N more") control that reveals the rest; if it is a bug (a wrong query, a slice, a filter), fix it so every sprint item shows.

- [ ] Write a failing test per bug where a test can see it (component test for 1 and 3; for 2 a CSS fix, checked by reading).
- [ ] Fix. Typecheck, lint, touched tests. Commit.

### Task 4: Booked-only time on the Cost page and Week › Days

**Bugs:**
1. On the Cost page, December grouped by Work item, the page shows item 8 with 1 task and leaves out item 11, which has only booked time. The CSV export has 8 with 2 tasks and includes 11.
2. On Week › Days the scale reads "0 h" at the top and "1" at the bottom (upside down or mislabelled), and booked-only tasks show nothing there (only measured time is drawn).

**Expected:**
1. The page's work-item grouping counts the same tasks and items as the CSV, booked-only ones included. Ideally both use one source.
2. The axis reads 0 at the bottom and the top value with its unit at the top, the same unit style on every tick. Booked-only time is drawn too, in the style the Week page already uses for booked time elsewhere (if there is none, a lighter or hatched bar), and the information icon text on that view says what is drawn.

- [ ] Find the page's grouping and the CSV's; write a failing test with a booked-only task; make them agree.
- [ ] Find the Days axis; failing test on the tick labels; fix. Then booked-only drawing with a test.
- [ ] Typecheck, lint, touched tests. Commit.

### Task 5: Settings: the long organization URL, and the default Claude Code tab

**Bugs:**
1. At 960 wide, in Settings › Projects, the organization URL runs under the "Add a project" / "Update token" buttons, because the long URL does not shrink.
2. The default terminals setting "Claude Code" re-ticks itself after the user turned it off, when Settings › Agents and terminals is opened or Get started's "This computer" step runs. Detection is meant to pre-tick the default terminals once (`agentsCheckedAt` in the onboarding setting).

**Expected:**
1. The URL shrinks and ellipsises (with the full URL in a title tooltip) and never overlaps the buttons.
2. Pre-ticking happens once per install; a user's choice is never overwritten afterwards. Find why the once-guard does not hold and fix it.

- [ ] CSS fix for 1 (`min-width: 0`, `overflow: hidden`, `text-overflow: ellipsis` on the URL's flex child).
- [ ] Failing test for 2: run detection twice with the tick turned off between; expect it to stay off. Fix.
- [ ] Typecheck, lint, touched tests. Commit.

### Task 6: Change note

- [ ] Write `docs/changes/2026-12-17-walk-oddities.md`: one short section per bug: what was wrong, the cause, the fix, the test. Plain short sentences. Commit.
