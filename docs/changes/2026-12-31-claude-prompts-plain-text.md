# Text in a prompt is only text

When Shellie starts an agent by itself, the text in its prompt is only text. This holds for brain jobs, Ask, pull request texts, dreams, the bots, and the review and the build of the Implementer.

A person's own tabs and terminals work as before.

## How it works

- **Claude Code.** `src/main/agents/claudeUnattended.ts` holds what each of these runs gets, as `opencodeUnattended.ts` does for OpenCode. It is given in the environment and in the settings file of the run, which goes before the person's own settings.
- **The build of the Implementer** gets a narrower one, so the `CLAUDE.md` files and the rules that a repository has for its own folders still count there. It needs Claude Code 2.1.299 or newer.
- **Settings file.** Brain jobs, Ask and pull request texts always hand Claude Code a settings file of their own, which is removed after the run.
- **OpenCode.** Brain jobs and pull request texts start no helpers, as was so for Ask, dreams and the bots. The builder of the Implementer does work with helpers: it names a file in their prompt without an `@`, and is told so when it does not.

## Verified

- `src/main/agents/unattendedPrompts.test.ts` starts each kind of run as the app does and looks at what it is given.
- The same with the real Claude Code 2.1.358 and OpenCode 1.19.3 on macOS, a stand-in for the model and folders of their own. How to run it is in the file; run it again for a new version. The Implementer on OpenCode is in `opencodeProbe.test.ts`.
- Skills, reading pictures, and a repository's rules in the build still work.

## Known gaps

- Not run on Windows.
- `CLAUDE.md` files in subfolders and rules for certain paths no longer load by themselves in the runs of Claude Code other than the build.
- Settings that a company manages for its computers go before those of Shellie.
