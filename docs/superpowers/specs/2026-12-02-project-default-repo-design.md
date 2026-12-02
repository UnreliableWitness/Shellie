# Default repository per project

## Why

The owner made a new project and every new task started on the wrong repository. New task began on the first repo of its list, and that list holds the project's repos and the repos linked to no project in the order they were added, so an older unlinked repo came before the project's own. Start on a work item row (Home's Up next, Sprint) began on the project's first-added repo, with no way to choose another.

## Goal

- A project can name the repository its tasks start on.
- Without that choice, a task starts on one of the project's own repos, not on a repo linked to no project.

Non-goals: starting a task from a work item row without New task when the project has several repos (the form still opens, with the default selected); a default for repos linked to no project; reordering repos.

## Approaches

1. **A setting on the project** (chosen): `defaultRepoId` on the connection, set in Settings › Project. Explicit, one value per project, and saved through the existing `connections:update`.
2. Remember the last repo a task was made in, per project: no setting, but the starting repo changes under the user.
3. A "default" flag on the repo: two repos of one project could both carry it.

The owner asked for a default they set, so 1.

## Design

- `Connection.defaultRepoId` (optional). `ConnectionPatch.defaultRepoId` sets it; `null` clears it.
- `startRepoFor(repos, connections, connectionId)` in `src/renderer/startTask.ts`: the default while it is still one of the project's repos (linked, not discovered), else the first linked repo, else none. A default that was removed or moved to another project is ignored when read; nothing cleans it up.
- New task starts on: the repo it was opened with, else `startRepoFor` for its project, else the first listed repo, else No repo.
- Home's Up next rows and the Sprint rows use `startRepoFor` where they took the first linked repo.
- Settings › Project › Repositories › "Default repository": a list with "First added (name)" and the project's repos; Reset clears it.
