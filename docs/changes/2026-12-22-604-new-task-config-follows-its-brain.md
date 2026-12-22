# New task follows its repository's settings through its own brain only

Issue #604, branch `agent/issues/604-new-task-rereads-repos-config-on-every-b`. Follows `2026-12-21-project-settings-in-the-brain.md`.

While a repository was picked, New task read `repos:config` again on every `brain:changed` of any brain (another project's sync, a job, a tidy or settle pass), with no throttle. Each read runs the commands gate and a config load, and for a repository without `.shellie.yml` also `RepoRegistry.refresh` and a store write. Main clears the shared page read on every `brain:changed`, so none of them was cached.

- The screen reads the repository's settings through `useProjectRead`, like the Project view: again when the repositories change or the brain of the repository's project changes (`projectBrainOf`, the rule `NewTaskCommandsLine` already uses), throttled to one read per 200 ms. A repository whose project has no brain hears no `brain:changed` at all; its settings cannot come from a page.
- `useProjectRead` takes `brainId: null` for that case (no brain); absent still means any brain.
- The first answer for a repository sets the branch to start from and ticks every command, as before; later answers keep what the person ticked and the branch they chose. An answer for a repository no longer picked is dropped.
- The first read moved from the load effect into the hook, so a repository is still read once when picked. When the brain list answers after that first read, the brain id changes and the settings are read once more.
- Any `repos:changed` now reads again (throttled), not only one that lists the picked repository: the hook does not look at the list.

What the screen shows is the same. No telemetry event changes.

## Not verified

- Not run in the real app, and not on Windows or a Mac; tested with the fake API.
