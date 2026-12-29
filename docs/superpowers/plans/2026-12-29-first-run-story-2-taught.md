# First run story, release 2: what a task taught, and two offers

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Tests first, red then green.

**Goal:** a finished task's page says what it taught the brain, and Home offers a brain and sharing it when they are of use.

**Architecture:** the look back of a task is the `ways` job. `WaysQueue` (`ways.json`) gets a small record per task: the ids of
what was found and what became of each, never words. Main turns that record, the queue and the jobs into one answer
(`brain:taught`); the window turns the answer into a line. The offers extend `offerNow`.

**Spec:** `docs/superpowers/specs/2026-12-28-first-run-story-design.md`, parts 2 and 3.

## Global Constraints

- Words of `docs/words.md`; a figure has its `HelpTip`; no AI runs that did not run before.
- No record, no line: tasks from before this show nothing.
- `docs/telemetry.md` in step; one change note; nothing in `CLAUDE.md`.

## Review Focus

- A way taken back later still counts as went in; one a person left out does not.
- Own routes held until the end of the work: later they go in, wait, or are gone.
- The daily limit, a budget or a missing sign-in holds the look back: the line says so, never "nothing new".
- Reopened and finished again: both looks add up; while the second runs the line says it is looking.
- Something Shellie is about to put in by itself never shows as waiting for an answer.
- Brains not loaded yet: no offer flashes. A brain that is archived is a brain: no "no brain yet".

### Task 1: the record

`src/main/brain/ways/WaysQueue.ts`, `src/main/brain/lessons/LessonStore.ts`.

- `taught: { brainId, taskId, found: { id, kind: 'way' | 'fact', state: 'open' | 'in' | 'gone' }[] }[]`, the 500 newest.
- `done` and `stageDone` write it for work with a `taskId`; `letGo` and `reviewDone` add what they stage. Only ways with
  steps count: one only seen again is nothing new.
- `clearStaged(..., went)`: ids in `went` are `in`, the others that leave are `gone`.
- `foundFacts(brainId, taskId, ids)`, `settled(brainId, ids, went)`, `taught(brainId, taskId)`, `heldFor(brainId, taskId)`.
- `LessonStore.add` returns the ids of what is new.

### Task 2: the answer

- `src/shared/taught.ts`: `Taught = { brainId } & ({ state: 'looking' | 'failed' } | { state: 'stopped', why, agent } |
  { state: 'done', ways, facts, asks, held })`.
- `waysHooks.lookAt(brainId, taskId)`: looking, stopped or failed from the queue and its jobs, else null.
- `training.ts` `taught(b, taskId)`; `brain:taught` in `brainHandlers.ts`, null without a ready brain.
- `brain:lessons:answer` tells the record.

### Task 3: the line

`src/renderer/taughtWords.ts` (`taughtLine(t): string`, `taughtLook(t): Screen | null`), `components/TaughtLine.tsx`, shown in
`DoneTaskPage` under the facts.

### Task 4: the offers

- `OFFER_IDS = ['colleague', 'dreaming', 'triage']`; `brainOfferAnswered: string[]` in the settings, by connection.
- `offerNow`: brain, colleague, dreaming, triage. `Screen` `brain` gets `share?: true`, which opens the sharing guide.
- `ConnectScreen` from Settings ends on `brain-new` for the new project when it has no brain and no `returnTo`.

### Task 5: telemetry doc, change note, checks, the real screens, review, pull request.
