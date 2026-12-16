# GitHub projects, step 1: groundwork. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the time write-back to Azure DevOps and reshape the tracker so a second provider can plug in, with no other change in behaviour for Azure DevOps projects.

**Architecture:** `Tracker` stops being 60 flat methods typed as `AdoClient[...]` and becomes an object of seven parts. Three parts (`items`, `pulls`, `repos`) get Shellie's own types in this step; the other four (`sprints`, `builds`, `marks`, `wiki`) are only grouped and keep their Azure DevOps types until steps 3 and 4. Item keys gain a provider rule so a GitHub issue number can later be told apart per repository.

**Tech Stack:** TypeScript, Electron, zod, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-github-projects-design.md` (sections "The parts", "Work item identity", "Removing the time write-back", "Steps").

## Global Constraints

- No change in behaviour for an Azure DevOps project, apart from the removed time write-back. Every existing test that is not about the write-back passes with its assertions unchanged (fixtures and fakes may be reshaped).
- No GitHub code in this step. `TrackerRegistry.tracker()` keeps throwing `GitHub connections are not supported yet` for a GitHub connection.
- Stored data needs no migration: old `connections.json`, task files, baselines and pulse snapshots are read as they are.
- Stays: `itemEstimate` (the estimate baseline uses it), moving an item to In Progress and assigning it on start.
- Checks for every task: `npm run typecheck`, `npm run lint`, and the task's own test files. `npm test` in full runs once, in Task 9 (a loaded Mac makes the full run time out; run it alone).
- Formatter is oxfmt (`npm run lint` reports it), not prettier.
- Commit messages are plain sentences in the repo's style (`Area: what changed`), each ending with the two attribution lines of the session that executes the plan.
- Three pull requests: Tasks 1 (write-back), Tasks 2-3 (item keys), Tasks 4-9 (tracker). Each is releasable alone.

## Deliberately left for later steps (do not do them here)

- `WorkItemSummary.areaPath` / `iterationPath` and the estimate fields on `SprintItem`: step 3, with the sprint types.
- `PullRequestRef.status` words (`active`, `completed`, `abandoned`) and the vote scale in `HomePr`: step 2.
- The connect screen's two direct `new AdoClient` uses (`saveConnection`, `connections:probe` in `handlers.ts`) and the `AdoError` handling around pull request creation: step 2, with the GitHub connect flow.
- `HomeService` keeps a raw Azure DevOps client: step 3.
- Bot item keys in `BotStore`, the `place` argument of `workItems:get`, tags, statuses, refs, builds, wiki: steps 2 and 4.

## Review Focus

1. A task finished before this change has `writtenHours` and `syncError` in its stored booking: it must still load, show its booked time, and re-finish without error.
2. A stored connection with `writeTimeToAdo: true` must load, and the field must be gone after the next save.
3. An Azure DevOps state in the `Resolved` category must behave as today: counted as in progress on Home, **not** offered as an on-start target, and "No change (Resolved)" on start.
4. A work item whose type metadata could not be loaded (category `null`) must still fall back to the guess from its state name.
5. `task.md` for an Azure DevOps work item must come out byte for byte as before (headline order, "Other fields" sorted by reference name, HTML stripped, comment cap).

---

## File structure

| File | Responsibility |
|---|---|
| `src/shared/itemKey.ts` (new) | How an item is keyed per provider |
| `src/shared/tracker.ts` (new) | Neutral types: `StateCategory`, `ItemKey`, `ItemDetails`, `RepoRef`, `PullInfo`, `PullPulse` |
| `src/shared/htmlText.ts` (new) | `htmlToText`, `fieldText` moved out of `naming.ts` |
| `src/main/time/closestMeasure.ts` (new) | `closestMeasure`, moved out of the deleted `timeWriteBack.ts` |
| `src/main/trackers/Tracker.ts` | The parts' interfaces |
| `src/main/trackers/AzureDevOpsTracker.ts` | Builds the seven parts from the pieces below |
| `src/main/trackers/azure/states.ts` (new) | Azure DevOps state category to `StateCategory` |
| `src/main/trackers/azure/details.ts` (new) | Raw work item to `ItemDetails`; holds every `System.*` name |
| `src/main/trackers/azure/items.ts` (new) | `ItemsPart` for Azure DevOps |
| `src/main/trackers/azure/pulls.ts` (new) | `PullsPart`: repository id cache, the pulse |
| `src/main/trackers/azure/prPulse.ts` (moved from `src/main/pulse/`) | Policies, statuses, threads to `PrPulse` |
| `src/main/trackers/azure/repos.ts` (new) | `ReposPart` |

---

### Task 1: Remove the time write-back

**Files:**
- Delete: `src/main/time/timeWriteBack.ts`, `src/main/time/timeWriteBack.test.ts`, `src/renderer/screens/settings/project/TimeCategory.tsx` and its use and its settings-search entry
- Create: `src/main/time/closestMeasure.ts`, `src/main/time/closestMeasure.test.ts` (the `closestMeasure` cases moved from the deleted test)
- Modify: `src/shared/types.ts` (`ConnectionSchema`, `ConnectionPatch`), `src/shared/time.ts` (`TimeBookingSchema`), `src/shared/ipc.ts` (`time:sync`), `src/shared/usage.ts:103-104`, `src/main/services/ConnectionStore.ts:184,208-209,290`, `src/main/migrate/projectScope.ts`, `src/main/ipc/handlers.ts` (`typeFieldsCache`, `typeFields`, `writeTimeFor`, `timeWrites`, `syncTime`, the tail of `bookTime`, the `time:sync` handler), `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, `src/main/services/AdoClient.ts` (`updateWorkItemFields`, `workItemTypeFields`), `src/renderer/screens/DoneTaskPage.tsx:272,390-392` (the Retry action and the "Not written to Azure DevOps" line), `docs/telemetry.md` if it lists a write-back event
- Test: `src/shared/time.test.ts`, `src/shared/types.test.ts`, `src/main/migrate/projectScope.test.ts`, `src/main/services/ConnectionStore.test.ts`, `src/main/ipc/handlers.part3/4/5.test.ts`, `src/renderer/screens/DoneTaskPage.test.tsx`, the project settings test

