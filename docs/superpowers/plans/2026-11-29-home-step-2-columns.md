# Home and Project, step 2: Home's columns and the Cost page

**Spec:** `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md`, "Your work", "Side column", "The Cost
page", and "Settled after the builder's read" (today's time and a task count per project from `home:stats`).

## Rulings for this step

- The nav's For you block still keeps its own lines: giving it the Needs you list needs Home's snapshot in the
  nav, whose hook rebuilds and polls; that is for step 3, with a snapshot read that does neither.
- Up next is one card for all projects (the spec: a card per project with items); one project is the common case.
- My pull requests keeps its one band (with Team reviews folded), now in the work column.

## Tasks

1. `home:stats` takes `today`; `HomeStats` gains `activeByTask` and a `tasks` count per `costByConnection` entry.
2. `CostScreen` (`{ kind: 'cost' }`, palette "Cost") holds `StatsBand` and both `BudgetBand`s.
3. `HomeSide`: AI cost this month in Shellie's tasks with a bar per configured budget ("Open Cost"); time today, the
   owner's and the agents' ("Open Week"); Places as a list (Sprint, Week, the project's brains, Dreams, Project,
   Secrets, Settings, Get started while the first steps are not done).
4. `TasksBand` as rows (tag, title, state, today's time, cost); `UpNextBand` its own card with "Open the sprint".
5. Home in two columns (the side under the work below 1000 px); `PlacesBand`, `MoreLinks`, `SprintsBand`, the
   stats and budgets leave Home. `daysLeft` moves to `homeView.ts`.
