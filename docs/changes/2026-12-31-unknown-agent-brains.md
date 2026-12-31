# A brain on an agent this Shellie does not know is kept, and waits

The first release of the Codex work for bots and brains: it ships before any file can say `codex`, so that going back a
version afterwards does not look like losing everything. It follows `2026-12-26-unknown-agent-in-files.md`: a file is
read as a whole, and one unknown agent name made Shellie take it for damaged, set it aside and start empty.

## What changed

- **A brain's agent** (`brains.json`, all brains) is set aside in `options.newerAgent`. The brain reads as Claude Code,
  its jobs and questions wait, and Settings, AI and cost, and Health say why. A Shellie that knows the agent takes it
  back. Picking a model removes it and lets the waiting jobs go.
- **A brain's terminal tab** of an unknown agent is left out.
- **The agent of a bot's build on a task** (`state.json`) is left out.
- **Sessions still to be learned from** (the ways queue) of an unknown agent are left out. Work that had no others
  leaves the queue. The next save drops them for good.

Already safe, and left as they are: tabs, hours and budget use (the change above), settings (models are plain text; the
agent lists fall back), builds (each is read on its own), agent runs (each line is read on its own), and the failure of
a settled conflict and the plan limits (only that part is dropped).

## Known gaps

- Fields a newer version adds to a brain's options, such as that agent's own model, are dropped when this one saves.
- Dreams are not brain jobs and do not wait: a brain held this way still dreams on its Claude model.
- Versions before this one still take such a file for damaged.

## Verified

Tests, seen to fail first. Not tried in the running app.
