# Repositories go into the project (step 7, release B)

After `2026-12-25-one-project-defined-by-the-brain.md`, design
`docs/superpowers/specs/2026-12-25-one-project-design.md`. A repository added on one computer is known to the whole
project at once, nothing of Shellie is written into it, and one place says what a computer still needs.

## What changed

- **Add a repository**, in a project with a brain: "Add it to the project, for everyone" (ticked) with what the team
  does with it. Its page is made and the settings shown go on it: the proposal, or those of a `.shellie.yml` that is
  there. No file is offered. Adding with the tick accepts the commands on this computer, and the page says so.
  Unticked, only this computer knows the repository.
- **Needs you** asks once per repository of the project in front: "web's settings are still in its .shellie.yml. Move
  them into the project?" Look opens its card, where the preview and the move are. × keeps the file and never asks
  again (`keepShellieYml` in the settings); the move stays on the card.
- **One check of this computer**: Settings › This computer, and the page behind Home's Fix, list per project with a
  brain what it still needs here. The card on Brain › Project also says when git, or your name and email in it, is
  missing.

## How it works

`addToProject.ts` uses the calls the brain's Project tab has: read the view, save the repository's page, save or move its
settings. If the project refuses, the repository stays added here and a notice says why. `useMoveNeeds` asks
`project:settings` for each repository with a `.shellie.yml`; one without a page in the brain is not asked about.

## Verified

- Tests for each of the above. Not run for real: a repository added to a brain that is shared.

## Known gaps

- A team where nobody added the project's own page yet gets the repository's page alone; the project's follows from
  Brain › Project as before.
- × is per computer: a colleague is asked on theirs until someone moves the settings.
- Moving is one repository at a time.
