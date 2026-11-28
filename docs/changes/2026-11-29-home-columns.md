# Home in two columns, and a Cost page

Date: 2026-11-29. Step 2 of `docs/superpowers/specs/2026-11-28-home-project-ordered-design.md` (the owner's
"ordered and focused" Home and Project); plan `docs/superpowers/plans/2026-11-29-home-step-2-columns.md`. Builds on
`2026-11-29-home-needs-you.md`.

## What changed

- Under Needs you, Home is two columns; under 1000 px the side goes under the work.
- **The work (wide):**
  - **My tasks** as rows: tag, title, what the task waits for in the nav's words (amber when it waits for the
    owner or is broken, green when merged; its status otherwise), time today, cost. With none: "No open tasks"
    and New task.
  - **Up next**: up to five sprint items without a task, with Start; its head names the soonest sprint and its
    days left, with "Open the sprint".
  - **My pull requests**, with Team reviews folded, now the column's width.
- **The side (300 px):**
  - **AI cost · this month**: the amount in Shellie's tasks, a bar per budget that is set (its share, red over
    the amount), the line "Budgets count all use this month, not only tasks", and Open Cost.
  - **Time · today**: the owner's and the agents', with Open Week.
  - **Places** as a list: Sprint, Week, the project's brains ("Something to read" when there is), Dreams (how many
    to review), Project, Secrets, Settings, and Get started while the first steps are not done.
- **A Cost page** (palette "Cost", Open Cost; it stays on a project switch, like Week) holds the Stats band and the
  Claude and Copilot budget bands, with the capture-off line, that left Home.
- Gone from Home: the Places tiles, the quiet links, My sprints (its figures are on the Sprint page), the Stats
  and the budget bands.

## How it works

- `home:stats` takes `today` (from midnight); `HomeStats` gains `activeByTask` and a `tasks` count per
  `costByConnection` entry (`src/main/home/homeStats.ts`). Home asks for today once and gives it to My tasks and
  the side.
- `HomeSide` (`components/home/`) reads the budgets with `useBudget`, so the bars follow `budget:changed`.
  `TasksBand` takes its word from `taskMark` and the nav's `useSignals`; `UpNextBand` is its own card; `upNext`
  says each item's sprint. `daysLeft` moved to `homeView.ts`. `PlacesBand` and `SprintsBand` are gone.
- Telemetry (`docs/telemetry.md`): the screen `cost`; Places rows' bands; `sprint` is no longer sent.

## Rulings (Claude's)

- The nav's For you block keeps its own lines; giving it the Needs you list needs Home's snapshot read in the nav
  without the rebuild and poll Home's hook does.
- One Up next card for all projects (the spec: a card per project with items).

## Verified

- `npm run typecheck`, `npm run lint`; the renderer tests (2213) and the main tests for Home's stats pass.
- A fresh reviewer read the change: its important findings are fixed (budget bars that never refreshed;
  telemetry not updated; the state word from the task's status, not the nav's mark; Up next without its sprint
  and days, and capped at three; no change note), and so are the double `today` query, the meter over 100 %,
  Dreams' plural, the brain's "Something to read", the dash for no cost, New task when empty, Cost on a project
  switch.
- In the running app on macOS, dark and light, no AI runs: the layout at 1440 and 900 px, a task row with time
  today, Up next with two sprint items, My pull requests, the cost and a €100 Claude budget, today's time, all
  eight Places, Open Cost and Open Week, the Cost page with its switch and capture-off line. That check found
  Cost missing from the palette, the over-budget bar in blue and the budget next to the tasks' amount reading as
  the same figure, and My pull requests at half width; all fixed after it.

## Known gaps

- The fixes after the review and the app check were not seen in the app. Windows was not run.
- A failed sprint load leaves no trace on Home (Up next hides when it has no items); the Sprint page says it.
- A task row does not name its project; with several projects two rows can look alike.
- Most of the new tests were written with their code, not seen failing first.
