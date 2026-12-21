# Every screen uses the full width (2026-12-21)

The owner saw that some screens stopped halfway a wide window (the Bots pages were the example) while others filled it.
Every screen was rendered at 1920 × 1080 and measured; the ones below stopped 390 to 990 px short of the 32 px page
margin and now reach it.

## What changed (styles only)

- **Page widths gone:** the Bots pages, bot and dream setup, Settings, Finish, Add a repository, Agents, This computer,
  Connect, Get started, Join a brain, a task's Brain tab, and the brain's Read landing, Long reads list, Ask, History,
  Project and Settle views, with the texts and boxes inside them.
- **Side panels** beside a main column (a bot's rules, "Dreaming is on") grow with it, to 520 px.
- **Finish** puts its sections two by two from a 1400 px window; heading and buttons keep the whole row.
- **Make a bot** puts the options of a section side by side where there is room (340 px each).
- **The Docs tab** fills its pane, and its type grows with the pane as in the brain's Read view (14 to 22 px), so lines
  do not get endlessly long.
- In Settings, a project's name in the list starts at the left again (it was stretched and centred).

## Rule for new screens

A page body has no `max-width`. Extra width goes to columns or to larger type. Only small things keep a limit: single
short fields, menus, notices, and side panels.

## Left as it is

- **A long read's text** keeps its reading column (40em): that is the design of the long reads
  (`docs/superpowers/specs/2026-11-11-brain-long-reads-design.md`).
- A review comment inside a diff (720 px): it sits between lines of code that scroll sideways.

## Verified

- The real screens with the test fixtures in headless Chrome, at 1920 × 1080 and at the minimum window (960 × 600), the
  latter compared with the old styles: no new overflow. Renderer tests, typecheck and lint.
- Not seen: Windows; the light theme; Sprint, Week, Cost and Secrets with data (they had no width limit and were not
  changed).
