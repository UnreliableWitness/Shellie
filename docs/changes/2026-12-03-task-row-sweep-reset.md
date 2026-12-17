# The busy sweep on a task row no longer jumps back halfway

Asked for: the owner saw the busy glow on the left task list (`2026-12-02-task-list-row-glow.md`) "reset halfway
through".

## Why

`.navglow-busy` draws its sheen with a gradient 2.5 rows wide and slides it from `120%` to `-120%`. The background
repeated (the default), so a second copy of the sheen crossed the row in the same loop and stood mid-row when the loop
restarted: it jumped back from there each 4.5 s.

## What changed

- The sheen is `no-repeat` and slides from `117%` to `-17%`: one sheen enters just left of the row and leaves just past
  the right, the whole loop, with no copy (`shell.css`).
- The busy glow takes its phase from the clock when it mounts (a negative `animation-delay`, read once,
  `TaskNav.tsx`): a row whose busy state flickers off and on goes on where it was instead of starting over, and busy
  rows sweep together.

## Verified

typecheck, lint, oxfmt, TaskNav tests (new: the delay follows the clock and holds when the row is drawn again). The
position numbers were worked out from the gradient, not watched in the running app.
