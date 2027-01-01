# What an agent takes as instructions in a brain is a person's

A brain can hold files that an agent reads as instructions. Only a person writes those: no job and no dream makes, changes or removes one in a brain.

## How it works

- The names are one list, `INSTRUCTION_FILES` in `brain/templates.ts`: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `AGENTS.override.md` and `CONTEXT.md` (an old name that OpenCode still reads). They count at any depth and in any letter case. `.claude/` and `.opencode/` were closed to jobs already.
- Jobs: the names are part of `JOB_NEVER_WRITES`, so the rules for Claude Code, OpenCode and Codex, and Shellie's `remove_file`, all have them.
- Dreams: they are closed in the brain's `wiki/`. For a repository a dream still proposes changes to them.
- A person's own file stays as it is, can be read by a job and works as before. It can be a link to another file in the brain, such as `CLAUDE.md` to `AGENTS.md`.
- The settings in the brain's folder did not change, so no brain asks for "Update skills".

## Also

- A page cannot have one of these names, such as `wiki/claude.md` or `wiki/context.md`. `wiki/claude-code.md` can. A page that has such a name already stays, and a person can change or rename it; jobs and dreams leave it alone.

## Verified

- On macOS, with the real Claude Code 2.1.358 and OpenCode 1.19.3 and a stand-in for the model: `SHELLIE_BRAIN_PROBE=1 npx vitest run src/main/brain/jobLimits.test.ts` for jobs, and `src/main/bots/opencodeLimits.test.ts` for jobs and dreams on OpenCode (how to run it is in the file).
- `brain/codexBrain.test.ts`, `brain/jobs.test.ts`, `brain/jobTools.test.ts`, `dreams/claudeDream.test.ts` and `dreams/opencodeDream.test.ts`.

## Known gaps

- Not run on Windows.
- Codex and OpenCode can be set to read files of other names as instructions. Shellie does not know those.
