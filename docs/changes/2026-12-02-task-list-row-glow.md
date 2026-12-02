# Task list motion: row glow instead of the edge line

Follows up `2026-12-01-task-list-motion.md`. The owner tried the edge light (option B) and found it "only a little
stripe on the left of the task", not what they expected, and asked to try option C from the same mockups
(https://claude.ai/artifact/7mffgpc3ELo81pQwaTe4iZ): the row itself carries the state.

## How it works

- `rowEdge()` and its order are unchanged (broken, setting up or finishing, blocked agent or PR trouble, finished
  turn, agent at work). `TaskNav` now draws it as `.navglow` instead of `.navedge`: a layer filling the whole row
  (and the whole rail item), under the row's content (the row isolates, the glow is `z-index: -1`).
- Busy: a faint sheen drifts across the row (4.5 s, linear, endless).
- Waiting: the row warms and cools with amber (3.6 s) for about 5 minutes (83 iterations, no timer), then rests
  with a faint amber tint.
- Done: the row flashes blue once (1.6 s), then rests with a faint blue tint, so it still says "finished" after the
  flash (the mockup kept a dot for that; the list has no dot for done any more).
- Broken: a still, faint red tint.
- Tints are `color-mix` of the theme's `--warn`, `--link`, `--red` and `--text`, so dark and light both follow the
  theme. Reduced motion (tokens.css) stills it all and keeps the tints.

## Verified

- `TaskNav.test.tsx` (classes renamed; the CSS test now checks the glow fills the row and sits under its content),
  `taskMark.test.ts`, typecheck, lint.
- Dev app (macOS, fresh data folder, five blank tasks, states set in the store over CDP): busy, waiting, done and
  broken rows plus a current row, dark and light, and the collapsed rail; computed animations `navglow-sweep`,
  `navglow-warm`, `navglow-flash`, none for broken; the sheen moved between two screenshots.

## Known gaps

- Not seen with real agents running, nor on Windows.
- The current row's own background and the glow add up; a current row that is also busy/waiting looks a shade
  stronger than the others.
- The busy sheen animates `background-position` over the whole row, a bigger repaint per frame than the old 2x16 px
  line.