**Interfaces:**
- Produces: `closestMeasure` exported from `src/main/time/closestMeasure.ts` with its present signature. `TimeBooking` without `writtenHours` and `syncError`. `Connection` without `writeTimeToAdo`. `Tracker` without `updateItemFields`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/shared/time.test.ts
it('reads a booking stored before the write-back was removed', () => {
  const b = TimeBookingSchema.parse({
    bookedSeconds: 3600, measuredSeconds: 3000, realisticSeconds: 3300,
    wallClockSeconds: 4000,
    agentSeconds: { 'claude-code': 1, 'copilot-cli': 0, opencode: 0 },
    bookedAt: '2026-12-01T10:00:00.000Z',
    writtenHours: 1, syncError: 'TF401019',
  });
  expect(b).not.toHaveProperty('writtenHours');
  expect(b).not.toHaveProperty('syncError');
  expect(b.bookedSeconds).toBe(3600);
});

// src/shared/types.test.ts
it('drops writeTimeToAdo from a stored connection', () => {
  const c = ConnectionSchema.parse({ ...storedConnection, writeTimeToAdo: true });
  expect(c).not.toHaveProperty('writeTimeToAdo');
});

// src/main/migrate/projectScope.test.ts (replaces the cases that moved the setting to connections)
it('removes the legacy writeTimeToAdo setting and patches no connection', async () => {
  // settings file holds { writeTimeToAdo: true }; run the migration
  expect(settingsAfter).not.toHaveProperty('writeTimeToAdo');
  expect(connectionPatches).toEqual([]);
});

// src/main/ipc/handlers.part5.test.ts (replaces the time:sync block)
it('finishing a task books time and calls no tracker', async () => {
  // finish a task with a work item, bookedSeconds 3600
  expect(taskAfter.time).toMatchObject({ bookedSeconds: 3600 });
  expect(tracker.itemEstimate).not.toHaveBeenCalled();
});
```

`storedConnection`, `settingsAfter`, `connectionPatches`, `taskAfter` and `tracker` are the fixtures those test files already build; reuse them.

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/shared/time.test.ts src/shared/types.test.ts src/main/migrate/projectScope.test.ts src/main/ipc/handlers.part5.test.ts`
Expected: the four new tests FAIL (properties still present; `itemEstimate` called).

- [ ] **Step 3: Remove the feature**

Delete what the Files list names. In `bookTime` keep everything up to and including `tel.event('time.booked', ...)`; drop the two booking fields and the write that follows. In `projectScope.ts` keep reading the legacy setting and deleting it from the settings file, and stop producing connection patches. Remove the write-back cases from the tests listed, and `writeTimeToAdo: false`, `writtenHours` and `syncError` from every fixture (`grep -rn "writeTimeToAdo\|writtenHours\|syncError" src` must print nothing afterwards).

- [ ] **Step 4: Run the checks**

Run: `npm run typecheck && npm run lint && npx vitest run src/shared src/main/time src/main/migrate src/main/services src/main/trackers src/main/ipc src/renderer/screens`
Expected: PASS, and the grep of Step 3 prints nothing.

- [ ] **Step 5: Change note and commit**

Add `docs/changes/2026-12-16-remove-time-write-back.md` (what went, what stays and why: the estimate baseline; that old bookings and connections load unchanged). Commit: `Time: remove the write-back to Azure DevOps`. Open pull request 1.

---

### Task 2: Item keys know their provider

**Files:**
- Create: `src/shared/itemKey.ts`, `src/shared/itemKey.test.ts`

**Interfaces:**
- Produces:

