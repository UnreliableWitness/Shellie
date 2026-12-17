# GitHub sprints

Step 3 of GitHub projects (`docs/superpowers/specs/2026-12-16-github-projects-design.md`; design `docs/superpowers/specs/2026-12-17-github-projects-step-3-sprints-design.md`; plan `docs/superpowers/plans/2026-12-17-github-projects-step-3-sprints.md`). The core loop came in step 2 (`docs/changes/2026-12-17-github-projects-core-loop.md`). With this change a GitHub project whose board has an iteration field has sprints: the Sprint page, the sprint picker, the Project page and Home work from the board.

## How it works

A neutral sprints part (`src/main/trackers/Tracker.ts`):

- `SprintsPart` is now `current`, `sprint`, `list` and `mine`, in Shellie's own types (`SprintIteration`, `Sprint`, `SprintItem`). Azure DevOps fills it from the calls it made before.
- `team` stays as an optional last parameter on `current` and `sprint`. It is for Azure DevOps only. Other trackers ignore it.
- Home reads sprints through the tracker, not through the Azure DevOps client. The client is private in `TrackerRegistry`. Tests reach it with `adoClientOf`.

The board read (`src/main/trackers/github/board.ts`):

- It reads the iteration field's iterations (open ones, then completed ones) and each item's iteration.
- It keeps closed issues, with `closed` and `closedAsNotPlanned`. The open and mine searches still leave them out.
- It reads an issue's parent when the parent's repository has the same owner as the connection.
- There is one shared read per GitHub connection. Items and sprints use it, with the same 30 second cache.

GitHub sprints (`src/main/trackers/github/sprints.ts`):

- A sprint is an iteration of the board. Its finish date is the start plus the duration minus one day. Past, current and future come from today's date.
- `current` is the sprint of today, or none between sprints. `list` gives completed sprints first, then the rest by start date.
- `sprint` builds the rows (with parents) from the board's issues in that iteration. `mine` gives the issues in the asked sprints that are assigned to the signed-in login.
- A closed issue shows its done Status if the board has one. Otherwise it shows "Closed", or "Removed" when it was closed as not planned or as a duplicate.
- The part exists only when the board has an iteration field. `hasSprints(connection)` in `src/shared/trackers.ts` gives the same answer to the screens.

Home:

- GitHub projects are on Home. Sprint items come from `sprints.current` and `sprints.mine`. Between sprints, or without sprints, the project shows nothing and reads nothing.
- A failing board read fails the whole connection on Home, in its own kind: a card that loaded before goes stale and keeps its sprints, a new one turns red. The reason shows in the connection note.
- Cost per project finds the GitHub connection of a record from the owner in the organization URL, then the linked repository of that name, then the connection's own project, then the owner's only connection.
- Home's "up next" skips issues whose Status reads as done.

The Sprint page, the picker and the Project page:

- A GitHub project with sprints uses the Azure DevOps path of the Sprint page: the sprint switcher, the time column and "no current sprint". Remaining work shows only when a row has a value.
- The New task picker offers Current sprint (starting there), Open issues and Assigned to me. Open issues keeps an issue that is in no sprint reachable.
- Rows are keyed by the item key (repository and number), so `app#3` and `web#3` stay apart.
- The Project page shows the sprint band and the Sprint fact.

Words:

- A project without sprints (no board, or a board without an iteration field) says "Issues" in the navigation, on Home's places, in the palette, on the Project page and in Settings ("Issues on start"). It says "This project has no board with an iteration field." with a "Pick a board" link.
- A project with sprints says "Sprint".

Workspaces and Add repo:

- A discovered workspace with a GitHub remote links to its owner's GitHub connection. With several connections of one owner, the one with a registered repository of that Shellie name wins. Otherwise it stays unlinked.
- Add repo returns to the screen the person came from (the Issues page row button and the picker link), on Back and after a successful add.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`.
- A review per task, and a review of the fixes for the Important findings (Home failing connection kind, rows keyed by item key).
- App walk: see the pull request.

## Rulings

- `team` stays a parameter of the Azure DevOps sprint calls, because the renderer sends it and Home asks for each of my teams.
- Home's pull request lists (reviews, team reviews, my pull requests) are empty for GitHub. They are built from Azure DevOps pull requests, and a GitHub version is new work.
- In the shared state name fallback, "Open" maps to todo. Without it an issue with no Status counted as doing.
- Closed rows show Closed or Removed unless the board has a done Status for them.
- One board read is shared by items and sprints.
- Rows are keyed by the item key, not by the bare number.
- The sprint scope of the picker is the open issues of the current sprint.
- After Add repo, the issue picked in the picker is not carried back to the New task screen.
- With several connections of one owner, the workspace is matched by the Shellie repository name, not the GitHub repository name.

## Known gaps

- Closed issues count toward the 2,000-item board read, so a board with many closed issues reaches the limit sooner.
- Home's pull request lists are empty for GitHub projects.
- Week is unchanged. It never used sprints.
- Not seen for real: the same list as step 2 (device flow to the end, an organization owner, single sign-on, a missing `read:org`).
