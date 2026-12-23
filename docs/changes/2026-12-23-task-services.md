# Making, starting and publishing a task no longer needs a window

The first part of release 2 of the Implementer bot (`docs/superpowers/plans/2026-12-23-implementer-2-it-builds.md`, part A; spec `docs/superpowers/specs/2026-12-22-implementer-bot-design.md`). The bot will make a task, run an agent in it and open its pull request in the main process, as a person does with a window. That code lived inside the window's handlers (`src/main/ipc/handlers.ts`); it is now in services under `src/main/tasks/`, used by the handlers as before. Nothing changes for people, except the fix below.

## The services

- **`taskOps.ts`**: finding, claiming and changing stored tasks, so two of them never work on one task at once. `onChanged` calls a listener after every change.
- **`taskPulls.ts`**: a task's pull requests: the secret check, the push, the pull request and the links between them.
- **`agentLaunch.ts`**: what a tab or an agent is started with. It needs no tab, and a caller can add flags and deny rules for Claude Code.
- **`newTask.ts`**: making a task: what is refused, its folder and branch, its place in the store. `defaultInput` gives what Start would send for an item, on Development and without tabs (`src/shared/taskInput.ts`, shared with the window).
- **`setupPlan.ts`**: what a setup will do: its steps, the tabs, the work item's start, the brief.
- **`taskSetup.ts`**: runs a setup and says how it ended. It is the one to create; it holds the two above.

## New, for the bot only

- `create(input, { startItem: 'after' })` leaves the work item alone during the setup, also on a retry (`setup.itemLater` on the task). `startItem` starts it later by the same settings, puts the new state in `task.md`. When the tracker refuses it says why; a `task.md` that cannot be written is only logged. It writes nothing, and says so, when the item was closed since, is assigned to somebody else, or was started without being this person's. An item that is started and theirs is fine, so a start can be done again. The item is read just before it is written; a change between the two is not seen.
- `create(input, { agreed })` adds the section "What was agreed" to `task.md`. It is kept on the task (`agreed`), so it is there again whenever the file is made again. Both fields are optional: older tasks have none and an older Shellie ignores them.
- `setupDone` waits for the commands in the Setup tab, which still run when the task is ready. It is not ok when they fail, when they wait for a yes on this computer, or when the tab or the task goes.

## Fixed on the way

Finish never drops a repository that got a commit while the other repositories were being pushed.

## Checked

Two tests written before the code moved hold what may not change: the exact start of each kind of tab (`tabLaunch.test.ts`), and the order of a setup's steps, tracker calls, tabs and end (`setupOrder.test.ts`). The existing tests of the handlers pass unchanged. `taskOps.ts`, `taskPulls.ts`, `agentLaunch.ts` and `taskSetup.ts` have tests of their own; `newTask.ts` and `setupPlan.ts` are tested through `taskSetup.ts` and the handlers.

## Known gaps

- Nothing uses the new options yet; the bot does not start builds.
- After a restart of Shellie, `setupDone` cannot tell a Setup tab that was closed from a setup that had no commands to run, and says ok for both.
- When a setup ended with commands that waited for a yes, an accept and a run by hand in the Setup tab do not change what `setupDone` says. A retry after the accept does. After a restart of Shellie it is not ok for any task whose commands once waited.
- A start with "assign to me" off leaves the item without an assignee; done again, it reads as started by somebody else.