```ts
import type { TrackerProvider } from './trackers';
/** What tells two items of one connection apart. Azure DevOps ids are unique in an organization; a GitHub issue number only in its repository (the place). */
export function itemKey(provider: TrackerProvider, place: string | null, id: string): string;
/** Whether two item references of one connection are the same item. */
export function sameItem(
  provider: TrackerProvider,
  a: { id: string; project: string | null },
  b: { id: string; project: string | null },
): boolean;
```

- [ ] **Step 1: Write the failing test**

```ts
describe('itemKey', () => {
  it('is the id alone for Azure DevOps, whatever the place', () => {
    expect(itemKey('azure-devops', 'Shellie', '42')).toBe('42');
    expect(itemKey('azure-devops', null, '42')).toBe('42');
  });
  it('carries the repository for GitHub', () => {
    expect(itemKey('github', 'web', '42')).toBe('web#42');
    expect(itemKey('github', 'api', '42')).toBe('api#42');
  });
  it('falls back to the id for a GitHub item with no place', () => {
    expect(itemKey('github', null, '42')).toBe('42');
  });
});
describe('sameItem', () => {
  it('ignores the place for Azure DevOps', () => {
    expect(sameItem('azure-devops', { id: '42', project: 'A' }, { id: '42', project: null })).toBe(true);
  });
  it('tells two repositories apart for GitHub', () => {
    expect(sameItem('github', { id: '42', project: 'web' }, { id: '42', project: 'api' })).toBe(false);
    expect(sameItem('github', { id: '42', project: 'web' }, { id: '42', project: 'web' })).toBe(true);
  });
});
```

- [ ] **Step 2: Run it, see it fail** (`npx vitest run src/shared/itemKey.test.ts`: module not found)
- [ ] **Step 3: Implement the two functions** (`sameItem` compares `itemKey` of both)
- [ ] **Step 4: Run it, see it pass**
- [ ] **Step 5: Commit** `Items: a key that knows its provider`

---

### Task 3: Use the item key where a connection and an id were the key

**Files:**
- Modify: `src/main/time/timeHandlers.ts` (`baselineKey`, `time:task`, `time:sprint`), `src/main/home/homeStats.ts:202`, `src/main/ledger/workItemTasks.ts:55`, `src/main/ipc/handlers.ts` (`recordBaseline`), `src/renderer/homeView.ts:40`, `src/renderer/screens/SprintScreen.tsx:154` and its lookup into the `time:sprint` result
- Test: `src/main/time/timeHandlers.test.ts`, `src/renderer/homeView.test.ts`

**Interfaces:**
- Consumes: `itemKey`, `sameItem` (Task 2).
- Produces: `baselineKey(connectionId: string, key: string): string`, still `` `${connectionId}:${key}` `` where `key` is an `itemKey`. `TimeDeps` gains `providerOf: (connectionId: string) => TrackerProvider`. `time:sprint`'s result is keyed by `itemKey(provider, task.workItem.project, task.workItem.id)`.

- [ ] **Step 1: Write the failing tests**

```ts
// timeHandlers.test.ts
it('keeps Azure DevOps baseline keys as they were stored', async () => {
  // providerOf: () => 'azure-devops'; store has baseline 'c1:42' = 8
  expect((await h['time:task']('t1')).estimate).toEqual({ hours: 8, source: 'baseline' });
});
it('keeps two GitHub issues with one number apart in time:sprint', async () => {
  // providerOf: () => 'github'; task a on { id: '42', project: 'web' }, task b on { id: '42', project: 'api' }
  const out = await h['time:sprint']('c1');
  expect(Object.keys(out).sort()).toEqual(['api#42', 'web#42']);
});

// homeView.test.ts
it('does not match a task to a GitHub issue of another repository', () => {
  // connection provider 'github'; item { id: '42', project: 'web' }; task on { id: '42', project: 'api' }
  expect(taskOfItem(/* the existing matcher's arguments */)).toBeUndefined();
});
```

Name the last test after the matcher `homeView.ts:40` already exports and pass it the connection's provider; if the matcher is not exported, export it.

