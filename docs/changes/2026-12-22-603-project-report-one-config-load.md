# The project report loads each repository's settings once per rebuild

Issue #603, branch `agent/issues/603-project-report-loads-each-repository-s-c`.

On each rebuild (every brain commit of its brain) the project report went over the connection's repositories twice: once for "commands wait" and once for "local files". Each pass loaded the repository's effective config again, which parses every repository page and reads the folder's remote. So a brain commit cost two config loads per repository, and main held the "is this the connection's brain" check twice.

## What changed

- `ProjectReportDeps.commandsWait` and `localFiles` are now one dep, `repoSettings(repo, brainId, pages)`, which answers `{ wait, localFiles }`.
- In main it checks the brain once, runs the commands gate once, and takes `copy` from the config the gate already loaded. No second `loadEffectiveConfig`.
- The report makes one pass over the folders, with one time limit per repository. When that read fails or times out, both "could not be checked" lines are shown for the repository.
- The gate loads leniently. When the repository's file or page cannot be read (`fileError`), `localFiles` is `null`, and the report keeps showing "Which local files … could not be checked", as the strict load did before.
- The report's lines, ids, wording, order and fixes are unchanged.

## Not in this change

Caching the config across rebuilds, and `pageSettingsOf` parsing every page for each repository. New task reading `repos:config` again is #604.

## Not verified

Only unit tests. The app was not run, and nothing was tested on Windows. One small difference: before, a repository whose commands check worked but whose local-files check failed showed only the local-files line. Now one failed read shows both "could not be checked" lines.
