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

- **The agent never gets the repositories.** Shellie copies the files that say how the system is built into `.map/<repository>/` inside the brain (`src/main/brain/mapFiles.ts`): Bicep, Terraform, compose files, Dockerfiles, pipelines, parameter files, `appsettings*.json`, `host.json`, Helm charts, Kubernetes manifests, the root README. Never `.env*`, `local.settings.json`, `*.tfvars`, certificates, keys, or a file with `secret` in its name. A file name with a backslash, a colon, `..` or a control character is never read, and every file is checked to land inside its repository's folder before it is written. `.map/FILES.txt` lists what was laid out, so the agent opens the files by path (a git-ignored folder is not something its search shows). At most 120 files per repository, 60 kB per file, 3 MB in all.
- Files are read with `git show <commit>:<path>` from the repository's fetched base branch: nobody's checkout is touched. When the fetch fails the last fetched state is read and the job's result says so; a repository that is not on this computer is left out and named.
- Before a file is laid out, `scrubbed()` takes out: values of settings named like a password, secret, token, credential, connection string or anything ending in `key` (also inside a line, after `param`/`var`/`ARG`/`ENV`, in compose lists, and on a `value`/`default` line that follows the name, as in ARM parameters, pipeline variables and Terraform variables); the login in any `scheme://user:password@host`; `--password`-like flags; `Authorization` headers; private keys, also when cut off; and values shaped like a key. A Kubernetes `Secret` is laid out empty. Hosts, ports, names and database names stay.
- A repository is laid out, cited and recorded under a plain folder name (`mapNames`): odd characters become `-`, names Windows reserves get `repo-` in front, and two repositories with the same name get `-2`.
- `.map/` is git-ignored and removed before the job's commit and after a failed or stopped job. A map job that fails after its agent started has its half-written pages put back, as a tidy has.
- `brain/map-attempt.json` (git-ignored, this computer only) remembers the last try: after any try, however it ended, the pass waits a day; when the repositories held nothing for the map, it waits until one of them moves. The pass looks where the repositories are at most once an hour.
- The System screen shows beside the button what the last update had to say (a repository that was not on this computer, why it failed). On skills older than v13 the button reads "Update skills and the map".
- `brain/map.json` records the commit read per repository and when; it is committed with the pages. The pass (`src/main/brain/mapHooks.ts`) compares it to where the repositories are now.
- The project's repositories are the ones linked to the brain's connection, not the ones Shellie only found through a session.
- The job runs like every brain job: on the brain's agent and model, under the daily token cap, on the owner's subscription.

## Verified

- Unit tests: which files count, scrubbing, caps, a repository that is missing or cannot be fetched, the prompt, the record, when the pass is due, the scheduler, the handler, the skills, the switch, the button, code citations on the map.
- In a dev app with a stand-in agent and a sample repository: Update the map laid out `infra/main.bicep` and `appsettings.json` with the account key replaced by `[removed]`, the pages appeared on the map, the agent was given `.map/FILES.txt`, `.map/` was gone afterwards, `brain/map.json` held the commit and was in the job's commit, a second run after the repository moved recorded the new commit, and a project without repositories said so without running the agent.
- `npm test`, typecheck, lint.

A fresh reviewer went over the branch; its two critical findings (secret forms that slipped through, a Windows file name that could leave the folder) and eight important ones were fixed with tests.

## Known gaps

- No real agent has run `/map`: how well Claude or OpenCode reads infrastructure files and matches parts to existing pages is unseen. The first real run on a real project is the check that matters.
- The pass running by itself (the scheduler's 15-minute check) is covered by tests only.
- Windows: not run there. The file reading is plain git; paths are joined with the platform's separator when laid out.
- Only files that match the list are read. Flows that only show in application code (an HTTP call in a source file) are not seen.
- Scrubbing works on names and shapes, not on understanding the file: a secret under an innocent name (`"Jwt": { "Value": … }`), or in a form not listed above, is laid out for the agent and so reaches the model provider. Shellie never commits `.map/`; only the skill text keeps such a value off a page. In the other direction it removes some harmless values whose name looks secret (`tokenEndpoint`, `secretName`, `partitionKey`).
- When the base branch is not there, the repository's current branch is read (shared with the bots' `baseOf`).
- A repository capped at 120 files is not said to be capped. Sizes are checked after git hands the file over.
- `brain/map.json` and `.map/` are not in the agents' deny rules; the skill text tells the agent to leave them.
- `build/` and `out/` folders are skipped, so a pipeline kept there is not read.
- The agent decides how to match code names to pages; a wrong match needs "Something is wrong here".
- Step 3 (reading Azure) is not built.
