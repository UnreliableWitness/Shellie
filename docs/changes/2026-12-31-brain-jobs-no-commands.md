# A brain job runs no commands

A job that an agent does in a brain (capture, sync, lint, digest, write, settle, pictures, ontology, retract) no longer runs any command, on Claude Code and on OpenCode. It reads, searches, writes and edits files with the agent's own tools. For the rest Shellie gives it two tools of its own:

- `git_read` reads the brain's history: `diff`, `log`, `show` and `rev-parse`.
- `remove_file` deletes one page.

A person's own terminal in a brain works as before, with the same settings and permissions.

## How it works

- Each run gets a tool server of its own (`agents/toolServer.ts`), only on this computer and only for who has its secret. It is gone when the run ends, fails or is stopped. The secret is not in the command line or in a file. `brain/jobTools.ts` starts it and makes the settings for both agents.
- What a job may not change is one list in `brain/templates.ts` (`JOB_CLOSED`, `JOB_NEVER_WRITES`). The settings of a brain, the rules of a job on both agents and `remove_file` are all made of it (`brain/codexBrain.ts`).
- A job is started as every run without a person: its prompt is plain text, and it works by the person's settings and Shellie's (`2026-12-31-claude-prompts-plain-text.md`, `2026-12-31-opencode-write-guard.md`). Beside its own files a job has only these two tools, whatever servers the person has. On OpenCode the server and the agent have a name that is new each time Shellie starts.
- **What a person closes holds in the two tools too.** Files that they close for reading are left out of what `git_read` shows, and it says that some were. When git cannot leave one out, because its name is not valid text, it shows nothing and says so. Files that they close for reading or changing are not removed. On OpenCode this goes by the rules of the run itself. On Claude Code it goes by the `deny` and `ask` rules for files in the settings of the person, their company and the brain (`closedInClaude` in `agents/claudeUnattended.ts`).
- What a person closes for commands, such as `git log`, says nothing about `git_read`: a job runs no commands.
- A brain keeps its own copy of the skills. They still name git's commands; the prompt says which tool to call instead, so no brain needs "Update skills".
- Jobs with rights of their own (relate, link, ways, steps) and Ask do not get the two tools.

## When a job does not start or is not kept

- Shellie cannot start its tools, or the agent does not reach them: the job fails and says so. It never runs without them.
- A sync, or a write that updates a page, needs the history. When that cannot be read (the brain is a submodule, or a folder below a repository, or borrows its objects from another one), the job fails with the reason. A sync that did not look at what changed is not kept.
- The brain holds a link that leads outside it, or to something only Shellie changes: a job that writes does not start, and names the link. Shellie makes no such links itself. Git's own folder, `.mirror` and `.opencode/node_modules` are not looked in. Looking takes about 15 ms for 10,000 files (31 ms the first time, on a Mac).

## Also

- The rules for the paths in git's own files are now one function, `leadsTo` in `services/gitFiles.ts`, with the checks for Windows.
- The tool server answers a `GET` in full. OpenCode left the tools out when it did not.
- "There are no commits yet." is now "There are no commits yet, or the current branch cannot be read."

## Verified

- With the real Claude Code 2.1.358 and OpenCode 1.19.3 on macOS, a stand-in for the model and folders of their own: `SHELLIE_BRAIN_PROBE=1 npx vitest run src/main/brain/jobLimits.test.ts`. Run it again for a new version of either.
- Which tools each kind of job has, on both agents: `src/main/brain/jobs.test.ts`.

## Known gaps

- Not run on Windows yet.
- OpenCode waits two seconds at most for the tools. On a very slow computer a job can fail for that; it can be run again.
- The name of a closed file can still be read in the text of a commit.
- Rules that a company sets for Claude Code from a server or by device management, and not in a file, hold for Claude Code's own tools and not for these two.
- A company's policy for Claude Code can keep out Shellie's tool server: each job then fails and says so. It can also leave out Shellie's rules that allow the two tools: a sync is then not kept, and says so, and other jobs go on without the two.
- When very many files are closed, `git_read` asks for one folder at a time.
