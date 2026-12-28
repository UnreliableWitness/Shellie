# First run tells the story, release 1: Setup. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Setup makes the project's brain with one button and ends in a first real task.

**Architecture:** `onboardingState.ts` stays the one place that says which step is next; it gets a new order and a fifth
step. The brain step keeps `BrainNewScreen` and the existing create call, with the form folded and one question above it.
The first task step is a new page that reads Home's snapshot and starts tasks through `useStartTask`.

**Tech Stack:** Electron, React, TypeScript, zustand, Vitest with Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-28-first-run-story-design.md`, part 1 and its lines under Measuring. Parts 2, 3 and 4 have
their own plans.

## Global Constraints

- Step order: This computer, Connect, Brain, Repositories, First task.
- No AI runs before a button that says so was pressed; the number said is the number that runs: 2 per text or document.
- The brain step has no skip. "Skip for now" for the whole setup stays on Get started.
- Words of `docs/words.md`: "repository", never "repo"; no "worktree" on Get started.
- Azure DevOps and GitHub, and every agent a brain runs on.
- `docs/telemetry.md` is kept in step with events. No titles, names or ids in events.
- One change note in `docs/changes/`. Nothing is added to `CLAUDE.md`.

## Review Focus

- The typed text looks like a secret: the brain exists by then; the text stays in the box, the reason is shown, and the person can go on (Task 3).
- The brain's list updates while the text is still being added: the page must not jump on by itself (Task 3).
- The snapshot is from before the project was connected: the first task page must not say "nothing" (Task 4).
- No repository yet, or one still being fetched after a join: Start cannot work and the page says why (Task 4).
- Someone with tasks who skipped the brain long ago: sees the brain step in Get started, never the first task step (Task 1).

---

### Task 1: The order and the fifth step

**Files:** Modify `src/renderer/onboardingState.ts`, `src/renderer/components/ui/StepStrip.tsx`, `src/shared/usage.ts` (comment on
`onboarding.brain`), every caller of `stepsFrom`. Test `onboardingState.test.ts`, `ui.test.tsx`.

**Produces:** `OnboardingStep` = `'agents' | 'connect' | 'brain' | 'repository' | 'first-task'`; `ONBOARDING_ORDER`; `Inputs.tasks: readonly
unknown[]` (required, so the compiler finds each caller); `nextStep` returns `{ kind: 'first-task' }`.

- [ ] Tests: the full map for a fresh install has `'first-task': 'todo'`; `tasks: [{}]` makes it done; `brain: 'none'` with a connection leaves
  brain `todo`; `tracker: 'none'` leaves brain `done`; after `connect` comes `brain-new`, after `brain` comes `add-repo`, after `repository` comes
  `first-task`, with a task Home. StepStrip shows five dots in the order above.
- [ ] Run `npx vitest run src/renderer/onboardingState.test.ts src/renderer/components/ui/ui.test.tsx`: fails, then implement, then passes.
- [ ] `nextStep` for `repository` passes `connectionId` of the only connection when there is exactly one (Task 2 says which else). Commit.

### Task 2: The add page knows the project

**Files:** Modify `onboardingState.ts` (`nextStep(steps, left, connectionId?)`), `GetStartedScreen.tsx`, `BrainNewScreen.tsx`, `useAfterJoin.ts`.
Test: those files' tests, `AddRepoScreen.test.tsx`.

`AddRepoScreen` already takes `connectionId` (its `opener`) and links a repository on another site to it. Setup only has to pass it: the project
of the brain step that was just left, else the only connection, else none.

- [ ] Tests: creating a brain for `c2` goes to `{ kind: 'add-repo', from: 'get-started', connectionId: 'c2' }`; Add folder on Get started with one
  connection passes it, with two passes none; in `AddRepoScreen` a GitHub remote with an Azure DevOps `opener` adds with that connection.
- [ ] Red, implement, green, commit.

### Task 3: The brain step

**Files:** Create `src/renderer/components/brain/BrainStart.tsx` and its test. Modify `BrainNewScreen.tsx`, `CreateBrainForm`
(`screens/settings/BrainsSection.tsx`), `src/shared/ipc.ts` and `src/main/brain/brainHandlers.ts` (`brain:addFiles` gets `opts?: { capture?: boolean }` as
`brain:addText` has). Test `BrainNewScreen.test.tsx`, the handlers' test.

**Produces:** `runsFor(sources: number): number` (`sources * 2`), `BrainStart({ connection, onDone(brain) })`.

- [ ] `brain:addFiles` with `{ capture: false }` stores the files and queues no job. Test in main, red, green.
- [ ] `BrainStart`: the question "What should every agent know that is not in the code?", "Add documents…" (a file input without mails, which
  have attachments of their own to choose), the line with the runs, "Create brain", and "More choices" (closed) with name, folder, agent, wiki.
  Press: `brain:create`, then `brain:addText` (title "What every agent should know", type `note`) and `brain:addFiles`, then `onDone`.
- [ ] Tests: empty gives only `brain:create` and no line about runs; a text says "2 runs on your own Claude Code subscription"; a text and one
  document say 4; agent `signed-out` or `missing` in the setup report says it is kept for later and sends `capture: false`; a refused text keeps the box and shows
  the reason, does not go on, a second press does not create a second brain, and "Go on without it" goes on.
- [ ] `BrainNewScreen` in first run: `BrainStart`, title "The brain of <project>", no Skip; with a team brain Join is the main button and
  "Create a new one instead" shows `BrainStart`. From Settings the page keeps its form.
- [ ] Commit.

### Task 4: The first task

**Files:** Create `src/renderer/home/firstTask.ts`, `src/renderer/screens/FirstTaskScreen.tsx`, a test for each. Modify `store.ts` (screen
`{ kind: 'first-task' }`, not kept as previous), `App.tsx`, `pages.ts`.

**Produces:** `firstTasks<T extends { item: HomeItem }>(next: T[]): T[]`.

- [ ] Rule: leave out `size-l`, Epic and Feature; order `size-s`, then no size and an estimate of 4 hours or less, then the rest, each in
  sprint order; at most three. Tests for each part.
- [ ] Page: refreshes Home's snapshot when it opens; states: reading, failed (Try again), nothing small, a list, no repository, repositories being
  fetched. Row: type, number, title, "size S" or "2 h", Start. "Something else…" opens New task, "Not now" opens Home.
- [ ] Tests: an old snapshot without items does not show "nothing" before the refresh answered; a project with `status: 'error'` shows the failure;
  only the current project's items; Start creates the task and opens its setup; events `onboarding.firstTask` with `outcome` `suggested`, `other`, `later`.
- [ ] Commit.

### Task 5: Get started tells the story

**Files:** Modify `GetStartedScreen.tsx`, `src/renderer/styles/screens.css` if needed, `docs/telemetry.md`; create
`docs/changes/2026-12-28-first-run-setup.md`. Test `GetStartedScreen.test.tsx`.

- [ ] Opening text: "Shellie runs your project. Its brain keeps what your team knows, each piece of work is a task, and every task teaches the
  brain." "What you get" says: a brain for the project, tasks with your own agents, what each task cost, and one list of what waits for you.
- [ ] Cards in the new order with a fifth, "Your first task". "Skipped." goes; the brain card no longer says "Optional".
- [ ] Tests for the text, the order, and a person with `brain: 'none'` who gets the brain card back. Commit.

### Task 6: Look, check, ship

- [ ] `npm run typecheck`, `npm run lint`, `npm test`.
- [ ] Walk setup in the real app on an empty data folder, light and dark, against both test projects (Azure DevOps and GitHub), a repository on
  the other site included. No AI run without a press.
- [ ] A fresh reviewer reads the branch. Fix what is real. Pull request, green on both systems, merge, confirm `main` and the release.
