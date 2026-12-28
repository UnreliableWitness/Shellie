# The bots page looks for a build's conversation only when its tab note is shown

Issue #732, branch `agent/issues/732-bots-page-view-scans-claude-s-projects-f`.

Since #719 the tab note of a build says 'The tab starts a new conversation.' when the bot's conversation is gone. To know
that, every read of the bots page asked for every open or kept build whether the session was still there, whatever the
page would show. For a session that was not found, that read every folder in `~/.claude/projects` and opened the OpenCode
database, synchronously on the main process, also for OpenCode builds and for builds whose note is not shown. The person
sees the same note as before.

## How it works

- `BuildFacts.sessionGone` in `src/shared/buildView.ts` is a function now. `tabNote` asks it last: only for a note that is
  shown (take over, keep or open tab can be pressed), of a build that has a session and whose last tab was not the
  person's own.
- `sessionExists` in the build handlers (`src/main/bots/implement/buildHandlers.ts`) is given the build's agent, and
  `src/main.ts` asks only that agent: the OpenCode database for an OpenCode build, the Claude Code transcripts for a Claude
  one. Taking over asks it the same way.

## Verified

New tests in `src/shared/buildView.test.ts` (the check is not asked when the note is not shown or the build has no
session) and `src/main/bots/implement/buildHandlers.test.ts` (builds without a shown note ask nothing; each build asks
its own agent); `npm test`, `npm run typecheck`, `npm run lint`.

## Known gaps

- Not run in the app, and not on Windows.
- A build whose note is shown still looks on the disk on every read; misses of `claudeSessionFile` are not remembered.
