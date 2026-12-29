# Switching project goes back to the last screen of that project

The owner, 2026-12-29: "When I switch between projects I want to end up on the last screen I was on before."

## What changed

- A switch (the switcher, the palette, Mod+Shift+O) goes to the screen last seen in that project: a task, a brain, a bot, Sprint, Cost
  and so on. Until now a page that every project has stayed on screen, and from any other page it went to the project's Home.
- My work is of no project, so it is never what a switch goes back to. A switch from it goes to the project.
- The first switch to a project has nothing to go back to: Sprint, Week, Cost, Dreams, Bots, Home, Settings and Secrets stay on screen
  as before; from any other page it goes to the project's Home.
- A task that is gone: the project's Home. A form (New task, a bot's form) does not come back; the page before it does. From a task's
  Finish page the task comes back.

## How it works

`store.ts`: `lastScreens` holds a screen per project. `leaving()` writes it on every step away from a page (`go`, `back`, `select`,
`switchProject`), under the project that page was of. `lastOf()` drops what was asked of a page once, such as a page to open in a brain.

## Verified

In the running app on macOS with two made-up projects: from a task, a brain, Bots and My work, to the other project and back.

## Known gaps

- Kept until Shellie closes, not on disk: after a start the first switch counts as the first again.
- The page inside a brain and how far it was scrolled do not come back; the brain opens on the view it was last on.
- The chips on My work still open the project's Home.
