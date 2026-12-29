# Home is the project's page, and the dashboard is My work

The owner, 2026-12-29: "When I click on the home I always expected the project home but in fact it is the main dashboard. It's also
hard to get to the project home." They chose this over making the project's name a link, and over one page for both.

## What changed

- The first line of the left bar is **My work**: the page Shellie opens on, with Needs you, tasks and pull requests across every
  project. It was called Home. What is on it did not change.
- Under the project's name there is now **Home**: the project's page, called Overview until now. It was reached only from the chips
  and the Places list on the dashboard, and from the palette. With one project there is no switcher, but the line is there.
- **Mod+Shift+H** opens the project's Home, or My work while there is no project. My work has no key of its own.
- Switching project from a page that belongs to one project (a task, a brain, a form) goes to the other project's Home, not to the
  dashboard.
- The palette finds both under their old names ("overview", "dashboard").

## How it works

The screens keep their kinds in the code: `home` is My work, `project` is the project's Home. Comments and telemetry (`home.clicked`,
`home.refreshed`) say Home for My work. `project.open` has `from: nav` again.

## Verified

In the running app on macOS with made-up projects, dark: the lines and what they open, the key, and the narrow bar.

## Known gaps

- Windows and one project alone were not looked at in the running app (tests cover the single project).
- A brain has a Home tab too. It stands inside the brain's page, so its name stayed.
- One more line in the left bar, so one task fewer fits.
- The pictures in `docs/screenshots` still show the old names.
