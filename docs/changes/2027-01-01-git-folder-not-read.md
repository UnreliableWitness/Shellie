# A run without a person reads nothing of git's own folders

A job of a brain, a question to it, a bot and a dream do not read, search or list a `.git` folder, nor the `.git` file of a worktree, at any depth. A job that needs the history has `git_read` for it. A person's own terminal and tabs do not change, and neither does the Implementer, which works with git.

## How it works

- Claude Code: `closeGit` in `agents/claudeUnattended.ts` makes the rules; jobs, questions, bots and dreams have them in their settings.
- OpenCode: Shellie's guard (`agents/opencodeWriteGuard.ts`) looks at every path that a call names, and takes git's own files out of what a search found. It is now in every job and question, also in those that only read.
- The guard holds reading to the rules of the run as well: a file that is closed to read is closed in any letter case, and a search does not show it, its text or how many there were. This is for what the person closes and for what Shellie closes, such as the files with secrets in the repositories that a job reads.
- Codex, and Shellie's own tools on the other agents: `judge` in `agents/folderRules.ts` says no for every run.

## Verified

- On macOS with the real Claude Code 2.1.358 and OpenCode 1.19.3 and a stand-in for the model: `brain/jobLimits.test.ts` for jobs and questions, `bots/opencodeLimits.test.ts` for a bot and a dream on OpenCode (how to run them is in the files), and once by hand a bot and a dream on Claude Code.
- `brain/codexBrain.test.ts`, `agents/folderRules.test.ts`, `agents/opencodeWriteGuard.test.ts`, `bots/claudeBot.test.ts` and `dreams/claudeDream.test.ts`.

## Known gaps

- Not run on Windows.