- [ ] **Step 2: Run them, see them fail** (`npx vitest run src/main/time src/renderer/homeView.test.ts`)
- [ ] **Step 3: Thread the provider through and use `itemKey` / `sameItem` at the six sites.** The provider comes from the connection (`s.connections.get(id).provider` in main, the connection the renderer already has in hand).
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run src/main/time src/main/home src/main/ledger src/renderer` : PASS, with every existing assertion untouched.
- [ ] **Step 5: Change note and commit.** `docs/changes/2026-12-16-item-keys-by-provider.md`. Commit `Items: key baselines, sprint time and task matching by provider`. Open pull request 2.

---

### Task 4: Neutral state categories

**Files:**
- Create: `src/shared/tracker.ts`, `src/main/trackers/azure/states.ts`, `src/main/trackers/azure/states.test.ts`
- Modify: `src/shared/types.ts` (`WorkItemStateMeta.category`), `src/shared/home.ts:121-148`, `src/renderer/homeView.ts:98`, `src/main/ipc/handlers.ts:1149`, `src/main/services/workItemStart.ts`, `src/shared/setupSummary.ts:56`, `src/renderer/components/settings/StartSettingsRows.tsx:132`, `src/main/trackers/AzureDevOpsTracker.ts` (`itemTypes`, `typeStates`)
- Test: `src/shared/home.test.ts`, `src/main/services/workItemStart.test.ts`, `src/shared/setupSummary.test.ts`

**Interfaces:**
- Produces:

```ts
// src/shared/tracker.ts
/** Where a state sits in an item's life. `review` is work that is done but not accepted (Azure DevOps "Resolved"): it counts as in progress, and is never a target for "move to In Progress". */
export type StateCategory = 'todo' | 'doing' | 'review' | 'done' | 'removed';

// src/main/trackers/azure/states.ts
export function toCategory(ado: string | null | undefined): StateCategory | null;
```

`WorkItemStateMeta.category` and the `category` of `typeStates`' result become `StateCategory | null`. `stateCategory(fromMeta, state)` in `home.ts` returns `'todo' | 'doing' | 'done' | 'removed'` (it folds `review` into `doing`).

- [ ] **Step 1: Write the failing tests**

```ts
// states.test.ts
it.each([
  ['Proposed', 'todo'], ['InProgress', 'doing'], ['Resolved', 'review'],
  ['Completed', 'done'], ['Removed', 'removed'],
])('maps %s to %s', (ado, ours) => expect(toCategory(ado)).toBe(ours));
it('answers null for an unknown or missing category', () => {
  expect(toCategory('Custom')).toBeNull();
  expect(toCategory(null)).toBeNull();
});

// workItemStart.test.ts
it('leaves a state in review alone', () => {
  const plan = planStartUpdate(
    { type: 'Bug', state: 'Resolved', assignedTo: 'me' },
    [{ name: 'Resolved', category: 'review' }, { name: 'Active', category: 'doing' }],
    { moveToInProgress: true, assignToMe: true, stateOverrides: {} }, 'me',
  );
  expect(plan).toMatchObject({ state: null, detail: 'No change (Resolved)' });
});
it('does not take a review state as the override target', () => {
  const plan = planStartUpdate(
    { type: 'Bug', state: 'New', assignedTo: 'me' },
    [{ name: 'New', category: 'todo' }, { name: 'Resolved', category: 'review' }, { name: 'Active', category: 'doing' }],
    { moveToInProgress: true, assignToMe: false, stateOverrides: { Bug: 'Resolved' } }, null,
  );
  expect(plan.state).toBe('Active');
});

// home.test.ts
it('counts review as doing', () => expect(stateCategory('review', 'Resolved')).toBe('doing'));
it('guesses from the name without metadata', () => {
  expect(stateCategory(null, 'To Do')).toBe('todo');
  expect(stateCategory(null, 'Whatever')).toBe('doing');
});
```

- [ ] **Step 2: Run them, see them fail**
- [ ] **Step 3: Implement.** Map at the provider boundary only (`AzureDevOpsTracker.itemTypes` and `.typeStates`); everything outside compares the new words: `Proposed` becomes `todo`, `InProgress` becomes `doing`, `Completed` becomes `done`, `Removed` becomes `removed`. Rewrite the existing tests' category literals the same way; their expected outcomes do not change.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run src/shared src/main/services src/main/trackers src/main/ipc src/renderer` : PASS. `grep -rn "'Proposed'\|'InProgress'\|'Completed'\|'Removed'" src --include=*.ts --include=*.tsx | grep -v "trackers/azure\|AdoClient"` prints nothing.
- [ ] **Step 5: Commit** `Tracker: state categories in Shellie's own words`

---

### Task 5: The tracker in parts (grouping only)

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, `src/main/trackers/AzureDevOpsTracker.test.ts`, every caller of a `Tracker` method (`src/main/ipc/handlers.ts`, `src/main/brain/brainHandlers.ts`, `src/main/bots/**`, `src/main/reading/ReadingService.ts`, `src/main/dreams/startDreams.ts`) and the test fakes that build a `Tracker`

**Interfaces:**
- Produces: `Tracker = { items; pulls; repos; sprints; builds; marks; wiki }`. Method names and types are unchanged in this task; only the path changes:

