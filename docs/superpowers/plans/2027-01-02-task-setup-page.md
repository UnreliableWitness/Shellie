# Task setup page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** the task setup page shows four cards (Code, Work item, Brain, Agents) instead of a summary, a list and a log.

**Architecture:** a pure function turns the setup's steps, the recorded summary and the task into cards and a top line; one component draws them; `SetupScreen` keeps its events, retry and cancel. Nothing in the main process changes.

**Tech Stack:** React, TypeScript, Vitest, CSS from `tokens.css`.

**Spec:** `docs/superpowers/specs/2027-01-02-task-setup-page-design.md`

## Global Constraints

- Colours, corners and fonts from tokens only; no styles per look.
- Words from `docs/words.md`; "repository", never "repo", on screen.
- No `max-width` on the page body.
- The step's own error is shown; no guessed cause.

## Review Focus

- A step's error of many lines: the top line stays short, the whole text is in the log.
- A retry: the red line and the alert go as soon as a step runs again.
- A person who closed the fold: it still opens when the setup fails later.
- A task with a work item that setup does not touch: the card does not claim it is done.
- A warning in the middle of a card that is not finished: its text shows at once.

### Task 1: what the cards say

**Files:** create `src/renderer/setupCards.ts`, test `src/renderer/setupCards.test.ts`.

**Produces:**
- `setupCards(task: TaskView, steps: SetupState['steps']): SetupCard[]`
- `setupLine(task: TaskView, steps: SetupState['steps'], failed: boolean): { text: string; reason: string | null }`
- `SetupCard = { id: 'code' | 'item' | 'brain' | 'agents'; title: string; thing: Thing; state: CardState | null; facts: { label: string; text: string; mono?: boolean }[]; warnings: string[] }`
- `CardState = 'failed' | 'busy' | 'look' | 'ready' | 'started' | 'next' | 'waits'`
- The step kinds map through a `Record<SetupStepDef['kind'], CardId>`, so a new kind without a card does not compile.

- [ ] Tests first, one per row of the spec's tables and special cases; run, see them fail, implement, see them pass, commit.

### Task 2: the page

**Files:** create `src/renderer/components/setup/SetupCards.tsx` and `SetupOutput.tsx` (the steps and the log of the fold); modify `SetupScreen.tsx`, `SetupScreen.test.tsx`, `ThingTile.tsx` (size 40), `styles/screens.css`; remove `collapsible` from `TaskSummaryCard` (nothing else uses it) with its styles.

- [ ] Tests first: cards with their states; the fold closed while busy, open on a failure, open again on a later failure after a person closed it; Retry and Cancel only after a failure; the alert; reopening; after a restart; then implement, run the renderer tests of these files, commit.

### Task 3: seen and written down

**Files:** modify `docs/wiki/Tasks.md`, create `docs/changes/2027-01-02-task-setup-page.md`.

- [ ] Photograph busy, failed, warning and no-work-item in the looks, light and dark, at 1440×900 and 960×600; fix what is wrong.
- [ ] A real task in the dev app: one that works, one with a failing fetch.
- [ ] Docs, `node tools/wiki/check.mjs`, typecheck, lint, renderer tests; a fresh review of the whole branch; pull request.
