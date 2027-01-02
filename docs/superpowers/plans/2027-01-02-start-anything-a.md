# Start anything, part A: find everything, and a blank task without a name

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New task finds every open work item, and a blank task starts without a name.

**Architecture:** The trackers get a search scope `all` and a lookup `byNumber`; the picker uses both. Names come from a fixed
list in `src/shared/taskNames.ts`; main proposes a free one and checks it again when the task is made.

**Tech Stack:** Electron, React, TypeScript, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2027-01-02-start-anything-design.md`, parts 1 and 2. Parts 3 to 5 get plan B after this.

## Global Constraints

- Works for Azure DevOps and GitHub, on macOS and Windows.
- No item titles, texts or task names in telemetry.
- Words follow `docs/words.md`; on GitHub the screen says issue.
- Existing scopes `sprint`, `mine` and `open` answer exactly as today.
- Each pull request corrects the wiki and adds its own file in `docs/changes/`.
- Before each pull request: `npm test`, `npm run typecheck`, `npm run lint`, `node tools/wiki/check.mjs`.

## Review Focus

1. A number that is also in titles ("2026"): the list keeps its title matches and the item with that number comes first. (Task 2)
2. A GitHub repository with issues switched off (404 or 410): the other repositories' issues still show. (Task 1)
3. A slow answer for an earlier number arrives after the text changed: it is ignored. (Task 2)
4. Two blank tasks started right after each other: both are made, with different names. (Task 4)
5. A branch template without `{slug}`: the old error shows, no endless search for a name. (Task 4)

---

## Pull request 1: find everything that is open

### Task 1: The trackers search everything, and look up a number

**Files:**
- Modify: `src/shared/types.ts` (`WorkItemSearch`), `src/shared/ipc.ts`, `src/main/trackers/Tracker.ts`,
  `src/main/trackers/azure/wiql.ts`, `src/main/trackers/azure/items.ts`, `src/main/services/AdoClient.ts`,
  `src/main/trackers/github/items.ts`, `src/main/trackers/connectionHandlers.ts`, `src/renderer/test-helpers/fakeApi.ts`
- Test: `src/main/trackers/azure/wiql.test.ts`, `src/main/trackers/azure/items.test.ts`, `src/main/trackers/github/items.test.ts`

**Interfaces:**
- Produces: `WorkItemSearch['scope']` and `ItemsPart.search` scope: `'sprint' | 'mine' | 'open' | 'all'`
- Produces: `type NumberedItem = WorkItemSummary & { closed: boolean }` in `src/shared/types.ts`
- Produces: `ItemsPart.byNumber(place: string, n: number): Promise<NumberedItem[]>`
- Produces: `'workItems:byNumber': { args: [connectionId: string, n: number]; result: NumberedItem[] }`

- [ ] **Step 1: Write the failing tests**
  - `buildWiql({ scope: 'all', text: '', iterationPath: null })` has no `AssignedTo` and no `IterationPath`, and its states are
    `NOT IN ('Closed', 'Removed', 'Done')`. For `sprint` and `mine` the states stay `('Closed', 'Removed', 'Done', 'Resolved')`.
  - `buildNumberWiql(412)` is
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = 412`.
  - Azure `byNumber`: state category Completed or Removed gives `closed: true`; Resolved gives `closed: false`; none gives `[]`.
  - GitHub `all` with a board: an open issue that is not on the board is found, one on it keeps its board status as `state`, and
    pull requests are left out. Ordered by `updated_at`, newest first, and 60 issues give 50. Text is matched before the cut.
  - GitHub `all`: one repository answers 410, the issues of the other are given. A 500 still throws.
  - GitHub `byNumber(7)` asks each repository, leaves out 404, 410 and pull requests, and marks a closed issue `closed: true`.
- [ ] **Step 2: Run them** with `npx vitest run src/main/trackers`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** Azure maps `open` to `mine` as before and passes `all` on. GitHub `all` reads the open issues per
  repository over REST, as the path without a board does, never through the search API: its 30 a minute are shared with the
  bots. `workItems:byNumber` refuses anything but a whole number from 1 to 2147483647.
- [ ] **Step 4: Run** `npx vitest run src/main/trackers src/main/ipc` and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** "Trackers search everything open and look up a number".

### Task 2: The picker and the Sprint page offer it

**Files:**
- Modify: `src/renderer/components/WorkItemPicker.tsx`, `src/renderer/screens/NewTaskScreen.tsx`,
  `src/renderer/screens/SprintScreen.tsx` (`Backlog`), `src/renderer/store.ts` (`new-task` screen)
- Test: `WorkItemPicker.test.tsx`, `NewTaskScreen.test.tsx`, `SprintScreen.test.tsx` beside them

**Interfaces:**
- Consumes: scope `all`, `workItems:byNumber`, `NumberedItem`
- Produces: `WorkItemPicker` prop `initialSearch?: string` (starts on `all` with this text)
- Produces: screen `{ kind: 'new-task'; search?: string; … }`