| Part | Methods (names as today) |
|---|---|
| `items` | `items`, `searchItems`, `itemTypes`, `iconDataUrl`, `typeStates`, `itemForStart`, `itemDetails`, `updateItem`, `itemEstimate`, `addItemComment`, `itemComments`, `itemForBot`, `recentItems`, `itemPullRequests` |
| `sprints` | `currentIteration`, `iteration`, `iterations`, `allIterations` |
| `pulls` | `findActivePullRequest`, `createPullRequest`, `pullRequest`, `pullRequestsForBranch`, `policyEvaluations`, `pullRequestStatuses`, `pullRequestThreads`, `openPullRequests`, `closedPullRequests`, `botPullRequest`, `pullRequestVersions`, `pullRequestWorkItems`, `prThreadTexts`, `addPrThread` |
| `builds` | `failedBuilds`, `isNewestBuild`, `failedBuildSteps`, `buildLog`, `pipelineFile`, `buildsByIds` |
| `marks` | `updateItemTags`, `botCandidates`, `staleBotClaims`, `keeperCandidates`, `staleKeeperClaims`, `markedItems`, `prStatuses`, `addPrStatus`, `deletePrStatus`, `createRef`, `deleteRef`, `refsUnder`, `refsWithCreator` |
| `wiki` | `wikis`, `wikiPages`, `wikiPage`, `saveWikiPage` |
| `repos` | `probe`, `repositoryId`, `repositories`, `teamMemberIds` |

Export each part's type (`ItemsPart`, `SprintsPart`, `PullsPart`, `BuildsPart`, `MarksPart`, `WikiPart`, `ReposPart`) so a caller can ask for `Pick<MarksPart, ...>` instead of `Pick<Tracker, ...>`.

- [ ] **Step 1: Change the test first.** In `AzureDevOpsTracker.test.ts` every `tracker.<method>` becomes `tracker.<part>.<method>` per the table, and add:

```ts
it('has exactly the seven parts', () => {
  expect(Object.keys(new AzureDevOpsTracker(client)).sort()).toEqual(
    ['builds', 'items', 'marks', 'pulls', 'repos', 'sprints', 'wiki'],
  );
});
```

- [ ] **Step 2: Run it, see it fail** (`npx vitest run src/main/trackers`)
- [ ] **Step 3: Regroup the interface and the class, then fix every caller and fake** until `npm run typecheck` is clean. A caller that took `Pick<Tracker, 'a' | 'b'>` takes the matching `Pick<XPart, ...>` (or an object of two parts when it spans them).
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npx vitest run src/main/trackers src/main/bots src/main/brain src/main/ipc src/main/reading src/main/dreams` : PASS.
- [ ] **Step 5: Commit** `Tracker: seven parts in place of sixty flat methods`

---

### Task 6: Neutral item details

**Files:**
- Create: `src/shared/htmlText.ts`, `src/main/trackers/azure/details.ts`, `src/main/trackers/azure/details.test.ts`
- Modify: `src/shared/tracker.ts`, `src/shared/naming.ts:44-170` (`HEADLINE_FIELDS`, `TEXT_FIELDS`, `NOISE_FIELDS`, `isNoise` move to `azure/details.ts`; `htmlToText`, `fieldText` move to `htmlText.ts`; `workItemSection` and `renderTaskMd` take `ItemDetails`), `src/main/trackers/AzureDevOpsTracker.ts` (`items.itemDetails`), `src/main/bots/prepare.ts:137`, `src/main/bots/pr/prepare.ts:24`, the callers of `itemDetails`
- Test: `src/shared/naming.test.ts`

**Interfaces:**
- Produces:

```ts
// src/shared/tracker.ts
/** Everything a tracker knows about an item, as text an agent can read. */
export type ItemDetails = {
  title: string;
  /** Shown as "- Label: value", in this order; empty values left out by the provider. */
  headline: { label: string; value: string }[];
  /** Long texts, each under its own heading; plain text. */
  texts: { label: string; text: string }[];
  /** Whatever else the tracker holds, in the provider's order; one line each. */
  other: { name: string; value: string }[];
  url: string | null;
  links: { name: string; id: string }[];
  /** Oldest first; `html` when the text is HTML. */
  comments: { author: string; createdDate: string; text: string; html: boolean }[];
};

