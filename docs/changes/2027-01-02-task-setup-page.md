# The task setup page as four cards

The owner asked on 2027-01-02 whether the setup page was stylized, and chose four cards from three drawings. Design: `docs/superpowers/specs/2027-01-02-task-setup-page-design.md`.

## What changed

- The page shows what the task gets in four cards with their tiles: Code, Work item, Brain, Agents. Each says how far it is; a warning is on its card.
- One line on top says what goes on. After a failure it says what failed, in red, with the step's own error and Retry and Cancel beside it.
- All steps, their times and the log are behind **Show what happens**, which opens by itself on a failure.
- "This task will…" with its Edit links is only on New task now. Cancel and remove shows only after a failure; before, it was there but could not be pressed.

## How it works

`src/renderer/setupCards.ts` makes the cards and the line from the steps, the summary recorded with the task and the task. A new kind of step does not compile without a card. The local files are copied after the work item moves, so Code can be "Started" while Work item is busy. Nothing in the main process changed.

## Verified

- Tests of each state, each failure and the special cases: no work item, no brain, no repository, another repository, reopening, after a restart.
- The real app on macOS with a scratch repository: a slow fetch, a remote that is gone, and a retry after it is back.
- Photographed on made-up data in Calm, Loud and Classic, at 1440×900 and 960×600.

## Known gaps

- Not seen on Windows.
- A setup that ends well goes to the task at once, so a warning on the last card is seen for a moment only; it was so before.
- After a retry the main process takes a step that warned as done. An open page keeps the warning; a page opened later says Ready. It was so before.
