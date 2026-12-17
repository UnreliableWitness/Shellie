# A running brain job shows what its agent is doing

Asked for: the owner waited on a /sync before sharing the DXP brain for over ten minutes with only a clock to look at
("You should show more info to the user").

## What changed

- **Brain jobs stream** (`jobs.ts`): Claude Code runs with `--output-format stream-json --verbose`; each tool call
  becomes a step ("Read sources/wiki/Setup.md", "Edited wiki/setup.md") through Ask's parser (`claudeEvent`,
  `progressLog`, `ask/steps.ts`), and OpenCode's `--format json` lines through `opencodeStep`. The result is read from
  the stream's `result` line as it passes (the runner's collected output can be cut short on a long run). Only steps
  are told, never what the agent writes as it thinks.
- **Job progress** `{ steps, earlier }`, at most once a second per job, on `ask:progress` under `brainJobKey(jobId)`
  and kept in the store's `askProgress` (#450; it first came as its own `brain:jobProgress` event).
- **Share card**, while the sync runs: elapsed time against its limit ("12:04 of at most 60:00"), how many steps so far,
  a line on what a sync does, and its last five steps. Queued behind another job now names that job.
- **Activity**: a running job's row shows its step count and newest step.
- The sync's time limit is `SYNC_TIMEOUT_MS` in `shared/brain.ts`, so main and the card say the same.

## Verified

typecheck, lint, oxfmt, the brain, ask and brain-component tests (1278): new cases for the runner (steps told, the
result taken from the stream when the collected output lacks it) and the Share card (steps and count shown). Not seen
with a real Claude Code or OpenCode run of a job; Ask has used the same flags and parser for weeks.

## Known gaps

- A step shows when the agent calls a tool; a long think between tools shows nothing new.
- Progress that came before the window had its first step is not replayed; a card or row that opens later shows the
  latest step the store kept (#450).
- No estimate of how far along the sync is: the agent does not say how many sources it has left.
