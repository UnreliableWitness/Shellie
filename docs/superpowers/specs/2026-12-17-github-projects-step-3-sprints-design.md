# GitHub projects, step 3: sprints from the board (short design)

Status: Claude's design, written unattended on 2026-12-17 after the owner said
"Fix all then do step 3". The parent design is
`2026-12-16-github-projects-design.md` (section Sprints, and "What step 2 left
for step 3"). It said steps 3 and 4 get a short design of their own.

## Intent

A GitHub project with a board should feel the same as an Azure DevOps project
on the Sprint page, the Project page and Home. The sprint is an iteration of
the board's iteration field (owner, 2026-12-16).

## What the code taught (step 2 and a map of today's code)

- `SprintsPart` is four methods typed as `AdoClient`'s own. Home does not use
  the tracker at all: `HomeService` takes an `AdoClient` through
  `TrackerRegistry.adoClient()` and drops GitHub connections.
- Week does not use sprints. It is built from Shellie's own tasks and already
  works for GitHub. The parent design's "Week from the board" needs nothing.
- The board read keeps open issues only, reads no iteration values and no
  parent. A sprint needs closed issues too (for done counts).
- The Sprint page for GitHub is an "Issues" list (open issues, no times).
- Cost per project on Home: a GitHub cost record has the repository as its
  project, so `connectionOf(organization, project)` never matches a GitHub
  connection.
- On the test board the iteration field gives `iterations` (current and
  future) and `completedIterations`, each with `id`, `title`, `startDate`
  (a date) and `duration` (days).

## Approaches

1. **Neutral sprints part, GitHub reads the board (chosen).** Retype
   `SprintsPart` with Shellie's own types (they already exist:
   `SprintIteration`, `Sprint`, `SprintRow`) and add the one Home query to it.
   GitHub implements it from one board read. Home goes through the tracker.
2. Keep Home on `AdoClient` and give GitHub its own Home service. Rejected:
   two Home code paths, against approach B of the parent design.
3. Read sprints through GitHub search (`iteration:` qualifiers). Rejected:
   search does not cover project fields reliably, and the board read is
   already shared and cached.

## The design

**The part.** `SprintsPart` becomes:

- `current(project) -> SprintIteration | null`
- `sprint(project, sprintId?) -> Sprint` (no id: the current one)
- `list(project) -> SprintIteration[]` (the sprints the Sprint page offers)
- `mine(project, sprints: SprintIteration[]) -> SprintItem[]` (my items in
  those sprints, for Home)

The Azure DevOps provider maps these to today's calls (`team` stays an Azure
DevOps detail inside `SprintIteration.team`; `allIterations` becomes what
`list` returns, as today). `TrackerRegistry.adoClient()` goes.

**GitHub sprints.**

- Sprints are the iteration field's iterations plus completed ones. `path` and
  `id` are the iteration id, `name` its title, `startDate` its start,
  `finishDate` start plus duration minus one day, `timeframe` from today.
  Current: the one whose dates hold today; else none.
- The board read also reads, per item, the iteration value of the stored
  iteration field, the issue's state (open or closed, and the close reason)
  and its parent issue number. Closed issues are kept in the board read; the
  open-issue callers filter.
- A sprint's rows are the board issues in that iteration, built into a tree
  by the existing `buildSprintTree` (parent issue as parent). Estimates and
  remaining work are null (no estimates on GitHub, parent design).
- `mine` is the board's issues assigned to me in those sprints.
- A board without an iteration field, or a project with no board: `sprints`
  is null. The Sprint page stays the "Issues" list, with the note "This
  project has no board with an iteration field." and a link to Settings ›
  Projects to pick one. The old note "Sprints from the board come in a later
  release." goes.

**Screens.**

- The Sprint page for a GitHub project with sprints is the normal Sprint page:
  sprint picker, rows, the time column from Shellie's own time. Estimate
  columns hide when no row has an estimate.
- Home includes GitHub projects: their sprints, up next, totals.
- The Project page's Sprint band and facts work from the same part.
- Cost per project: a record whose organization is `https://github.com/<owner>`
  belongs to the GitHub connection of that owner whose linked repositories
  include the record's project (repository name); with one connection for the
  owner, that one.
- Words: for a GitHub project without sprints the palette and Project page say
  "Issues" where they say "Sprint"; "Work items on start" reads "Issues on
  start" in a GitHub project's and repo's Settings.

**Left from step 2, done here.**

- An extra workspace with a GitHub remote is linked to its GitHub project by
  the same rule as Add repo.
- "Add its repository" returns to where the person came from (the issue
  list or the picker), not the repository's Settings.

## Non-goals

- Changing sprints on GitHub (moving an issue to a sprint). Shellie does not
  do that for Azure DevOps either.
- Estimates, capacity or burndown on GitHub.
- Raising the board read's 2,000-item limit.

## Checking it

Unit tests per part; then a walk in the dev app on the GitHub twin (board
"Shellie Test", Sprint 2 current with 13 issues, Sprint 1 completed) and an
Azure DevOps walk to show nothing changed there.
