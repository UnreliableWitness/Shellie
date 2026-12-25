# One project, defined by the brain (release A)

Step 7 of `docs/superpowers/plans/2026-12-25-one-story.md`, design
`docs/superpowers/specs/2026-12-25-one-project-design.md`. The rule: the brain says what the project is, Settings says
what is different on this computer.

## What changed

- **Overview** is the name of the app's Project page, in its title, on Home, in the palette and on the way back from
  Bots. "Project" now means the project itself.
- **Settings › Project** opens with that rule and the way to the brain (or "Make a brain"). "Project in the brain", a
  copy to read, is gone.
- **Settings › Repository**: in a project with a brain each of the eight settings is read first, with "Change for
  everyone" (the repository's card in the brain) and "Change on this computer". A value of this computer says "This
  computer only", shows what the project says and offers "Use the project's". The copied files keep their states and
  Reveal while they are only read. Without a brain it works as before.
- **The repository's card in the brain** names the settings this computer has for itself, with the way to them.
- **One form to make a brain**: `BrainNewScreen`, also from Settings, Overview, Bots and Dreams (`newBrain()`). Outside
  the first start it has no steps and ends on the new brain's Project tab.
- **One drawing of the repositories**: the graph on the Project page is gone; "See how they fit together" opens the
  brain's map. With it went the event `project.graph` and the lines for tasks that changed two repositories together.
- "Create .shellie.yml" is offered only in a project without a brain.

## How it works

`repos:config` gives the whole page as `page.settings`, so a value of this computer can show the project's beside it.
`project:settings` gives `here`, the fields this computer overrides. `PageField` holds the reading, the two buttons and
the project's value for all eight. `shared/projectGraph.ts` became `projectRepos.ts` and lost its edges.

## Verified

- Tests for each of the above. Settings (project and repository) and Overview looked at with made-up data, not in the
  running app.

## Known gaps

- The two buttons appear once the list of brains is read; until then the control shows for a moment.
- "Change for everyone" opens the repository's card, not the field.
- Release B: adding a repository into the project, the question to move `.shellie.yml`, one check of this computer.