- [ ] **Step 1: Write the failing tests**
  - Azure shows three choices: Current sprint, Assigned to me, **Everything open**. The last one searches with `scope: 'all'`.
  - GitHub's **Open issues** searches with `scope: 'all'`; the Issues page still sends `open`.
  - `412` in Current sprint: an open item from `byNumber` that the list lacks comes first and can be picked. One that is in the
    list shows once.
  - `2026`: title matches stay and the item with that number comes first.
  - `byNumber` gives `closed: true`: the text "#412 is closed" shows and there is no row to pick.
  - `byNumber` fails: the list shows as without it.
  - The answer for `41` arrives after the text became `412`: it is ignored.
  - No match in Current sprint or Assigned to me: a button **Search everything open** keeps the text and switches to `all`. It is
    not there on `all`.
  - 50 results on `all`: "These are the 50 that changed last. Type to find others."
  - Sprint page, text filter `login` without a match: **Search everything open** goes to `{ kind: 'new-task', connectionId,
    search: 'login' }`, and the picker there starts on `all` with `login`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/components/WorkItemPicker.test.tsx src/renderer/screens`. Expected: new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** "New task finds every open work item".

### Task 3: Docs, a real check, and the pull request

**Files:**
- Create: `docs/changes/2027-01-02-find-everything-open.md`
- Modify: `docs/wiki/Tasks.md` ("With your own choices"), `docs/wiki/Sprint.md` ("When something looks wrong")

- [ ] **Step 1:** Check for real, reading only: an unassigned item outside the sprint of the Azure DevOps test project is found by
  title and by number; an open issue of `shellie-test` that is not on its board is found. Write down what was seen.
- [ ] **Step 2:** Write the change note (what changed, how it works, verified, known gaps) and correct the two wiki pages.
- [ ] **Step 3:** Run all checks of Global Constraints. Expected: pass.
- [ ] **Step 4:** Commit, push, open the pull request, and merge it when CI is green on macOS and Windows.

---

## Pull request 2: a blank task without a name

### Task 4: Names, and main hands them out

**Files:**
- Create: `src/shared/taskNames.ts`, `src/shared/taskNames.test.ts`
- Modify: `src/shared/types.ts` (`CreateTaskInput`), `src/shared/ipc.ts`, `src/shared/taskInput.ts`, `src/main/tasks/newTask.ts`,
  the file that registers `tasks:create`
- Test: the existing tests of `newTask.ts`

**Interfaces:**
- Produces: `TASK_NAMES: readonly string[]` and `freeTaskName(taken: ReadonlySet<string>, random?: () => number): string`
- Produces: `CreateTaskInput.proposed?: { branch: boolean }`: the name is Shellie's; `branch` is true when the branch follows it
- Produces: `'tasks:proposeName': { args: [repoId: string | null]; result: string }`

- [ ] **Step 1: Write the failing tests**
  - `TASK_NAMES`: at least 100, all different, each `slugify(name) === name`, one to three words, and with `rubber-duck`,
    `heisenbug`, `yak-shave` and `off-by-one`.
  - `freeTaskName`: never one in `taken`; with all taken, a name with `-2`; with those taken too, `-3`.
  - `tasks:proposeName`: skips the slugs of all tasks, done ones too, of tasks being made, and a name whose branch exists in the
    repository by its own branch template.
  - Create with `proposed: { branch: true }` and a branch that exists by now: the task is made with another name, and its branch,
    slug and folder follow that name.
  - Create with `proposed: { branch: false }` and a name taken by now: another name, the typed branch as it was.
  - Two creates with the same proposed name at once: both succeed with different names.
  - Template `work/{type}`, branch exists: fails with "already exists" after one try.
  - Without `proposed`, an empty name is still refused and a taken branch still fails.
- [ ] **Step 2: Run** `npx vitest run src/shared/taskNames.test.ts src/main/tasks`. Expected: new tests fail.
- [ ] **Step 3: Implement.** When a proposed name is taken, take a new one and put its slug in the place of the old slug in the
  branch. A branch that does not change by that gives the old error.
- [ ] **Step 4: Run** the same command and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** "Shellie names a blank task".

### Task 5: New task and the command use them

**Files:**
- Modify: `src/renderer/screens/NewTaskScreen.tsx`, `src/renderer/startTask.ts`, `src/renderer/commands/global.ts`,
  `src/renderer/store.ts`
- Test: `NewTaskScreen.test.tsx`, `startTask.test.ts`, the tests of `commands/`

**Interfaces:**
- Consumes: `tasks:proposeName`, `CreateTaskInput.proposed`
- Produces: `startBlankTask(): Promise<void>` in `startTask.ts`; `startTaskFor`'s `what` also takes `{ name: string; proposed: true }`
- Produces: screen `{ kind: 'new-task'; blank?: true; … }`

- [ ] **Step 1: Write the failing tests**
  - Blank: the proposed name is the placeholder, the branch preview uses it, and **Create task** is on. Creating sends that name and
    `proposed: { branch: true }`. With a branch typed by hand, `proposed: { branch: false }`.
  - A typed name sends no `proposed`. Emptied again, the proposed name is back.
  - Another repository asks for a name again. No repository works too.
  - No answer to `tasks:proposeName`: the field works as before and a name is needed.
  - Command **Start a blank task**: one repository, or a default one, makes the task at once and opens its setup. Several without a
    default, or none, opens New task with `blank: true`. Run twice while it is busy, it makes one task.
- [ ] **Step 2: Run** `npx vitest run src/renderer`. Expected: new tests fail.
- [ ] **Step 3: Implement.** The help line under the field reads "Leave it empty, or type your own."
- [ ] **Step 4: Run** the same command and `npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit** "A blank task starts without a name".

### Task 6: Docs, a real check, and the pull request

**Files:**
- Create: `docs/changes/2027-01-02-blank-task-without-a-name.md`
- Modify: `docs/wiki/Tasks.md` ("With your own choices" and "The branch and the folder")

- [ ] **Step 1:** In the app on a separate data folder (`SHELLIE_USER_DATA`), start two blank tasks, one from New task and one by the
  command. Look at the name, the branch and the folder of each.
- [ ] **Step 2:** Write the change note and correct the wiki page.
- [ ] **Step 3:** Run all checks of Global Constraints. Expected: pass.
- [ ] **Step 4:** Commit, push, open the pull request, and merge it when CI is green on macOS and Windows.
