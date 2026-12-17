# GitHub projects step 3: sprints from the board, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GitHub project with a board gets the Sprint page, Home and the Project page's sprint parts from the board's iteration field, the same as an Azure DevOps project.

**Architecture:** Retype `SprintsPart` (`src/main/trackers/Tracker.ts`) with Shellie's own types and a `mine` query; Azure DevOps maps to today's `AdoClient` calls; GitHub implements it from the shared, cached board read (`src/main/trackers/github/board.ts`). Home goes through the tracker. Then the screens and the step 2 leftovers.

**Tech Stack:** Electron, React, TypeScript, Vitest, GitHub GraphQL over fetch. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-17-github-projects-step-3-sprints-design.md` (parent: `docs/superpowers/specs/2026-12-16-github-projects-design.md`).

## Global Constraints

- Nothing changes for Azure DevOps users unless a task says so. Existing Azure DevOps tests keep passing unchanged except for renamed method calls.
- GitHub API: api.github.com only, through `GitHubClient` (REST and GraphQL over fetch). No new dependency.
- The board read stays one shared read per connection with in-flight sharing, a generation counter and the 30 s cache; Sprint, Home and the Project page share it.
- Never print, log or commit a token.
- UI text: plain short sentences, no em-dashes.
- Telemetry: no new event unless a task says so; keep `docs/telemetry.md` in sync if one is added.
- No change notes in CLAUDE.md; Task 9 writes `docs/changes/2026-12-17-github-projects-sprints.md`.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Checks per task: `npm run typecheck`, `npm run lint`, touched test files with `npx vitest run <files>`.

## Review Focus

- A board whose iteration field has no iteration holding today (between sprints): Sprint page opens on no sprint with the picker usable, Home shows no current sprint, nothing throws.
- A closed issue in the sprint: counts as done (closed as not planned: removed), and never appears in the New task picker or the open-issue list.
- An issue on the board that is in no iteration: not in any sprint, still in the open-issue list.
- A GitHub connection whose board has no iteration field, or no board: `sprints` is null and every sprint screen falls back without an error card.
- Two GitHub connections of one owner: cost records go to the connection whose repositories include the record's repository.

---

### Task 1: A neutral sprints part

**Files:** `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`, `src/main/trackers/TrackerRegistry.ts`, `src/main/test-helpers/trackerParts.ts`, `src/main/ipc/handlers.ts` (the four `workItems:*` sprint handlers around 5484-5523 and the HomeService wiring around 1009), `src/main/home/HomeService.ts`, their tests.

**Interfaces (produces):**
```ts
export interface SprintsPart {
  current(project: string): Promise<SprintIteration | null>;
  sprint(project: string, sprintId?: string): Promise<Sprint>;
  list(project: string): Promise<SprintIteration[]>;
  mine(project: string, sprints: SprintIteration[]): Promise<SprintItem[]>;
}
```
- Azure DevOps: `current` = `currentIteration(project)`, `sprint` = `AdoClient.sprint(project, id)`, `list` = what `workItems:iterations` returns today (`allIterations`), `mine` = what `HomeService` does today with `assignedInIterations` plus `workItems` for the given sprints (move that logic from HomeService into the Azure DevOps provider, keeping the same requests). Where today's calls take a `team`, keep it inside the Azure DevOps provider (from `SprintIteration.team`).
- `HomeService` takes a function `trackerOf(connectionId): Tracker` (or the registry) instead of an `AdoClient`, and uses only `sprints.current/list/mine` and `items` parts. It still filters `provider !== 'github'` in this task (Task 4 lifts it).
- `TrackerRegistry.adoClient()` is removed.

- [ ] Change the tests first (rename calls, add a `mine` test for Azure DevOps with the same requests HomeService makes today). Run, see them fail.
- [ ] Implement. All Home, Sprint, Project page tests pass unchanged in behaviour.
- [ ] Typecheck, lint, tests. Commit.

### Task 2: The board read knows iterations, closed issues and parents

**Files:** `src/main/trackers/github/board.ts`, `src/main/trackers/github/items.ts` (and any caller of the board read that wants open issues), tests.

**Interfaces (produces):**
```ts
export interface BoardIteration { id: string; title: string; startDate: string; duration: number; completed: boolean }
// BoardIssue gains:
//   iterationId: string | null      // value of the connection's iteration field
//   closed: boolean; closedAsNotPlanned: boolean
//   parentNumber: number | null; parentRepo: string | null  // parent issue, same owner only
// The board read result gains: iterations: BoardIteration[]  (iterations + completedIterations of board.iterationFieldId; [] without one)
```
- GraphQL: add to the fields query `... on ProjectV2IterationField { id name configuration { iterations { id title startDate duration } completedIterations { id title startDate duration } } }`; to the item values `... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2IterationField { id } } }`; to Issue `state stateReason parent { number repository { name owner { login } } }`.
- Keep closed issues in the read. Every existing consumer that listed open issues (search scope `open`, picker, Issues page, the state category of an open issue) filters `!closed` so its result is unchanged. A closed issue's category is `done`, `removed` when closed as not planned (parent design, State).
- Write the tests from a recorded-shape fixture with: an item in Sprint 2, one in completed Sprint 1, one with no iteration, a closed issue, a closed-not-planned issue, a sub-issue with a parent.

- [ ] Failing tests. Implement. Existing GitHub tests unchanged in outcome.
- [ ] Typecheck, lint, tests. Commit.

### Task 3: GitHub sprints part

**Files:** Create `src/main/trackers/github/sprints.ts` and its test; modify `src/main/trackers/GitHubTracker.ts`.

**Interfaces:** consumes Task 1's `SprintsPart`, Task 2's board read. `githubSprints(board: BoardReader, connection, me: () => Promise<string>, today = () => new Date()): SprintsPart`.
- Iteration to `SprintIteration`: `id` and `path` = iteration id, `name` = title, `startDate` = start (ISO date), `finishDate` = start + duration - 1 day, `timeframe` past/current/future from `today()` by date (dates compared as calendar dates, not times), no `team`.
- `current`: the iteration whose dates hold today, else null. `list`: all, completed first by start date, then the rest by start date. `sprint(project, id?)`: rows of the board issues whose `iterationId` is the sprint id, as `SprintItem` (the same `WorkItemSummary` the items part builds, `iterationPath` = sprint id, estimates null), built with `buildSprintTree` from `src/shared/sprintTree.ts` using `parentNumber` (a parent outside the sprint: the row is top level, as Azure DevOps does). No id and no current sprint: `{iteration: null, rows: []}`.
- `mine`: issues in those sprints assigned to the signed-in user.
- `GitHubTracker.sprints` is this part when `board?.iterationFieldId` is set, else null.

- [ ] Failing tests (dates around a boundary, between sprints, closed issue rows, parent outside sprint, `mine`). Implement. Typecheck, lint, tests. Commit.

### Task 4: Home includes GitHub projects, and cost per GitHub project

**Files:** `src/main/home/HomeService.ts`, `src/main/home/homeStats.ts` or the `connectionOf` lambda in `src/main/ipc/handlers.ts` (around 5645), `src/renderer/.../homeView.ts` if needed, tests.

- Lift the `provider !== 'github'` filter. A GitHub connection with `sprints` null shows on Home with no sprints (as an Azure DevOps project without a current sprint does today); its up-next list falls back to nothing (no extra query).
- `connectionOf(organization, project)`: an organization `https://github.com/<owner>` matches the GitHub connection of that owner whose linked repositories (repos with that `connectionId`, by their GitHub repository name, `repoNameOnGithub`) include `project`; when exactly one GitHub connection has that owner, that one; else null.
- Reading list (`ReadingService` reads Home's sprint items): check it handles GitHub items (state category from the item); test it.

- [ ] Failing tests: Home snapshot with one Azure DevOps and one GitHub connection; cost of a gone task on a GitHub repo lands on its connection; two connections of one owner split by repository.
- [ ] Implement. Typecheck, lint, tests. Commit.

### Task 5: The Sprint page and the Project page for GitHub sprints

**Files:** `src/renderer/screens/SprintScreen.tsx`, `src/renderer/components/TaskNav.tsx`, `src/renderer/.../project/SprintBand.tsx`, `ProjectFacts.tsx`, `HomeSide.tsx`, `WorkItemPicker.tsx` (sprint scope chip), tests.

- The renderer needs to know whether a project has sprints. Add `hasSprints: boolean` where the renderer gets a connection's provider today (the connection list sent to the renderer, or a small `workItems:hasSprints` IPC; pick whichever already carries `provider`). Azure DevOps: true.
- GitHub with sprints: SprintScreen runs the Azure DevOps path (sprint, iterations, time) instead of the Issues list. Estimate columns (remaining, original, completed) hide when no row has a value. Nav label "Sprint".
- GitHub without sprints: today's Issues list; the note becomes "This project has no board with an iteration field." with a link "Pick a board" to Settings › Projects for that connection; nav label "Issues".
- Project page: SprintBand and the Sprint fact work from the part for GitHub with sprints; without sprints the band is titled "Issues" and shows open issues count with "Open issues" going to the Issues page (or is hidden if that is the existing pattern for a project without a current sprint; pick the simpler that does not show an empty "Sprint").
- WorkItemPicker: the sprint scope works for GitHub with sprints (remove the GitHub skip at line ~56 when `hasSprints`).

- [ ] Component tests first: GitHub with sprints shows the picker and rows; without sprints shows the new note and link; estimate columns hidden; nav labels. Implement. Typecheck, lint, tests. Commit.

### Task 6: Words for GitHub projects

**Files:** `src/renderer/commands/global.ts` (goto.sprint title), `src/renderer/screens/settings/ProjectScope.tsx`, `RepoScope.tsx`, `src/renderer/screens/settings/project/WorkItemsCategory.tsx`, `src/renderer/components/ProviderPicker.tsx` (GitHub card text if it says sprints come later), tests.

- Palette: "Go to Sprint" stays for projects with sprints; for a GitHub project without, "Go to Issues".
- Settings tree and its page heading: "Issues on start" for a GitHub project or a repo linked to one; "Work items on start" otherwise. Inside the page, any "work item" wording reads "issue" for GitHub.

- [ ] Tests first. Implement. Typecheck, lint, tests. Commit.

### Task 7: An extra workspace with a GitHub remote links to its project

**Files:** `src/main/workspaces/WorkspaceDetector.ts` (around 271-275), `src/main/services/azureRepos.ts` `matchConnection` or a new neutral matcher, tests.

- Use the same rule Add repo uses for a GitHub remote (`parseGithubRemote` in `src/main/trackers/github/remote.ts`; the owner's GitHub connection; several connections of one owner: the one whose repos include this repository, else leave unlinked). Azure Repos remotes unchanged. Prefer moving Add repo's rule (`githubLink` in `AddRepoScreen.tsx` around 37-50 is renderer side; if the main side already has one in `repos:add`/`inspectRepo`, reuse that) to one shared function both call.

- [ ] Failing test: a discovered workspace with `git@github.com:owner/repo.git` gets the connection id. Implement. Commit.

### Task 8: "Add its repository" returns to where the person came from

**Files:** `src/renderer/store.ts` (`add-repo` screen kind around 226), `src/renderer/screens/AddRepoScreen.tsx` (around 248 and 285), `SprintScreen.tsx` (~363), `WorkItemPicker.tsx` (~215), tests.

- `add-repo` gains `returnTo?: Screen`. The Sprint/Issues page and the picker pass the screen they are on. After a successful add, with `returnTo` set, go there (the issue's Start is now possible); without it, today's behaviour. Cancel with `returnTo` also goes there.

- [ ] Failing test, implement, commit.

### Task 9: Change note, the design's leftovers, CLAUDE.md line

- [ ] Write `docs/changes/2026-12-17-github-projects-sprints.md` (spec followed, how it works, what was verified, gaps).
- [ ] In the parent design, mark the step 2 leftovers done that this step did, and add "What step 3 left for step 4".
- [ ] CLAUDE.md's GitHub test project bullet: "sprints since step 3; bots come later". Commit.
