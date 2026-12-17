# Fixes for the oddities found in the GitHub-projects walks

Plan: `docs/superpowers/plans/2026-12-17-main-oddities.md`, Tasks 1 to 5. No spec: the bug descriptions were the requirement. The user tests of the GitHub-projects work found eleven bugs on `main`. None came from that work. The owner said "Fix all" on 2026-12-17. Each fix works for Azure DevOps and GitHub projects alike.

## What changed

### Start summary promised changes it did not make

Wrong: the summary before start always said "Move to Doing, assign to me", even for an item that was Done, in progress or already assigned.

Cause: the summary used fixed wording and did not know the item's state or assignee.

Fix: `planStartUpdate` moved to `src/shared/workItemStart.ts`, so the summary and Start use the same rule. `buildSetupSummary` takes the item's current state and assignee and names only the changes Start will make, with the real target state ("In Progress" on a GitHub board). The picker passes the listed state and assignee on (`CreateTaskInput.workItemNow`).

Test: `src/shared/setupSummary.test.ts` (in progress, assigned, both, Done, normal, GitHub board). Seen red.

### task.md showed the old state

Wrong: `task.md` written at start said "State: To Do" after the item was moved.

Cause: the item details were read before the start change.

Fix: the update hook returns the state it moved to. `SetupRunner` writes `task.md` with that state (`withItemState` in `naming.ts`). If the move failed or was not made, the old text stays. The moved state is kept per task in memory, so a retry that starts after the work-item step still writes the new state.

Test: `SetupRunner.test.ts` (new state, old state when not moved, retry after the work-item step) and a `withItemState` test.

### Plain Push failed on Azure DevOps

Wrong: Finish's Push button failed with "could not read Username".

Cause: it ran `git push` in a terminal without the project's token.

Fix: new IPC `tasks:pushBranch` in `handlers.ts`. It uses `pushIfNeeded`, the path the pull request push uses, so the token is added in main. Failures come back as text plus the sign-in hint, shown as "Not pushed: ..." with Update token. No terminal opens and the token never reaches the screen.

Test: `handlers.part4.test.ts` (arguments, failure, auth hint) and `FinishScreen.test.tsx` (no terminal, failure shown, re-check after success).

### Usage and Finish disagreed on time

Wrong: Usage said "4h you + agents", Finish said "3h 30m measured · you + agents".

Cause: Finish's slider merged marks that sat close together into one mark and showed the first one's time.

Fix: one helper, `measuredTime()` in `src/shared/time.ts`, used by `TimePanel` and `TimeSpentSection`. Close marks still share a place, but only equal times share a label. Unequal times sit side by side in one mark.

Test: `time.measured.test.ts` and `TimeSpentSection.test.tsx` (3h 30m and 4h each keep their label).

### Every bot showed Triage's description

Wrong: the Bots band gave each bot Triage's description.

Cause: fixed text in `BotsBand.tsx`.

Fix: each bot shows the first line of its own job, at most 140 characters.

Test: `BotScreens.test.tsx` (Triage, Brain keeper, a custom bot). Seen red.

### Facts strip collapsed to 2 px

Wrong: with enough content the facts strip shrank to 2 px.

Cause: `.project-facts` has `overflow: hidden` and shrank inside the scrolling `.home-bands` flex column.

Fix: `flex-shrink: 0` in `project.css`.

Test: none. Checked by reading the CSS.

### Sprint band showed only five items

Wrong: later items were not visible on the Project page.

Cause: a deliberate cap. The band lists my items and slices to 5. It is not a query bug.

Fix: the cap stays. A "Show all N" button reveals the rest.

Test: `ProjectScreen.test.tsx`.

### Cost page and CSV disagreed on booked-only tasks

Wrong: December by Work item showed item 8 with 1 task and left out item 11. The CSV had 8 with 2 tasks and item 11.

Cause: `costReport` skipped a task with no measured time and ignored booked time. The CSV counted it.

Fix: one predicate, `didWork(t)` in `src/main/ledger/taskTime.ts`, used by `report.ts` and `workItemsCsv.ts`.

Test: `report.test.ts`. Seen red.

### Week > Days axis and booked time

Wrong: the scale read "0 h" at the top and "1" at the bottom, and booked-only tasks were not drawn.

Fix: ticks read 0 h at the bottom with "h" on every tick. Cards stand on the bottom edge. A booked-only task is a lighter striped card (`data-booked`) on its booked day, labelled "N h booked". The scale includes it. The day header says "booked" instead of "none". The note under the chart says what the striped card is.

Test: `WeekScreen.test.tsx` (axis, booked card). Seen red.

### Organization URL ran under the buttons

Wrong: at 960 wide, in Settings > Projects, a long URL ran under "Add a project" and "Update token".

Cause: the URL did not shrink in its flex row.

Fix: class `conn-group-url` with `min-width: 0`, ellipsis, and the full URL as a tooltip.

Test: none. CSS only.

### Claude Code re-ticked itself

Wrong: the default terminal "Claude Code" re-ticked after the user turned it off.

Cause: two holes in the once-guard (`agentsCheckedAt`). The walk itself was not replayed, so these are the causes found in code:

- `AgentsSection` set `agentsCheckedAt` only when detection worked. After a failed detection, a later open pre-ticked over the user's choice.
- `settings:save` writes the whole object. A stale save could write `agentsCheckedAt: null` back.

Fix: `AgentsSection` always records that it looked. `SettingsStore.update` keeps a stored non-null `agentsCheckedAt`.

Test: `AgentsSection.test.tsx` (seen red) and `SettingsStore.test.ts` (stale save, not seen red).

## Rulings

- The Sprint band stays "Mine", with a cap of 5 and a Show all button.
- The booked card is drawn only for a task with no measured time that week, so a task is never drawn twice.
- The day header total stays measured-only.
- A typed or blank item, or one given at start, has no list data and keeps the settings-only summary wording.
- The moved work item state is kept in memory across retries and is lost on restart.
- "Already assigned" means any assignee, as `planStartUpdate` never reassigns.
- Plain Push keeps the secret-leak check.
- A failed detection now marks the Agents step checked without ticking anything.

## Not yet seen in the app

To be checked by a user test:

- A plain Push on a real Azure DevOps project, with a stored token.
- The booked card on Week > Days in light and dark. White stripes at opacity 0.8 may be hard to see on light series colours.
- The Settings URL at 960 wide.
- The Claude Code re-tick. The exact cause in the walk is unconfirmed.

## Known gaps

- Start does not update "Assigned to" in `task.md`, only the State line.
- `agentsCheckedAt` can no longer be cleared by any save. No reset path exists today.
- Two screens reading and writing the onboarding setting at once could still race.
- The Sprint band has no "Show less".
- `dayBlocks` booked logic has no unit test of its own.
