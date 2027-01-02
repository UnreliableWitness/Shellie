# Start anything, plan B: give a task its work item

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A task without a work item gets one later, picked or made, and its earlier cost goes along.

**Architecture:** The task remembers the place its cost belongs to since its item was changed (`itemPlace`). Every ledger pass compares
the task's records with it, so a crash repairs itself. One operation in main changes the item; the dialog, the task menu and Finish
all call it. Making an item shares its checks and its form with the Security auditor's "Make work item…".

**Tech Stack:** Electron, React, TypeScript, zod, Vitest.

**Spec:** `docs/superpowers/specs/2027-01-02-start-anything-design.md`, parts 3, 4 and 5. Plan A did parts 1 and 2.

## Global Constraints

- Azure DevOps and GitHub, macOS and Windows. On GitHub every text says issue.
- The total of a period, its requests and its tokens are the same before and after a move.
- Records of bots, dreams, brains and of every other task never move.
- No item titles, texts or task names in telemetry.
- The only AI use is the draft of a new item, with the agents and subscription the person has.
- Shellie never reopens or moves a closed item.
- Words follow `docs/words.md`; the wiki pages are corrected in the same pull request.

## Review Focus

1. Usage that arrives while the item is being changed: it ends on the new item, and is counted once.
2. The tracker makes the item and then the link fails: trying again never makes a second item.
3. Two changes of one task's item at the same moment: the last one wins whole, never one's item with the other's place.
4. An item taken off again: the cost goes back to the project, with no trace of the item.
5. The dialog is closed while the draft runs: the run stops, and nothing is made.

---

## Pull request 3: give it a work item

### Task 1: The cost moves along

**Files:** Modify `src/shared/types.ts`, `src/main/ledger/attribute.ts`, `src/main/ledger/LedgerService.ts`. Test
`src/main/ledger/moveItem.test.ts` (create).

**Interfaces, produces:**
- `Task.itemPlace?: { organization: string; project: string; workItemId: number | null; workItemTitle: string | null; workItemType: string | null }`.
  Absent on every task whose item was never changed. An older Shellie ignores it.
- `movedTo(prev: Attribution, ctx: AttributionContext): Attribution` gives `prev` itself unless its task has an `itemPlace` it
  differs from.
- `itemPlaceOf(conn, task, repoName): ItemPlace`, used by Task 3.

- [ ] Write the failing tests: none to an item, item to item, item to none; a second task on the same item stays; a record of a
  bot, dream, brain and of no task stays; time, tokens, price, billable and session stay and so do the totals of both months; a
  record already sent is unsent once, under its id, and not again after the next pass; a service that starts with the place
  stored and the records not moved repairs them; a record without an input line moves too; a renamed connection moves nothing;
  new usage of the task gets the place.
- [ ] Run `npx vitest run src/main/ledger/moveItem.test.ts`. Expected: FAIL.
- [ ] Implement. The context's `base` takes its place from `itemPlace` when there is one. Both places that freeze a record
  (`build` with `merge`, and the sweep) pass through `movedTo`. In the sweep that is before the check for an input line.
- [ ] Run `npx vitest run src/main/ledger`. Expected: PASS. Commit.

### Task 2: An item that is made is given to the person at once

**Files:** Modify `src/main/trackers/Tracker.ts`, `azure/items.ts`, `github/items.ts`, `src/main/services/AdoClient.ts` and their
tests, `src/main/trackers/realCreate.test.ts`.

**Interfaces, produces:** `ItemsPart.create(place, { …, assignTo?: string })`.

- [ ] Failing tests: Azure DevOps sends `System.AssignedTo` in the one call that makes the item; GitHub sends `assignees` in it;
  without `assignTo` neither is sent, so a finding's item stays given to nobody.
- [ ] Implement, run `npx vitest run src/main/trackers src/main/services/AdoClient.test.ts`. Expected: PASS. Commit.

### Task 3: Change a task's item

