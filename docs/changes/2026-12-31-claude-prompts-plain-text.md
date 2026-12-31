# Text in a prompt is only text

When Shellie starts an agent by itself, the text in its prompt is only text, and the agent works by the person's own settings and Shellie's. This holds for brain jobs, Ask, pull request texts, dreams, the bots and the review of the Implementer. In the build of the Implementer the text is only text too; there Claude Code works by the repository's settings, as in a tab.

A person's own tabs and terminals are not part of this.

## How it works

- **One place for each agent**: `src/main/agents/claudeUnattended.ts` and `opencodeUnattended.ts` hold what a run without a person gets.
- **Claude Code, text**: a variable, given in the environment and in the settings file of the run, which goes before the person's own settings. The build gets a narrower one from Claude Code 2.1.299 on, so the `CLAUDE.md` files and rules that a repository has for its own folders count there. On an older version, or one that is not known, it gets the same as the others.
- **Claude Code, settings**: brain jobs, Ask and pull request texts read the person's settings and not those of the folder. Shellie gives the brain's rules and the text of its skill itself: with the folder of the skill, and the argument where the skill has `$ARGUMENTS`. What the folder's settings deny stays denied, and so does what they ask about, as nobody is there to answer. The local settings at the top of the repository and those of a worktree's main checkout count too, as in Claude Code.
- **Claude Code, version**: runs that are told which settings to read start on Claude Code 2.0.72 or later, which leaves out all of them when none is named. On an older one they say to update it. When the version cannot be told they start. The build of the Implementer starts on any version.
- **OpenCode**: these runs read the person's global settings and not those of the folder. They start no helpers. Only the builder of the Implementer does, and a file is named without an `@` in a helper's prompt.
- **OpenCode plugins and references**: OpenCode is not started in a folder that has a plugin of its own, or whose `opencode.json` has a reference (`references`, or `reference`) to a git address: OpenCode starts the one and fetches the other whatever it is told. The folders above count too, up to the top that git gives. The run names the file and says to remove it or choose Claude Code; for a pull request text, to install Claude Code or write the text yourself. The Implementer does not build there with OpenCode either. References to local folders are fine.
- **The files of the agents themselves**: a brain job does not write `.opencode`, `.claude`, `.mcp.json` and `opencode.json(c)`, at any depth (`AGENT_FILES`). A job gets this as it starts, so a brain needs no "Update skills", and a person's terminal in a brain is not changed. The rules of every OpenCode run without a person that may write name OpenCode's own folder and config files in any letter case (`DENY_OPENCODE`; the Implementer has its guard for it, so a build on OpenCode cannot edit the agents and commands that a repository has in `.opencode` either). They are few, with a `?` for any one character: OpenCode puts all of them in the conversation with each write it refuses. They also close names that fit by chance, such as `opencode.yaml`.

## What to know

- A provider or model that only a repository's or a brain's own `opencode.json` has is not there for these runs. Put it in your own OpenCode settings. A brain job and Ask say when the chosen model is not found.
- In the same way, variables, sign-in helpers and allow rules that only the folder's `.claude` settings have do not count in brain jobs, Ask and pull request texts.
- A `CLAUDE.md` or `AGENTS.md` that someone put in a brain is not read by its jobs. Shellie makes none.

## Verified

- `src/main/agents/unattendedPrompts.test.ts` starts each kind of run as the app does and looks at what it is given.
- The same with the real Claude Code 2.1.358 and OpenCode 1.19.3 on macOS, a stand-in for the model and folders of their own. How to run it is in the file; run it again for a new version. The Implementer on OpenCode is in `opencodeProbe.test.ts`.
- With both programs: a brain's skills, its rules, the deny and ask rules of its folder and the closed files of the agents hold.
- Claude Code 2.0.71 and 2.0.72, for the version above.

## Known gaps

- Not run on Windows.
- Settings that a company manages for its computers go before those of Shellie.
