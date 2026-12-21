# The project report takes Git and Node from the setup check

Issue #589, branch `agent/issues/589-project-report-reads-git-and-node-versio`. Follows step 2b (`2026-12-21-project-computer-check.md`).

The project report's need lines for Git and Node read the version from the setup check's report, which every build already has. Before, the report read them a second time through its own ten-minute tool keep (`git --version`, `node --version`), so one fact had two answers that could disagree: the report could name another Node version than the setup list. The lines and sentences a person sees are the same.

- Git: the version is the Git line's detail. Node: `nodeVersion` (`src/main/setup/probes.ts`, beside `nodeMajor`) reads it from the Node line's detail ("Node 22.1.0, npm 10.0.0" gives 22.1.0). A line that is ok with a version compares as before; a missing line is "not on this computer" with the setup check's install; any other state, an ok line without a version, or no report is "could not be checked".
- Check again: the report asks the setup check to probe its Git and Node lines again (`recheck('git')`, `recheck('node')`) when a repository here needs them, beside the sign-in, under the same time limit. The setup list and the report update together. The dep `recheckSignIn(connectionId)` became `recheckSetup(id)`, which main wires to the setup check's `recheck`.
- The tool reader (`toolVersions.ts`) no longer knows Git or Node: `WAYS.node`, its git branch and its `findGit` dep are gone. The Azure CLI and the other table tools (.NET, Python, Java, Go, Docker) still use the ten-minute keep.
- A setup change forgets only the Azure CLI's kept version, since its line says the account, not the version. A changed Git or Node line already rebuilds the reports that read it.

A build runs two fewer processes when the keep has expired. No telemetry event changes.

## Not verified

- Not run in the real app, and not on Windows or a Mac; tested with fake runners and setup reports.
