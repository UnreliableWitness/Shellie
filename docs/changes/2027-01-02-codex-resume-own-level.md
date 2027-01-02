# Resume an older Codex conversation after changing what Codex may do

Follows `2026-12-26-codex-briefed.md`.

## What went wrong

Someone added `--sandbox danger-full-access` to a repository's Codex command while a task was under way. In the new tab, `/resume` of the earlier conversation failed: "Could not load saved permission profile `shellie-<task id>`: default_permissions requires a `[permissions]` table."

Codex keeps the name of the permissions with each conversation. With a level in the start command, Shellie left those permissions out of the task's file, so the name pointed at nothing.

## How it works now

- The permissions stay in the task's file when the start command names a level (`--sandbox`, `--yolo`, `sandbox_mode`, `default_permissions`). The command still wins for a new conversation, and for one that Shellie's Restart resumes.
- A command that only changes the normal level (`-c sandbox_workspace_write.…`) still gets a file without permissions. They would go over it, and for example close the network again.

## Verified

With Codex 0.180.0 on macOS, a stand-in for the model and throwaway conversations, reading the level Codex wrote down for each turn: the failure came back without the permissions and was gone with them. `--sandbox danger-full-access`, `--yolo`, `-c sandbox_mode=…`, `-c default_permissions=…` and `--sandbox workspace-write` with the network on all kept what they ask for.

## Known gaps

- **`/resume` typed in Codex brings back the level the conversation had**, not that of the tab. Shellie's Restart does use the level of the tab.
- With only `-c sandbox_workspace_write.…` in the command, `/resume` of a conversation from before still fails.
- Codex 0.180.0 no longer knows `--full-auto` and does not start with it.
- Not tried on Windows.