// src/main/trackers/azure/details.ts
export function toItemDetails(raw: WorkItemDetails): ItemDetails;
```

`WorkItemDetails` (raw fields by reference name) stays in `src/shared/types.ts` as the Azure DevOps client's return type and is used nowhere outside `AdoClient.ts`, `azure/details.ts` and bot test helpers. Check the real shape of `WorkItemDetails.comments` in `types.ts` and keep its fields.

- [ ] **Step 1: Write the failing tests**

```ts
// details.test.ts
const raw: WorkItemDetails = {
  fields: {
    'System.Title': 'Login fails', 'System.WorkItemType': 'Bug', 'System.State': 'Active',
    'System.AssignedTo': { displayName: 'Ann' }, 'System.Tags': 'a; b',
    'System.Description': '<p>Steps<br>here</p>',
    'Microsoft.VSTS.TCM.ReproSteps': '<ul><li>one</li></ul>',
    'Custom.Zeta': 'z', 'Custom.Alpha': 'line1\nline2',
    'System.Rev': 7, 'System.History': 'noise', 'WEF_ABC': 'noise', 'System.AreaLevel2': 'noise',
  },
  url: 'https://dev.azure.com/o/p/_workitems/edit/42', links: [], comments: [],
};
it('names the headline fields in order and drops empty ones', () => {
  expect(toItemDetails(raw).headline).toEqual([
    { label: 'Title', value: 'Login fails' }, { label: 'Type', value: 'Bug' },
    { label: 'State', value: 'Active' }, { label: 'Assigned to', value: 'Ann' },
    { label: 'Tags', value: 'a; b' },
  ]);
});
it('gives long texts as plain text', () => {
  expect(toItemDetails(raw).texts).toEqual([
    { label: 'Description', text: 'Steps\nhere' },
    { label: 'Repro steps', text: '- one' },
  ]);
});
it('lists other fields by reference name, sorted, on one line, without noise', () => {
  expect(toItemDetails(raw).other).toEqual([
    { name: 'Custom.Alpha', value: 'line1 line2' }, { name: 'Custom.Zeta', value: 'z' },
  ]);
});
it('has the title', () => expect(toItemDetails(raw).title).toBe('Login fails'));
```

In `naming.test.ts`, change each `workItemSection` / `renderTaskMd` test to pass `toItemDetails(<its raw fixture>)`; **leave every expected string as it is.**

- [ ] **Step 2: Run them, see them fail** (`npx vitest run src/main/trackers/azure src/shared/naming.test.ts`)
- [ ] **Step 3: Implement.** `workItemSection` prints `headline`, the URL, `links`, `texts`, then `other` under "### Other fields", then comments, exactly as today. The two bot reads of `fields['System.Title']` use `.title`.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run src/shared src/main/trackers src/main/bots src/main/ipc` : PASS. `grep -rn "System\.\|Microsoft\.VSTS" src/shared/naming.ts` prints nothing.
- [ ] **Step 5: Commit** `Tracker: item details as text, Azure DevOps field names inside its provider`

---

### Task 7: Neutral items part

**Files:**
- Create: `src/main/trackers/azure/items.ts`, `src/main/trackers/azure/items.test.ts`
- Modify: `src/shared/tracker.ts`, `src/main/trackers/Tracker.ts` (`ItemsPart`), `src/main/trackers/AzureDevOpsTracker.ts`, the callers of `tracker.items.*`, `src/main/bots/startBots.ts:304` and `src/main/bots/botHandlers.ts:295` (the `_workitems` links)

**Interfaces:**
- Consumes: `ItemDetails`, `StateCategory`.
- Produces:

```ts
// src/shared/tracker.ts
/** One item of a connection: the place it lives in (Azure DevOps project, GitHub repository) and its number. */
export type ItemKey = { place: string; id: number };

// src/main/trackers/Tracker.ts
export interface ItemsPart {
  list(place: string, ids: number[]): Promise<SprintItem[]>;
  search(opts: { place: string; scope: 'sprint' | 'mine'; text: string; iterationPath: string | null }): Promise<WorkItemSummary[]>;
  types(place: string): Promise<(Omit<WorkItemTypeMeta, 'icon'> & { iconUrl: string | null })[]>;
  icon(iconUrl: string): Promise<string | null>;
  typeStates(place: string, type: string): Promise<{ name: string; category: StateCategory | null }[]>;
  forStart(key: ItemKey): Promise<{ type: string; state: string; assignedTo: string | null }>;
  details(key: ItemKey): Promise<ItemDetails>;
  update(key: ItemKey, change: { state?: string; assignedTo?: string }): Promise<void>;
  estimate(key: ItemKey): Promise<{ type: string; originalEstimate: number | null; remainingWork: number | null; completedWork: number | null }>;
  comments(key: ItemKey, opts?: { strict?: boolean }): Promise<{ author: string; createdDate: string; text: string }[]>;
  addComment(key: ItemKey, markdown: string): Promise<{ id: number }>;
  /** The item's page on the web. */
  link(key: ItemKey): string;
  // Bot reads, typed as the Azure DevOps client's until step 4:
  forBot: AdoClient['workItemForBot'];
  recent: AdoClient['recentWorkItems'];
  pullRequests: AdoClient['itemPullRequests'];
}
```

The place a caller passes is the item's own (`task.workItem.project`), else the connection's project: the rule `adoTarget` in `handlers.ts` already applies.

- [ ] **Step 1: Write the failing test** (`azure/items.test.ts`, with a stub `AdoClient` built the way `AzureDevOpsTracker.test.ts` does)

