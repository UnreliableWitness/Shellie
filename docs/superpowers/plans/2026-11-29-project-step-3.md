# Home and Project, step 3: Project, ordered

**Spec:** `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md`, "Project".

## Rulings for this step

- Built on step 2's branch (pull request #414), so the two can be merged in order.
- The brains keep their cards (with Ask, Browse, Drop a file and the join offer); the spec's rows with
  "shared" and Ask/Add come with the brain project of the sweep.
- "All finished tasks" is not offered: the nav's Done list and its palette command already lead there.
- The nav's For you block is still its own (see step 2's ruling).

## Tasks

1. `ProjectFacts`: five facts, each a button: the sprint (days left, items done of all), tasks (open, how many wait,
   from the nav's mark), AI cost this month in the project (and its tasks), the brains' pages (and what is new to
   read), dreams (to review, or what is next; "Set up" when dreaming is not set up).
2. `RecentlyFinished` in the work column: the last five finished tasks with their pull request, day and cost; out
   of the Brains band.
3. Repositories as a list (open tasks, setup ready or "no .shellie.yml" leading to the repo's settings), the graph
   behind "Show as a graph", remembered.
4. Two columns: Work (the sprint, recently finished) and What the project knows and runs on (brains,
   repositories, dreams); under 1000 px one.
