# System map, step 2: the map pass

**Goal:** the map follows the code: a brain job (`/map`) reads the project's repositories and fills the component pages' system map lines, by itself.

**Spec:** `docs/superpowers/specs/2026-12-10-system-map-design.md` (step 2, calls 1, 2, 5). Owner, 2026-12-10: "Yes do it please" to building it as a pass the brain runs by itself, not a bot.

## Decisions (Claude's)

- **The agent gets no access to the repositories.** Shellie copies the files that say how the system is built (infrastructure, compose, pipelines, settings without values) out of each repository's main clone, at its fetched base branch, into `.map/<repo>/…` in the brain's folder (git-ignored, removed after the job). The job runs as every brain job does: in the brain's folder, writing only there. Why: no new permission for either agent, the same on Claude Code and OpenCode, and Shellie can leave out what looks like a secret.
- Files are read with `git show <commit>:<path>`: the colleague's checkout is never touched.
- A repository is cited as `repo:<name>/<path>@<short commit>`.
- `brain/map.json` records, per repository, the commit the last pass read, and when it ran.
- Due: skills v13, "Keep the system map up to date" on, this computer runs the brain's automatic work, nothing pending for the brain, no pass in the last 24 hours, and a repository's commit differs from the record (or there is no record and there is something to read).
- "Update the map now" on the System screen runs it at once (updating older skills first, as Tidy now does).

## Global constraints

Nothing secret into the brain; Windows and macOS; only the owner's subscription and the brain's daily token cap; telemetry without names; `docs/telemetry.md` and a change note.

## Review focus

- A settings file with a connection string: its values never reach `.map/`.
- A repository with no clone, or a fetch that fails: skipped or read as last fetched, and said in the job's result.
- A huge repository: the number and size of copied files is capped.
- A failed or stopped job leaves no `.map/` behind and records nothing.
- A shared brain's member computer never runs the pass by itself.

## Tasks

1. Shared: job kind `map`, `MAP_TEMPLATES = 13`, `mapReady`, option `mapByItself`, the `brain/map.json` record.
2. `src/main/brain/mapFiles.ts`: which files count, copying them with values scrubbed, caps.
3. `src/main/brain/mapHooks.ts`: the job's prompt, the record after it, the pass.
4. Skills v13: `/map`, `.map/` ignored, the citation form in SCHEMA; the check leaves `repo:` citations alone.
5. Wiring: main, scheduler, `brain:map`, activity and job words.
6. Screens: "Update the map" on the System screen, the option under What runs by itself; telemetry rows.
7. Seen for real with a stand-in agent; change note; all checks.