```ts
it('passes the id on and ignores the place where Azure DevOps needs none', async () => {
  await items.details({ place: 'Shellie', id: 42 });
  expect(client.workItemDetails).toHaveBeenCalledWith(42);
});
it('passes place and id where Azure DevOps needs both', async () => {
  await items.addComment({ place: 'Shellie', id: 42 }, 'hi');
  expect(client.addComment).toHaveBeenCalledWith('Shellie', 42, 'hi');
});
it('gives details as text', async () => {
  client.workItemDetails.mockResolvedValue({ fields: { 'System.Title': 'T' }, url: null, links: [], comments: [] });
  expect((await items.details({ place: 'Shellie', id: 42 })).title).toBe('T');
});
it('links to the work item page', () => {
  expect(items.link({ place: 'My Project', id: 42 }))
    .toBe('https://dev.azure.com/acme/My%20Project/_workitems/edit/42');
});
```

The link test's organization URL is `https://dev.azure.com/acme`, given to the part's constructor.

- [ ] **Step 2: Run it, see it fail**
- [ ] **Step 3: Implement `azureItems(client: AdoClient, organizationUrl: string): ItemsPart`**, wire it in `AzureDevOpsTracker` (the registry passes the connection's `organizationUrl`), rename the callers, and replace the two hand-built `_workitems` links with `items.link`.
- [ ] **Step 4: Run** `npm run typecheck && npx vitest run src/main/trackers src/main/bots src/main/ipc src/main/reading src/main/dreams` : PASS.
- [ ] **Step 5: Commit** `Tracker: the items part in neutral types`

---

### Task 8: Neutral repos and pulls parts, the pulse inside the provider

**Files:**
- Create: `src/main/trackers/azure/repos.ts`, `src/main/trackers/azure/pulls.ts`, `src/main/trackers/azure/pulls.test.ts`
- Move: `src/main/pulse/prPulse.ts` and its test to `src/main/trackers/azure/`
- Modify: `src/shared/tracker.ts`, `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, `src/main/trackers/TrackerRegistry.ts` (+ test), `src/main/pulse/TaskPulseService.ts` (+ test), `src/main/ipc/handlers.ts` (the dream pull request near `:1346`, Finish's near `:3575`, `verify` at `:904`, the pulse deps at `:3701`), `src/main/home/homePr.ts:32`, `src/main/bots/startBots.ts:586`, `src/main/bots/fix/act.ts:128`

**Interfaces:**
- Produces:

```ts
// src/shared/tracker.ts
/** A repository of a connection: the place it lives in (Azure DevOps project; for GitHub the repository itself) and its name. */
export type RepoRef = { place: string; name: string };
/** A pull request as the tracker reports it; `repositoryId` is the provider's own id for the repository. */
export type PullInfo = { id: number; url: string; repositoryId: string; status: PullRequestRef['status']; isDraft: boolean };
/** What the task list shows of a branch's pull request. */
export type PullPulse = { pull: PullInfo | null; pulse: Omit<PrPulse, 'workspaceId'> };

// src/main/trackers/Tracker.ts
export interface ReposPart {
  /** Checks the sign-in against a place; who is signed in. */
  probe(place: string): Promise<{ user: string; uniqueName: string | null }>;
  whoAmI(): Promise<{ user: string; uniqueName: string | null }>;
  list: AdoClient['repositories'];
  memberIds(place: string): Promise<string[]>;
}
export interface PullsPart {
  /** The open pull request of a branch, null without one. */
  findOpen(repo: RepoRef, branch: string): Promise<PullInfo | null>;
  create(repo: RepoRef, input: { source: string; target: string; title: string; description: string; workItemId: number | null; isDraft?: boolean }): Promise<PullInfo>;
  /** The branch's pull request and its CI, review and comments. `openedAt` picks among several, as `pickPr` does. */
  pulse(repo: RepoRef, branch: string, openedAt: string | null, now: Date): Promise<PullPulse>;
  link(repo: RepoRef, id: number): string;
  // Bot reads and writes, typed as the Azure DevOps client's until step 4:
  get: AdoClient['pullRequest'];
  open: AdoClient['openPullRequests'];
  closed: AdoClient['closedPullRequests'];
  forBot: AdoClient['botPullRequest'];
  versions: AdoClient['pullRequestVersions'];
  workItems: AdoClient['pullRequestWorkItems'];
  threadTexts: AdoClient['prThreadTexts'];
  addThread: AdoClient['addPrThread'];
}
```

`repositoryId`, `pullRequestsForBranch`, `policyEvaluations`, `pullRequestStatuses` and `pullRequestThreads` leave the interface; `azure/pulls.ts` calls the client for them. `repos.repositoryId` stays available to the bot code that still passes repository ids (keep it on `ReposPart` as `repositoryId: AdoClient['repositoryId']` if a bot caller needs it after this task; remove it if none does). `TrackerRegistry.client()` is renamed `adoClient()` with the comment "Home only, until the sprints part is neutral (step 3)", and `HomeService` is its one caller. `PulseDeps.client` becomes `pulls: (connectionId: string) => Pick<PullsPart, 'pulse'>`; `TaskPulseService` loses its `repoIds` and `meOf` caches.

Check `createPullRequest`'s real input type in `AdoClient.ts:2376` and copy it for `create`.

- [ ] **Step 1: Write the failing tests** (`azure/pulls.test.ts`)

```ts
it('asks for a repository id once per repository', async () => {
  await pulls.findOpen({ place: 'P', name: 'web' }, 'feature/x');
  await pulls.findOpen({ place: 'P', name: 'web' }, 'feature/y');
  expect(client.repositoryId).toHaveBeenCalledTimes(1);
});
it('asks again after the repository id lookup failed', async () => {
  client.repositoryId.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('r1');
  await expect(pulls.findOpen({ place: 'P', name: 'web' }, 'b')).rejects.toThrow('offline');
  await pulls.findOpen({ place: 'P', name: 'web' }, 'b');
  expect(client.repositoryId).toHaveBeenCalledTimes(2);
});
it('gives a pull request with its web link', async () => {
  client.repositoryId.mockResolvedValue('r1');
  client.findActivePullRequest.mockResolvedValue({ pullRequestId: 7, status: 'active', isDraft: false });
  expect(await pulls.findOpen({ place: 'My Project', name: 'web' }, 'b')).toEqual({
    id: 7, url: 'https://dev.azure.com/acme/My%20Project/_git/web/pullrequest/7',
    repositoryId: 'r1', status: 'active', isDraft: false,
  });
});
it('reads CI, review and comments only for an active pull request', async () => {
  // pullRequestsForBranch answers one completed pull request
  await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, new Date('2026-12-16T10:00:00Z'));
  expect(client.policyEvaluations).not.toHaveBeenCalled();
});
it('answers no pull request and an empty pulse for a branch without one', async () => {
  client.pullRequestsForBranch.mockResolvedValue([]);
  const r = await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, new Date('2026-12-16T10:00:00Z'));
  expect(r.pull).toBeNull();
  expect(r.pulse).toMatchObject({ pr: null, ci: 'none', review: 'none', conflict: false, unanswered: 0 });
});
it('asks who I am once for many pulses', async () => {
  // two active pull requests on two branches
  expect(client.me).toHaveBeenCalledTimes(1);
});
```

Shape the stub answers after the `Raw*` types in `AdoClient.ts:382-415`. In `TaskPulseService.test.ts`, replace the client fake with a `pulls` fake that answers `PullPulse`; **leave every expected snapshot as it is.** The moved `prPulse.test.ts` keeps its assertions.

- [ ] **Step 2: Run them, see them fail** (`npx vitest run src/main/trackers src/main/pulse`)
- [ ] **Step 3: Implement `azureRepos(client)` and `azurePulls(client, organizationUrl)`.** `pulse` does what `TaskPulseService.build`'s `one` does today between "resolve the repository id" and `toPrPulse`. The service keeps: picking targets, linking a changed pull request to the workspace (from `PullPulse.pull`), error classing, the snapshot store. The handlers' two create paths use `findOpen` / `create` and take `url` and `repositoryId` from `PullInfo`; `prWebUrl` is then called only from `azure/pulls.ts` (move it there if `azureRepos.ts` has no other use for it).
- [ ] **Step 4: Run** `npm run typecheck && npm run lint && npx vitest run src/main/trackers src/main/pulse src/main/ipc src/main/bots src/main/home` : PASS. `grep -rn "trackers\.client(\|Raw\(Pr\|Policy\)" src/main --include=*.ts | grep -v "trackers/azure\|AdoClient\|test\."` prints nothing.
- [ ] **Step 5: Commit** `Tracker: repos and pulls in neutral types, the pulse inside the provider`

---

### Task 9: Whole-app check, change note, pull request 3

**Files:**
- Create: `docs/changes/2026-12-16-tracker-in-parts.md`

- [ ] **Step 1: Run everything.** `npm run typecheck && npm run lint && npm test` (alone, nothing else running). Expected: all PASS.
- [ ] **Step 2: Check the real app on Azure DevOps.** `SHELLIE_USER_DATA=<absolute scratch folder> npm start` with the test project `unreliablewitness/Shellie` connected (token from the macOS Keychain, service `shellie-ado-unreliablewitness`; use an own CDP port, other worktrees run dev apps). Walk through and confirm each looks and behaves as on `main`:
  - Sprint page lists items 1-4 with their type icons and states.
  - Start a task on an item in a "to do" state: it moves to the in-progress state and is assigned; `task.md` in the worktree has the work item section.
  - Settings › Project: no Time switch; the on-start state picker lists only in-progress states.
  - Push a branch and create a pull request from Finish: the link opens the pull request; the task's chips show it after a refresh.
  - Finish the task: the Done page shows booked time, with no "written" line and no Retry.
- [ ] **Step 3: Write the change note:** the spec it follows, the seven parts and which three are neutral, the `review` category and why it exists (Azure DevOps "Resolved"), what was verified in Step 2, and the known gaps (the "left for later steps" list above).
- [ ] **Step 4: Commit** `Changes: the tracker in parts` and open pull request 3.
