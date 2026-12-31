# Text in a prompt is only text

When Shellie starts an agent by itself, the text in its prompt is only text, and the agent works by the person's own settings and Shellie's. This holds for brain jobs, Ask, pull request texts, dreams, the bots and the review of the Implementer. In the build of the Implementer the text is only text too; there Claude Code works by the repository's settings, as in a tab.

A person's own tabs and terminals are not part of this.

## How it works

- **One place for each agent**: `src/main/agents/claudeUnattended.ts` and `opencodeUnattended.ts` hold what a run without a person gets.
- **Claude Code, text**: a variable, given in the environment and in the settings file of the run, which goes before the person's own settings. The build gets a narrower one from Claude Code 2.1.299 on, so the `CLAUDE.md` files and rules that a repository has for its own folders count there. On an older version, or one that is not known, it gets the same as the others.
- **Claude Code, settings**: brain jobs, Ask and pull request texts read the person's settings and not those of the folder. Shellie gives the brain's rules and the text of its skill itself, and keeps to the deny rules in the folder's settings.
- **OpenCode**: these runs read the person's global settings and not those of the folder. They start no helpers. Only the builder of the Implementer does, and a file is named without an `@` in a helper's prompt.
- **OpenCode plugins**: OpenCode is not started in a folder that has a plugin of its own. The run says so, and to remove the plugin or choose Claude Code.

## What to know

- A provider or model that only a repository's or a brain's own `opencode.json` has is not there for these runs. Put it in your own OpenCode settings. A brain job and Ask say when the chosen model is not found.
- In the same way, variables, sign-in helpers and allow rules that only the folder's `.claude` settings have do not count in brain jobs, Ask and pull request texts.
- A `CLAUDE.md` or `AGENTS.md` that someone put in a brain is not read by its jobs. Shellie makes none.

## Verified

- `src/main/agents/unattendedPrompts.test.ts` starts each kind of run as the app does and looks at what it is given.
- The same with the real Claude Code 2.1.358 and OpenCode 1.19.3 on macOS, a stand-in for the model and folders of their own. How to run it is in the file; run it again for a new version. The Implementer on OpenCode is in `opencodeProbe.test.ts`.
- With both programs: a brain's skills, its rules and the deny rules of its folder hold.

## Known gaps

- Not run on Windows.
- Settings that a company manages for its computers go before those of Shellie.
