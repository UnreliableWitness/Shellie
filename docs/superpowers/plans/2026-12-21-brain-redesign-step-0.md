# Brain redesign, step 0: two repairs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain that reached its daily limit goes on by itself the next local day, and a brain without a wiki can be given one on its Sources page.

**Architecture:** The job runner remembers the local day a lane paused on and lets go of the pause on another day, both when something is queued and on the scheduler's tick. The Sources page gets the existing `WikiRootPicker` and saves through the existing `brain:update`.

**Tech Stack:** Electron main (TypeScript), React, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-brain-redesign-design.md` (step 0)

Execution: native, by the owner's "run unattended and release" (2026-12-21); one fresh reviewer reads the whole branch before the merge.

## Global Constraints

- The limit itself does not change: a job starts only while today's tokens are under `dailyTokenCap`.
- Changing or removing a wiki that is set, and renaming, are step 5: not offered here.
- Main process code uses the injected clock. Colours are tokens. `docs/telemetry.md` stays in step. Format with `oxfmt`.
- The change note goes in `docs/changes/2026-12-21-brain-redesign-step-0.md`, never in `CLAUDE.md`.

## Review Focus

- A laptop asleep over midnight: the tick after waking lets the queue go on (no timer aimed at midnight).
- A brain a colleague keeps: this computer's own paused jobs go on too (not behind `automatic`).
- The new day starts over the limit already: the job pauses again, no loop.
- A GitHub project: says a wiki is for Azure DevOps projects only, offers no empty list.
- Saving the wiki fails: the choice stays, the error shows, no refresh starts.

### Task 1: The queue goes on the next day

**Files:** Modify `src/main/brain/jobs.ts`, `src/main/brain/scheduler.ts`, `src/main.ts`; tests in `jobs.test.ts`, `scheduler.test.ts`.

**Interfaces:** Produces `BrainJobRunner.resumeNewDay(): void`; `startBrainScheduler({ newDay?: () => void })`.

- [ ] Tests in `jobs.test.ts` (runner with a movable `now`): `goes on by itself on the next local day` (paused on day 1; `resumeNewDay()` the same day changes nothing; on day 2 with tokens 0 the job ends `done`); `pauses again when the new day is over the cap already` (one more `waited` call, status `paused`); `a job queued on a new day starts the queue without waiting for the tick` (enqueue on day 2: both jobs end `done`).
- [ ] Test in `scheduler.test.ts`: `asks for the new day on every check, also with no brain to look after` (`automatic: () => false`; called at start and after a tick; a throw does not stop the check).
- [ ] Run both files: the new tests fail.
- [ ] `Lane.pausedOn: string | null` (`dayKey` of the runner's clock) is set where the lane pauses and cleared in `resume`. `resumeNewDay` calls `resume` for each lane whose `pausedOn` is another day; `pump` does the same for its own lane first. `check` in the scheduler calls `d.newDay?.()` before its loop, errors logged. `main.ts` passes `() => brainRunner.resumeNewDay()`.
- [ ] Run both files: pass. Commit.

### Task 2: Choose a wiki on the Sources page

**Files:** Create `src/renderer/components/brain/sources/WikiChoice.tsx`, `WikiChoice.test.tsx`; modify `sourcesModel.ts`, `SourceDetail.tsx`, their tests, `docs/telemetry.md`.

**Interfaces:** Produces `WikiChoice({ brain }: { brain: BrainView })`, shown by `SourceDetail` for the `wiki` row when `brain.wiki` is null and the brain is not archived.

- [ ] Tests: `follows the chosen wiki and reads it at once` (`brain:update` with `{ wiki }`, then `brain:refresh`, in that order); `keeps the choice and starts no refresh when saving fails` (error in an alert); `offers no list for a GitHub project` (text: "A wiki can be read into a brain for Azure DevOps projects only."); `says so when the project is not connected here`; `sourcesModel`: the row has no `needs` while no wiki is set.
- [ ] Run: fail.
- [ ] Build it with `WikiRootPicker`, a button "Follow this wiki" (off until one is chosen) and the line "Shellie reads the pages once a day. Turning them into pages of the brain uses AI only when you ask, or when you switched it on." `trackBrain('sources-action', { step: 'choose-wiki', source: 'wiki' })`.
- [ ] Run: pass. Commit.

### Task 3: Release

- [ ] Change note; `npm run typecheck`, `npm run lint`, full `npm test`; a walk in the dev app at 960 × 600 and 1440 × 900.
- [ ] Fresh review of the branch, fixes, pull request, green checks, merge, "Release now", confirm the release.
