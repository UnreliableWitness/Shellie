# Codex starts with the task and the brain

Release B of `docs/superpowers/specs/2026-12-26-codex-design.md` ("Tried for release B" has what the real program does). Follows `2026-12-26-codex-counted.md`.

## What a person sees

- A Codex tab knows the work item and the brain, and waits, like Claude Code.
- It cannot read the task's secret files, nor those in the repositories' main folders.
- Restart goes on with the conversation. With two Codex tabs in one folder, Codex asks which one.
- Settings › Project › Agents takes an own start command for Codex.
- New task says that Copilot CLI is counted but does not get the task. It said "with the task" before, which was not true.

## How it works

- `CodexProfiles` (`src/main/services/codexProfile.ts`) writes `shellie-<task id>.config.toml` in the person's Codex folder, at each start of the tab. It goes when the task is finished or discarded. No other file there is touched.
- The tab starts with `--profile <name> -c default_permissions=<name>`. The second is needed: a project's own `.codex/config.toml` goes over a profile, and opened the secret files in a trial. The name holds the task's id, so a project cannot redefine it. `-c` is marked deprecated by Codex; there is no flag for this yet.
- A profile replaces what the person set, so their choices are carried over: their own instructions go first, read-only stays read-only, a permissions profile of their own is built on, and network access, extra folders and closed temp folders stay. A folder they marked as not trusted stays so.
- **Full access becomes the normal level** in a task's tab, since Codex cannot combine it with closed files. Settings says so.
- Brackets in a path are a pattern to Codex, so `app/[id]/.env` would stay open. They are written as `?`.
- Codex writes "I trust this folder" in the task's file. Shellie keeps the answer (`codex-trust.json` in its own data) for the next task.

## Verified

With a real ChatGPT plan on macOS, in a test copy of Shellie: Codex named the task and could not read the `.env` of the worktree or of the main folder, while the project's own settings asked for full access. Restart resumed; a second task did not ask for trust; discarding removed the file. The other combinations ran on the real program with a stand-in for the model.

## Known gaps

- **Not tried on Windows.** By OpenAI's page, files that appear while Codex runs are not closed there until the tab starts again, and one of its Windows modes refuses such rules.
- A secret file that appears after the tab started is closed at the next Restart, unless it is one that Shellie copies. The same goes for Claude Code.
- A project whose own Codex settings hold `developer_instructions` replaces the briefing. The secret files stay closed.
- An own start command with an option that says what Codex may do (`--sandbox`, `--yolo`, `-c sandbox_mode=…`) keeps it: the task is told, but **the secret files are not closed**. With `--profile` there is no briefing either. Settings says so next to the field.
- A `CODEX_HOME` set only in a shell's profile: Codex does not find the task's file and does not start.
- In a repository whose folder name has brackets, Codex asks before it writes in a second worktree.
- Restart takes the last conversation in the folder, so a new tab restarted before anything was typed goes on with the one before.
- Older versions of Codex were not tried.
- A model picked in the tab is kept for that task only.
- Someone who resumes a task's session by hand must name a permissions profile; the command Shellie shows does, with Codex's normal level, also for someone who chose read-only.
- When the file cannot be written, the tab opens without briefing and closed files, as for Claude Code.
