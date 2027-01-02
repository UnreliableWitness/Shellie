# Add project reads the brains once per check

Issue #810, branch `agent/issues/810-add-project-checks-reread-every-brain-s`. Picking 5 repositories with 6 GitHub projects read
every brain's pages 30 times, and every check ran `git remote get-url` on all registered repositories again.

## Why

`projectOf` (`src/main/projects/addProject.ts`) asked each GitHub project's brain what it works on, and it ran once per repository
checked. `addProject:state` answered one repository per call, and the renderer called it once per clicked row and once per
repository a project began with, again on every change of the repository list.

## How it works

- `AddProjectDeps.worksOn` replaces `listed`: the same "who works on what" map `worksOn()` in `src/main/ipc/handlers.ts` already
  builds. `check` reads it once, next to `registered()`, and `projectOf` is a lookup on it (`madeWith` first, then the projects
  whose brain works on it, `into` first).
- `addProject:states(owner, names)` replaces `addProject:state`: one brain read and one git pass for all names, answers in the order
  of the names. `useProjectHere` asks once for all repositories a project began with; ChooseRepositories asks for the clicked row.
- `repositoriesStarted` moved to `src/shared/repositoriesStarted.ts`; `useProjectHere` uses it instead of its own copy.
- Users see the same answers. Nothing is kept between calls.

## Verified

- Unit tests in `addProject.test.ts`: an add of three repositories with two GitHub projects and `addProject:states` for three names
  each read the brains once and each registered folder's remote once, with the same answers (case-insensitive names, a repository
  only a brain names, `into` first when two brains work on it). `SetUpProject.test.tsx` checks one call for both repositories a
  project began with.

## Known gaps

- Not run in the app; not tested on Windows.
