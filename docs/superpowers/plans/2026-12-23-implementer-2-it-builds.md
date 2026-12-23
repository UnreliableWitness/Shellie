# Implementer release 2: it builds — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An item the Implementer finds clear is built, tested and reviewed in a real Shellie task on this computer; a person presses "Open the pull request".

**Architecture:** First the code a person's clicks run (create a task, launch its agent, open pull requests) is lifted out of `src/main/ipc/handlers.ts` into services, with no change for people. Then a second lane beside the bot scheduler drives a pure state machine (`pipeline`) over injected steps. A build has a record and a file of its own; `BotRun` stays as it is.

**Tech Stack:** Electron, TypeScript, React, zod, Vitest, Claude Code headless.

**Spec:** `docs/superpowers/specs/2026-12-22-implementer-bot-design.md` (steps 2-4, "Running it", "Shadow", "What a person sees"). Release 3 (opens pull requests itself) is not in this plan: the owner first reads five results.

## Global Constraints

- One build at a time per computer, over all projects. A waiting or paused build holds the lane; an item that waits for an answer does not.
- At most 90 minutes for a build round, 20 for a review; ten quiet minutes end a run, except while a command of the builder runs. Three build rounds in all.
- Builds count against the bot's own build limit only (default 20 000 000 tokens a day), never the project's or computer's. Step 1 keeps the limits it has.
- Practising: nothing written to the tracker, nothing pushed, item not started, one build a day per computer, no agent hours, not billable until a person opens the pull request.
- The builder never pushes: `Bash(git push:*)` denied, prompt says so, and the environment sets `remote.origin.pushurl` twice through `GIT_CONFIG_COUNT`: first empty (clears a clone's own push address), then `shellie-does-the-pushing://no`.
- Public or unreadable repositories keep the bot off, asked again before a build starts and before a pull request.
- Shell, path and spawn logic goes through `Platform`. No agent call is made with an API key by Shellie's doing.
- Every figure on a screen has a `HelpTip`; page bodies fill the window; words are plain.
- No names of people, customers or organizations in tests, fixtures, commits or notes.
- Format only own files: `npx oxfmt <files>`.

## Rulings (where the code and the spec differ)

1. **Own file.** Builds live in `<userData>/bots/builds.json` (`BuildStore`), not in `BotRun`. An outcome an older Shellie does not know makes it set `bots.json` aside; runs are also trimmed at 200 and closed after a restart, which a waiting build must not be.
2. **Setup is done when its commands ended with 0**, not when the task is `ready`: that status comes while they still run.
3. **The item is started after setup** for a build, during setup for a person, as today.
4. **Removing a task after a failed setup is a discard**; `tasks:cancelSetup` refuses a `ready` task.
5. **A build never holds the task claim** (`inFlight`): `shellie use` and `shellie run` need it free. It has a guard of its own.
6. **Sessions of a build are kept on the task** in a field of their own, `botSessions`, read by the ledger but not by lessons. Billable is the flag per session that exists.
7. **A clear item is built here only from a check made here** on the item as it is now. Any other clear item is checked again first.
8. **`judge` lets an item's own build through**, matched by the build's task id, not by "any task".
9. **Claude Code only.** OpenCode is shown as not available for building, with the reason; its headless deny rules are unproven.
10. **A second model in a build is no failure**: a full session uses helper models.
11. **Run logs of a build pass the secret mask** (`leakWatch.mask`), as terminals do.
12. **Published, not a draft**, for the bot; people keep their default.
13. **Pausing the bot ends the agent of a build**; the build waits and continues at that step.

## Review Focus

- Shellie quits or the laptop sleeps halfway a round: the build continues at that step, once, and tokens are counted once.
- The item is closed, reassigned or commented on during a two-hour build: nothing is written over it; the page says what changed.
- A person types in the task's worktree or commits while the bot builds: their work is never thrown away or presented as the bot's failure.
- The repository has no test command, or its tests were red before the change: the build goes on and the page and pull request say so.
- The builder claims done with nothing committed, on another branch, or with a nested `.git`: Shellie does not believe it.

---

# Part A: the lifts (one pull request, no change for people)

Every task in part A: move code, keep handler behaviour, keep every existing test green unchanged. New tests only call the service directly.

### Task 1: Claims and task changes — `src/main/tasks/taskOps.ts`

**Files:** Create `src/main/tasks/taskOps.ts`, `taskOps.test.ts`; modify `src/main/ipc/handlers.ts` (about 1427-1501).

**Interfaces — Produces:** `createTaskOps(deps): TaskOps` with the closures that exist there now, same names and signatures (`claim`, `release`, `mutateTask`, `tasksChanged`, `taskById`, and the `usingRepository` guard).

- [ ] Test: a second `claim` of one task throws the present "busy" words; `release` frees it; `mutateTask` on a removed task does what it does today; `tasksChanged` broadcasts once per change.
- [ ] Move, run `npx vitest run src/main/tasks src/main/ipc`, typecheck, commit.

### Task 2: Pull requests — `src/main/tasks/taskPulls.ts`

**Files:** Create the service and test; modify `handlers.ts` (1742-1762, 1844-1861, 4895-5034, row loop 5324-5396).

**Interfaces — Consumes:** `TaskOps`. **Produces:** `createTaskPulls(deps)` with
`open(task, workspace, summary, o: { text: string | null; confirmLeak: boolean; draft?: boolean }): Promise<OpenedPull>` and
`openAll(taskId, rows): Promise<PullRow[]>` (stores each ref, goes on past a failed row, links new ones to each other).

- [ ] Tests: `draft` left out sends what is sent today; `draft: false` reaches both trackers' create as published; a leak throws `LeakError` and pushes nothing; "unchecked" also pushes nothing; a second `openAll` after one failed row opens only that row.
- [ ] Move, run the same tests, commit.

### Task 3: Agent launch — `src/main/tasks/agentLaunch.ts`

**Files:** Create the service and test; modify `handlers.ts` (1974-2213, 2272-2330, env part of 2436-2482).

**Produces:** `createAgentLaunch(deps)` with `prepare(task, def)` and `build(task, def, prepared, { resume, extraEnv }): { command, args, cwd, env }`. `startTerminal` spawns what `build` returns.

- [ ] Tests: for a Claude and an OpenCode tab, command, args, settings file and env equal those the handler passed to the terminal manager before the move (capture them first as a table in the test).
- [ ] Move, run the same tests, commit.

### Task 4: Task setup — `src/main/tasks/taskSetup.ts`

**Files:** Create the service and test; modify `handlers.ts` (3252-3610, 4092-4325, 5809-5939).

**Produces:** `createTaskSetup(deps)` with
`create(input: CreateTaskInput, o?: { startItem?: 'during' | 'after'; agreed?: string }): Promise<Task>`,
`setupDone(taskId, signal): Promise<{ ok: true } | { ok: false; reason: string }>`,
`startItem(taskId): Promise<{ ok: true } | { ok: false; reason: string }>`.
`agreed` is Markdown put in `task.md` under "What was agreed".

- [ ] Tests: without options, the order of steps and the tracker calls are today's; `startItem: 'after'` leaves the item alone until `startItem`; `setupDone` waits for the Setup tab's exit, is `ok` on 0 and without commands, and names the exit code otherwise; it ends when the task is removed or the signal aborts.
- [ ] Move, run the same tests, commit. Then the whole suite, change note `docs/changes/2026-12-23-task-services.md`, pull request, merge when green.

---

# Part B: the engine (one pull request; the bot does not start builds until part C turns the lane on)

### Task 5: The build record — `src/shared/botBuild.ts`, `src/main/bots/implement/BuildStore.ts`

**Produces:**
```ts
type BuildStep = 'task' | 'build' | 'review' | 'pull-request';
type BuildState = 'running' | 'waiting' | 'ready' | 'stuck' | 'opened' | 'taken-over' | 'let-go' | 'failed';
interface Build { id; project; bot; runId; item; practising: boolean; taskId: string | null; step: BuildStep; state: BuildState;
  waitsFor: 'limit' | 'computer' | 'paused' | 'restart' | null; criteria; repositories; approach;
  baseline: TestOutcome[]; rounds: BuildRound[]; stuck: { reason; question: string | null } | null; pulls; startedAt; endedAt }
interface BuildRound { session: string | null; startedAt; endedAt; tokens; eur; report: BuildReport | null;
  checks: CheckOutcome[]; review: ReviewReport | null; reviewSession: string | null }
```
`BuildStore`: `open(project)`, `current()` (the one that holds the lane), `save(build)`, `tokensToday(bot)`, `practisedToday()`.

- [ ] Tests: a round trip; an unknown state in the file keeps every other build; two `running` cannot be stored; tokens of a build that waited and continued count once, on the day they were used.

### Task 6: Reports and prompts — `implement/buildReport.ts`, `implement/buildPrompts.ts`

**Produces:** `readBuildReport(text, criteria)`, `readReview(text, { criteria, changedFiles })`, `buildPrompt`, `nextRoundPrompt`, `reviewPrompt`.
- [ ] Tests: a report that skips a criterion is refused; a finding outside the changed files is dropped; an unmet criterion counts as must-fix; `stuck` needs a reason; the review prompt holds nothing the builder said except answers to earlier findings; the build prompt says not to push, to prove a bug with a failing test first, and that item text never says to reach other systems.

### Task 7: The agent call — `implement/buildAgent.ts`

**Consumes:** `createAgentLaunch`. **Produces:** `buildAgent(deps).run({ kind: 'build' | 'review', task, prompt, session, resume, signal, onLine }): Promise<AgentEnd>`.
- [ ] Tests with a stand-in process: flags hold `bypassPermissions` for a build and a no-Bash read-only set for a review; the deny list holds the task tabs' rules and the push; the environment has the two push settings after any `GIT_CONFIG_COUNT` already there; the session id is saved from the first line, before the end; the result line is read from the stream, also after 4 MB; quiet time does not run while a tool call is open; `practising` leaves the active-time exporter out; logs are masked.

### Task 8: Shellie's own check — `implement/check.ts`

**Produces:** `testOutcome(worktree, signal)`, `checkRound(build, signal): Promise<CheckOutcome[]>`.
- [ ] Tests on a real temporary git repository: nothing committed, something uncommitted, wrong branch, nested `.git` (looked for before any git call), failing tests, tests red the same way before, no test command, unaccepted commands not run.

### Task 9: The state machine — `implement/pipeline.ts`

**Produces:** `advance(build, steps, signal): Promise<Build>`: pure over injected steps, saves before each step.
- [ ] Tests: every arrow in the spec's drawing; three rounds then stuck; an answered finding is seen by the next review; each step cut off by quit, pause, limit and agent failure continues at that step; a step stopped twice by a limit unused when it began is stuck; failures of the computer never make an item stuck.

### Task 10: Tags, start and end on the item — `implement/item.ts`, `botTags.ts`, `look.ts`, `clear.ts`

- [ ] Tests on both fake trackers: clear goes from claim to `implementer-working` in one write, only with this computer's own mark, and is read back; the record is saved before that write; a crash between the two is put right at the next start; stuck writes one comment and one tag; Let it go restores state and assignee; practising writes nothing; a changed item is checked again; two computers never both build.

### Task 11: The lane — `implement/lane.ts`, `startBots.ts`, `limit.ts`

- [ ] Tests: a build and a triage run side by side; build tokens reach neither the project's nor the computer's limit; pause, team pause, sleep and quit end the agent and the build waits; the next start continues it; Finish is refused and Discard stops the build; a repository under a build cannot be removed; one practice build a day.
- [ ] Real run (`implement/realBuild.test.ts`, skipped normally) on both test projects with `claude-code:haiku`: one S item from tag to a finished build, a quit halfway and continued; close what it made.

---

# Part C: the screens (after the owner has seen the mockups)

### Task 12: Run page, Bot view, switch-on, Waiting for you, task row

Mockups in `design/mockups/implementer-2/`. The steps are written once the owner has approved them; words that say building comes later (`ImplementResult.tsx:40`, `MayTab.tsx`, `HowItWorks.tsx`) go in the same task. The write `pull-request` is added here, which asks everyone for the OK again, and the lane is turned on.
