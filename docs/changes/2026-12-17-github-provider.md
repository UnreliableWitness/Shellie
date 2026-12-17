# The GitHub provider, not yet reachable

Step 2 of GitHub projects, first half (`docs/superpowers/specs/2026-12-16-github-projects-design.md`; plan `docs/superpowers/plans/2026-12-17-github-projects-step-2-core-loop.md`, Tasks 1 to 8). The app gains everything a GitHub project needs behind the screens. No screen can connect a GitHub project yet; the next pull request adds connecting (in Settings and in Get started) and the issue picker. Nothing changes for an Azure DevOps project.

## What changed

The tracker, ready for a second provider:

- `TrackerError` (`src/main/trackers/TrackerError.ts`) is the error the screens classify (signed out, not found, unreachable). `AdoError` extends it, so every Azure DevOps error is classified as before.
- The pull request calls a task makes take neutral arguments: `pulls.create` takes the item's key, and `pulls.state` reads a known pull request. `Tracker.sprints` may be `null`, and the sprint channels then answer "no sprint".
- One item-key derivation (`keyOf` in `src/shared/itemKey.ts`). The provider is always given, never guessed as Azure DevOps.

The GitHub provider (`src/main/trackers/github/`, `GitHubTracker.ts`):

- `GitHubClient`: REST and GraphQL over `fetch`, to `api.github.com` only. It follows paging only on that host. A 401 and GitHub's single sign-on 403 are "signed out", a rate limit says when to try again, and a broken answer is an error, not an empty list.
- A connection's `github` block holds the owner, whether it is an organization or a user, and the board (optional). `organizationUrl` is `https://github.com/<owner>`, and `project` is the board's title or the owner.
- `items`: the board's open issues, or the open issues of the project's repositories when there is no board. Draft items, pull requests and other owners' issues are left out. The type is the organization's issue type, else `Bug` for a `bug` label, else `Issue`. A state's category comes from the board's Status option names. Start sets the Status, adding the issue to the board first when needed, and adds the assignee. `task.md` gets the issue's title, labels, body and comments.
- `pulls`: find, create, state and link. A pull request for an issue ends its description with `Closes <owner>/<repo>#<n>`. The chips' pulse is one GraphQL query for every task of a connection in a refresh, at most 20 a query. An unknown `mergeable` keeps the last known conflict.
- `repos`: who am I, probe, the owner's repositories.
- Bots, builds, marks and the wiki answer "… for GitHub projects come(s) in a later release." `sprints` is `null` (step 3).

Around it:

- Git gets the project's token as a header for `https://github.com/<owner>/` remotes (https only). With two projects of one owner, the repository's own project wins.
- Add repo links a GitHub remote to the project of the same owner, or lists the candidates when there are several (the screen uses this in the next pull request).
- Cost records of a GitHub project have organization `https://github.com/<owner>` and project the issue's repository. The record format does not change. A GitHub task records no estimate baseline.
- Home leaves GitHub projects out until step 3. Bots, the Azure DevOps wiki import and "share through the project" are not offered for a GitHub project, and say so.
- Telemetry scrubs GitHub owners, board titles and issue repositories.

## Small differences for Azure DevOps

- A task whose project was removed no longer guesses Azure DevOps for its estimate: Home and the task's Time panel show no estimate for it.
- The Bots page's error for a missing connection reads "The connection is not there".

## Verified

- `npm run typecheck`, `npm run lint`, `npm test` (642 files, 9,325 tests).
- A review per task, one of the eight tasks together, and a scoped review of its fixes.
- The real app on the Azure DevOps test project, to show nothing changed (results on the pull request).
- On real GitHub: the device flow is switched on for Shellie's OAuth App, and creating a ref under `refs/shellie/...` works once and is refused the second time.

## Known gaps

- Nothing on GitHub was driven through the app yet: that needs the connect screen (next pull request), which ends with a walk on the GitHub test twin.
- Not handled yet, and planned: a single sign-on or missing-scope answer still reads as a rejected token; a GitHub task without an issue records Shellie's folder name as its cost project; "Assigned to me" checks only the first assignee.
- Not planned in step 2: an extra workspace with a GitHub remote is not linked to a project (`WorkspaceDetector`); Home's cost per project for GitHub (step 3).
