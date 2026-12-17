# The tracker in parts

Step 1 of GitHub projects (`docs/superpowers/specs/2026-12-16-github-projects-design.md`, "The parts"; plan `docs/superpowers/plans/2026-12-16-github-projects-step-1-groundwork.md`, tasks 4 to 9). The layer between the app and Azure DevOps is reshaped so a second provider can plug in. No GitHub code yet, and nothing changes for an Azure DevOps project.

## What changed

- `Tracker` (`src/main/trackers/Tracker.ts`) was 60 flat methods typed as the Azure DevOps client's. It is now seven parts: `items`, `sprints`, `pulls`, `builds`, `marks`, `wiki`, `repos`.
- Three parts speak Shellie's own types (`src/shared/tracker.ts`):
  - `items`: a single item is named by an `ItemKey` (`{ place, id }`; the place is the Azure DevOps project, later a GitHub repository). `details` gives `ItemDetails`: text an agent can read (headline, long texts, other fields, links, comments, the item's place). `link` gives the item's page on the web.
  - `pulls`: `findOpen`, `create`, `pulse` and `link` take a `RepoRef` (`{ place, name }`) and answer `PullInfo`. The provider looks up and remembers its own repository id.
  - `repos`: `probe`, `whoAmI`, `list`, `memberIds`.
- The other four (`sprints`, `builds`, `marks`, `wiki`) and the bot methods on `items` and `pulls` are only grouped. They keep the Azure DevOps client's types until steps 3 and 4.
- The Azure DevOps provider lives in `src/main/trackers/azure/`:
  - `states.ts`: Azure DevOps state categories in Shellie's words (below).
  - `details.ts`: every `System.*` and `Microsoft.VSTS.*` field name. `src/shared/naming.ts` no longer knows any.
  - `items.ts`, `pulls.ts`, `repos.ts`: the three neutral parts.
  - `prPulse.ts`: policies, statuses, threads and votes to the task list's chips, moved from `src/main/pulse/`. `TaskPulseService` now asks `pulls.pulse` and keeps the snapshot, the linking and the error classes.
- `TrackerRegistry.client()` is `adoClient()`, with Home as its one caller until the sprints part is neutral.

## State categories

A state's category is one of `todo`, `doing`, `review`, `done`, `removed`. Azure DevOps maps Proposed, InProgress, Resolved, Completed, Removed.

`review` exists because Azure DevOps "Resolved" already behaved as its own thing: it counts as in progress on Home, it is never offered as the state to move to on start, and starting on it says "No change (Resolved)". Folding it into `doing` would have changed the last two.

## Differences on purpose

- "Who am I" for the chips is asked once per connection (until the connection is saved again), not once per refresh.
- The repository id is remembered for Finish's and a dream's pull request too. When Azure DevOps says a repository is not there, the remembered id is dropped and looked up again.
- If "who am I" fails right after a pull request was found, that pull request is linked to the task one refresh later.
- A work item link on the Bots page is left out when its connection has no tracker; before, it was built from the address without asking.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test` (629 files, 9,140 tests).
- A review per task and one of the whole branch.
- The real app on the Azure DevOps test project (dev app, fresh data folder), 23 checks:
  - The sprint list with icons, state colours and nesting; the work item picker; Home and Project counts.
  - Start on a To Do item, an item in progress, a Done item; the on-start state picker and its override; both on-start settings off.
  - `task.md` for three items, character for character the same as `main`'s code gives, with an HTML description, tags, parent and child links, other fields, a plain and an HTML comment.
  - Work item and pull request links from every place that has one.
  - A draft pull request from Finish, linked to its item; the chips for draft, published and abandoned; Finish again finds the same pull request; two pull requests in one repository; the token saved again.
  - The Bots page, the triage and reviewer pickers, the wiki list.
  - A rejected token and a lost connection, each shown in words and recovered from without a restart.
  - A restart on the same data.

## Known gaps

- Not seen for real: a state in the Resolved category (the test project's process has none; covered by tests), a completed pull request, CI running on a pull request, unanswered comments by someone else, a work item link on the Bots page.
- Windows was checked by CI only.
- For step 2, see "What step 1 left for step 2" in the design: `place` on the connection-wide methods, `pulls.create` taking a bare id, errors classed by `AdoError`, two notions of an item key.
