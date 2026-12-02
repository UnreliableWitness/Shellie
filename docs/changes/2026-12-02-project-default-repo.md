# A project's default repository

Spec `docs/superpowers/specs/2026-12-02-project-default-repo-design.md`. The owner made a new project and every new task started on the wrong repository.

## What changed

- **Settings › Project › Repositories › Default repository** (new category, `ReposCategory`): a list of the project's repos, with "First added (name)" for no choice. It is stored as `defaultRepoId` on the connection and saved through `connections:update` (`null` clears it); saving a new token keeps it.
- **`startRepoFor`** (`src/renderer/startTask.ts`) answers which repo a start for a project begins on: the default while it is still one of the project's repos, else the first one added. New task, Home's Up next rows and the Sprint rows use it.
- **New task prefers the project's own repos.** Before, it started on the first repo of its list, which also holds repos linked to no project, in the order they were added: an older unlinked repo won over the project's own. That is the likely cause of the wrong repo in a new project. A repo New task is opened with (a repo card, a sprint row, a dream) still wins.
- A default that was removed, or linked to another project, is ignored when read and the setting shows "First added" again. The stored id is not cleaned up, so linking that repo back makes it the default again.

Stored format: `defaultRepoId` is optional on a connection in `connections.json`; nothing migrates and an older Shellie ignores it. No telemetry change.

## Verified

- Tests for the store (set, keep through another patch, a reload and a new token, clear), `startRepoFor`, the settings row and New task's starting repo.
- `npm run typecheck` and `npm run lint` clean (lint: warnings that were already on `main`).

## Known gaps

- Not seen in the running app, and not on Windows.
- A project with several repos still opens New task from a work item row; the default is only selected there.
- The Project page's own "New task" buttons and the `shellie start` path were not changed beyond what New task itself does.