**Files:** Create `src/main/tasks/taskItem.ts` with test. Modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`,
`src/main/tasks/setupPlan.ts` (`writeBrief`, or one beside it, also puts the item in).

**Interfaces, produces:**
- `'tasks:setWorkItem': { args: [taskId: string, item: WorkItemRef | null]; result: { task: Task; note: string | null } }`. `note`
  says what "Work items on start" could not do; the link stands.
- `'tasks:workItemFacts': { args: [taskId: string, item: WorkItemRef | null]; result: { otherTask: string | null; earlier: { month: string; costEur: number }[]; hasPullRequest: boolean } }`
  for what the dialog says.

- [ ] Failing tests: sets `workItem` and `itemPlace` in one write; the slug, branch and folder stay; starts the item for an open
  task and not for a finished one or a closed item; writes `.shellie/task.md` again and keeps notes in it; notes the estimate;
  refuses a task of the Implementer, without a connection, and an item of another connection; two at once leave item and place of
  the same one; a tracker that fails at the start update keeps the link and gives the note; `null` takes it off.
- [ ] Implement, run `npx vitest run src/main/tasks src/main/ipc`. Expected: PASS. Commit.

### Task 4: Make an item from a task

**Files:** Create `src/main/trackers/makeItem.ts` (the checks now inside `auditHandlers.ts`) and `src/main/tasks/itemDraft.ts`, with
tests. Modify `auditHandlers.ts`, `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`.

**Interfaces, produces:**
- `makeChecked(t, asked, { assignTo? })`: type, repository, who can read it, a text that seems to hold a secret, then `create`.
- `'tasks:itemForm'`, `'tasks:itemFields'`, `'tasks:makeWorkItem'` (makes, then sets as Task 3), `'tasks:draftItem'` and
  `'tasks:stopItemDraft'`.
- The draft always runs in the background, never in the open tab, with the pull request's model setting.

- [ ] Failing tests: the auditor's tests pass unchanged; the item is given to the person; the secret and public refusals; a link
  that fails after the item was made is tried again with the same item; the draft's cost counts for the task; a stopped draft
  ends its run.
- [ ] Implement, run `npx vitest run src/main/trackers src/main/tasks src/main/bots/audit src/main/ipc`. Expected: PASS. Commit.

### Task 5: The dialog

**Files:** Create `src/renderer/components/WorkItemDialog.tsx` and `src/renderer/components/ItemForm.tsx` (shared with the auditor's
`ItemDialog.tsx`), with tests. Modify the task's page, its menu, the commands and the page of a finished task.

- [ ] Failing tests: **Give it a work item…** only for a task with a connection and no item; **Change work item…** with one, not
  for the Implementer's; Pick one and Make one; a closed item can be picked by number; the draft starts when Make one opens and
  never overwrites a touched field; the lines about another task, an existing pull request, an earlier month and the earlier item;
  taking it off; every text says issue on GitHub; closing stops the draft.
- [ ] Implement, run `npx vitest run src/renderer`. Expected: PASS. Commit.

### Task 6: Check it for real and merge

- [ ] On both test projects: make an item from a task, see it given to the person, link it, close it again.
- [ ] In the dev app on a fresh data folder: the dialog at 960 × 600 and 1280 × 800.
- [ ] Change note, wiki pages Tasks, Sprint and AI-cost, `docs/telemetry.md`. Full suite. Fresh review. Pull request, merge.

## Pull request 4: ask once, at Finish

### Task 7: The Work item section

**Files:** Modify `src/renderer/screens/FinishScreen.tsx`, `src/main/tasks/` (finish), with tests.

- [ ] Failing tests: shown only without an item, with a connection, not from a dream and not a bot's; nothing is chosen at first
  and **Finish and clean up** waits; the item is set before the pull request is made; **Retry** never makes a second one; a tracker
  that fails stops Finish before anything is removed, and **No work item** goes on; Discard does not ask.
- [ ] Implement, run `npx vitest run src/renderer/screens src/main/tasks src/main/ipc`. Expected: PASS. Commit.
- [ ] Change note, wiki page Finish-and-pull-requests, dev app, review, pull request, merge.
