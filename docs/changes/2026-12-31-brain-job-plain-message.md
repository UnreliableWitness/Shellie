# A brain job on OpenCode gets its input as plain text

Text in a job's input should never be read as anything but text. A brain job on OpenCode now gets one plain message: which skill to follow, and its input exactly as it is. This holds for every kind of job.

## What changed

- `opencode run` for a brain job takes its message from stdin (`src/main/brain/jobs.ts`).
- The words of that message and of the brain's own OpenCode commands come from one place, `opencodeAsk` in `src/main/brain/templates.ts`. The files in a brain stay the same, so no brain needs "Update skills".

Nothing changes in a person's own terminal, or in what a job may do.

## Verified

- With the real OpenCode 1.19.3 on macOS, a stand-in for the model and folders of its own: each kind of job loads its skill, and an input of 300,000 characters arrives unchanged.
- `src/main/brain/jobs.test.ts` checks the message of every kind.

## Known gaps

- Not run on Windows. The input goes over stdin there too, so the length of a command line does not limit it.
