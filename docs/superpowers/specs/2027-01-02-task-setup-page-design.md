# The task setup page as four cards

Approved by the owner on 2027-01-02. Drawings: https://claude.ai/artifact/63HfgAiwG64ur6oHRA5UNB (version B; private).

## Why

The setup page (`src/renderer/screens/SetupScreen.tsx`) follows the looks but was never designed. The same facts are in "This task will…" and again in the steps, the last steps and Retry are below the fold at 1440×900, a failure is grey text, and the log has the most room while it is needed least. On 2027-01-02 the owner asked whether the page was stylized, and chose version B from three drawings.

The page is worth it: a setup took 26 s at the median on Windows (telemetry, 21 days up to 2026-12-27, before the apm step got faster).

## Goals

- You see at a glance what the task gets and how far it is. Each fact is there once.
- A failure and Retry are in sight without scrolling at 1440×900, and at 960×600.
- It works in Calm, Loud and Classic, light and dark, from the tokens and tiles that exist.

Not goals: changing what setup does, its order or its speed; New task; the task page; the steps of a bot's build.

It fails if a step that runs today can no longer be seen, or if the page needs styles per look.

## Approaches

- **A. Steps first**: one list of all steps, each with its fact. Least work, still a list to read.
- **B. Four cards**: Code, Work item, Brain, Agents. **Chosen by the owner.** Shows what the task gets and gives the brain its place; single steps and their times move to the log's fold.
- **C. In the task**: the task page opens at once with its tabs grey. No change of page, but it shows the least and touches the task page too.

## The page

From top to bottom, under the page header that is there now:

1. **One line that says what goes on**, with "You can leave this page. It goes on by itself." After a failure: what failed, in red, the step's own error under it, and **Cancel and remove** and **Retry** on the right.
2. **A bar with a piece per card**, in the card's state. Decoration: the cards say it in words.
3. **The cards**, in one row; two by two in a narrow window.
4. **Before you start**, when a long read bears on the work item (as now).
5. **Show what happens**: a fold, closed. Inside are all steps with their times (`StepList`, unchanged) and the log with Follow. It opens by itself on a failure.
6. **Back to My work**.

### The cards

| Card | Tile | Steps (`SetupStepDef.kind`) | Says |
| --- | --- | --- | --- |
| Code | `review` | `fetch`, `worktree`, `copy`, `node-modules`, `command`, `commands-wait`, and every step with a `workspaceId` | Latest code, branch, local files; a line for each other repository |
| Work item | `work` | `work-item` | The state it moves to, who it is assigned to |
| Brain | `brain` | `task-file`, `brain` | The brain's name, where the brief is written |
| Agents | `bots` | `apm`, `terminals` | Packages, the tabs it opens, the setup commands that run after that |

The facts come from the task's recorded summary (`task.setup.summary`), else from the steps' own details (older tasks).

A card's state, the first that fits: **Failed** (a step failed), **Busy** (one runs), **Look at this** (all ended, one with a warning), **Ready** (all done), **Started** (some done), **Next** (the first card with nothing done), **Waits**. "Started" is needed because the local files are copied after the work item moves.

A warning's text is on its card, in amber. Setup goes on after a warning, as now.

### What the top line says

Busy, by card: "Getting the code", "Updating the work item", "The brain is briefing your agents" ("Writing the brief" without a brain), "Starting your agents".

Failed, by step: "The latest code could not be fetched", "The branch and its folder could not be made", "The local files could not be copied", "The brief could not be written", "The terminals could not be opened"; for any other step "<its label> failed". The line under it is the step's own error. Shellie does not guess a cause. When git could not sign in, `GitAuthNotice` is there too, as now.

## Special cases

- **No work item**: no Work item card. **No brain**: the Brain card says "None for this project". **No repository**: the Code card says "A folder without a repository".
- **Reopening a finished task**: the same cards, only those with steps, with facts from the steps alone; the line says "Opening your task again", and the button is **Cancel reopen**, as now.
- **After Shellie was started again** a failed task has no steps: the cards show their facts without a state, under "Setup failed", with a plain **Retry**.
- **The steps cannot be read**: the message with Try again, in place of the cards, as now.
- Setup that ends well goes to the task at once, as now.

## What goes away here

- "This task will…" and its Edit links: the task is already being made. New task keeps them.
- **Cancel and remove** while setup runs: it was there but could not be pressed. It shows after a failure.

## How it is built

- `src/renderer/setupCards.ts`: a pure function from steps, summary and task to cards, states and the top line. Tested by itself, with every step kind, so a new kind without a card does not compile.
- `src/renderer/components/setup/SetupCards.tsx` draws them, with `ThingTile`; `SetupOutput.tsx` is the fold. It gets a 40 px size for the tile.
- `SetupScreen.tsx` keeps its events, retry and cancel, and loses its two columns. Styles go in `screens.css`, from tokens only.
- Nothing in the main process changes.

## Checks

- Tests for the function and for the page: busy, failed, warning, reopening, no work item, no brain, no repository, several repositories, after a restart. The tests that are there keep passing, except those on the summary card.
- For a screen reader each state is a word, and the failure is an alert.
- Photographs in the three looks, light and dark, at 1440×900 and 960×600; then a real task in the dev app, one that works and one with a failing fetch.
- `docs/wiki/Tasks.md` says what the page shows; a note goes in `docs/changes/`.

## Left to the builder

Spacing, the exact narrow width at which the cards go two by two, and how the bar moves.
