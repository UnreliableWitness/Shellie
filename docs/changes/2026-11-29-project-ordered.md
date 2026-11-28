# Project, ordered

Date: 2026-11-29. Step 3 of `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md` ("Project");
plan `docs/superpowers/plans/2026-11-29-project-step-3.md`. Follows `2026-11-29-home-columns.md`.

## What changed

- **Five facts at the head** (`screens/project/ProjectFacts.tsx`), each leading into its page:
  - Sprint: days left (or its name), "n of m done"; opens Sprint.
  - Tasks: open, and how many wait for the owner (the nav's mark); opens the first that waits. With none waiting it
    is plain text, not a button.
  - AI cost this month in the project, and its tasks; opens Cost.
  - Brains: the pages of the project's brains, "Something new to read"; opens that brain (or the first, or Project
    settings › Brains when there is none).
  - Dreams: how many to review, "Nothing to review", or "Off" with "Set up" (opens Let Shellie dream).
  - A fact still loading shows a dash.
- **Two columns**: the sprint and "Recently finished" (`RecentlyFinished.tsx`: the last five finished tasks with
  day, cost and their pull request link, out of the Brains band); the brains and the repositories. Under 1000 px
  one column.
- **Repositories as a list**: name, open tasks, "setup ready" or "no .shellie.yml"; a row opens the repository's
  settings. "Show as a graph" brings the old graph, remembered (`shellie.project.reposView`).
- `useSprint` shares one request per project between its readers (the facts and the sprint band asked twice).
- Telemetry: `project.fact` (`docs/telemetry.md`).

## Rulings (Claude's)

- The brains keep their cards (Ask, Browse, Drop a file, join offer); the spec's brain rows come with the sweep's
  brain project.
- No Dreams card in the right column: the Dreams fact says what waits and leads to Dreams; a card would repeat it.
- "All finished tasks" is not offered: the nav's Done list and its palette command lead there.

## Verified

- `npm run typecheck`, `npm run lint`, the renderer tests (2217).
- A fresh review: its three important findings fixed (Dreams never said Set up; €0.00 and "Nothing to review" while
  loading; the sprint asked twice), and the Tasks button that did nothing, the pull request link read as "!9", the
  strip's dividers on wrap, the tests checking labels not values.
- In the running app on macOS, dark and light, 1440 and 900 px, no AI runs: every fact's value and click, Recently
  finished with pull request links, the repository list, its row, the graph switch remembered, one column at 900 px.
  That check found the repositories' head squeezed into stacks in the narrow column; fixed after it.

## Known gaps

- The fixes after the review and the app check were not seen in the app; Windows was not run.
- Brain page counts are asked by both the facts and the brains band (light calls, doubled).
- Pull requests of a task's extra workspaces are not listed in Recently finished.
- At 900 px the header's New task sticks out by 12 px (older than this change).
