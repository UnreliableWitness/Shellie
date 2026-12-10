# System map, step 2: the map follows the code

Follows `docs/changes/2026-12-10-system-map-step-1.md` and the spec `docs/superpowers/specs/2026-12-10-system-map-design.md` (step 2). Plan: `docs/superpowers/plans/2026-12-10-system-map-step-2.md`. Owner, 2026-12-10: "Yes do it please" to building it as a pass the brain runs by itself, not a bot.

## Why

Step 1 drew the map from what the component pages say, and the pages only said what somebody had added to the brain. The project's repositories state most of it already: which parts are deployed, what they are called per environment, what connects to what.

## What it does

- A new brain job, the map pass (`/map`, skills v13), reads the project's repositories and writes the system map lines on the component pages: kind, parent, flows, names per environment. It writes a short new component page for a part no page is about.
- It runs by itself: at most once a day, when one of the project's repositories has moved since the last pass (or there has never been one). The switch is "Keep the system map up to date" under What runs by itself, on by default. On a shared brain only the keeper computer runs it by itself.
- "Update the map" on the System screen runs it at once (older skills are updated first, as Tidy now does).
- A fact from the code cites its file as `repo:<repository>/<path>@<commit>`. The map's strip says "Known from the code: web/infra/main.bicep"; it is text, not a link.
- What the code states counts as stated. What the agent only works out is marked `known: inferred` (drawn dashed, as in step 1). It never replaces a line a source or a person stated, and never removes a line because the code does not show it.

## How it works

- **The agent never gets the repositories.** Shellie copies the files that say how the system is built into `.map/<repository>/` inside the brain (`src/main/brain/mapFiles.ts`): Bicep, Terraform, compose files, Dockerfiles, pipelines, parameter files, `appsettings*.json`, `host.json`, Helm charts, Kubernetes manifests, the root README. Never `.env*`, `local.settings.json`, `*.tfvars`, certificates or keys. At most 120 files per repository, 60 kB per file, 3 MB in all.
- Files are read with `git show <commit>:<path>` from the repository's fetched base branch: nobody's checkout is touched. When the fetch fails the last fetched state is read and the job's result says so; a repository that is not on this computer is left out and named.
- Before a file is laid out, values of settings named like a password, secret, token, key or connection string become `[removed]`, as do values shaped like a key.
- `.map/` is git-ignored and removed before the job's commit and after a failed or stopped job.
- `brain/map.json` records the commit read per repository and when; it is committed with the pages. The pass (`src/main/brain/mapHooks.ts`) compares it to where the repositories are now.
- The project's repositories are the ones linked to the brain's connection, not the ones Shellie only found through a session.
- The job runs like every brain job: on the brain's agent and model, under the daily token cap, on the owner's subscription.

## Verified

- Unit tests: which files count, scrubbing, caps, a repository that is missing or cannot be fetched, the prompt, the record, when the pass is due, the scheduler, the handler, the skills, the switch, the button, code citations on the map.
- In a dev app with a stand-in agent and a sample repository: Update the map laid out `infra/main.bicep` and `appsettings.json` with the account key replaced by `[removed]`, the pages appeared on the map, `.map/` was gone afterwards, `brain/map.json` held the commit and was in the job's commit, a second run after the repository moved recorded the new commit, and a project without repositories said so without running the agent.
- `npm test`, typecheck, lint.

## Known gaps

- No real agent has run `/map`: how well Claude or OpenCode reads infrastructure files and matches parts to existing pages is unseen. The first real run on a real project is the check that matters.
- The pass running by itself (the scheduler's 15-minute check) is covered by tests only.
- Windows: not run there. The file reading is plain git; paths are joined with the platform's separator when laid out.
- Only files that match the list are read. Flows that only show in application code (an HTTP call in a source file) are not seen.
- Scrubbing works on names and shapes; a secret under an innocent name in a parameter file would be laid out for the agent (never committed by Shellie, but the agent could read it). The skill forbids writing such values.
- The agent decides how to match code names to pages; a wrong match needs "Something is wrong here".
- Step 3 (reading Azure) is not built.
