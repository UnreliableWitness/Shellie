# Task list motion: a soft line for busy, waiting and done

Follows `docs/superpowers/specs/2026-12-01-task-list-motion-design.md` (plan
`docs/superpowers/plans/2026-12-01-task-list-motion.md`). The owner asked for tasks that are busy, done or waiting
for input to be animated in the left list, "visually soothing and appropriate", and picked the edge light (option B)
from three mockups.

## How it works

- Main: `TabActivity` (every agent state report, Claude's OSC 7501 and OpenCode's plugin) now keeps the list of agent
  tabs whose last state is `working`, tells it on change (`onWorking`), and forgets closed tabs through `retain`
  beside `attention.retain` on `tasks:changed` (killing a tab sends no exit); a tab that starts again (restart,
  retheme) leaves the list too. `main.ts` broadcasts it as
  `activity:working`; the renderer loads it once with the invoke of the same name (`useAttention`) and keeps it in
  the store as `working`.
- Renderer: `rowEdge()` in `src/renderer/taskMark.ts` picks one line per task, first that applies: broken (red,
  still), setting up or finishing (busy), a blocked agent or a PR's trouble (amber, breathes 3 s for 5 minutes then
  still, by `animation-iteration-count`, no timer), an agent that finished its turn and was not looked at (blue,
  draws in once), an agent at work (busy: a light glides along a faint line). A merged task gets no line.
- `TaskNav` draws it as `.navedge` in rows and in the collapsed rail (`shell.css`). The right-hand mark stays only
  where clicking it does something: the merged check and the amber dot of a PR's trouble. The tooltip and the rail's
  name say the line's state (`Claude Code is working`, `Claude Code finished`, what a blocked agent asks).
- The line sits 6 px in from the edge, 16 px tall, so it never covers or looks like the current row's 2 px accent bar
  at the very edge. Reduced motion (tokens.css) stills every line.
- Home, Project and the terminal tabs keep `taskMark` and their dots as they were.

## Verified

- `TabActivity.test.ts` (working list, change-only listener, exit, retain), `taskMark.test.ts` (`rowEdge` order,
  foreign terminals, merged, finished task), `TaskNav.test.tsx` (lines in rows and rail, current row, PR dot kept;
  old dot tests rewritten to the lines), `App.test.tsx` start-up channels. Renderer and main suites, typecheck, lint.
- Dev app (macOS, fresh data folder, tasks injected into the store over CDP): busy, waiting, done and broken rows in
  dark and light, a current row with its bar beside the busy line, the collapsed rail; computed animations
  `navedge-glide`, `navedge-breathe`, `navedge-draw`, none for broken.

## Known gaps

- Not seen with real agents running; the working state comes from the same reports the PR draft already relies on.
- Done shows only while "Notify when an agent finishes" is on (Settings > Appearance, default on): the attention
  tracker keeps finished turns only then, as for the tab dot.
- An animation restarts when the list remounts (collapsing the sidebar, a reload), so waiting breathes another
  5 minutes after that.
- The rail line on a hovered or current row (painted above the button by `z-index`) was not looked at in the app.
- The busy glide animates `background-position`, which repaints the 2x16 px line every frame while an agent works.
- When an agent is blocked and the PR has trouble too, the row tooltip leads with the agent's ask; the PR's story is
  on the amber dot's own tooltip.
- Windows not run.
