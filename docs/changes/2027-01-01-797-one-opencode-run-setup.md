# One setup for every OpenCode run without a person

Issue #797, branch `agent/issues/797-opencode-setup-for-runs-without-a-person`. A chore: nothing a person sees changes.

Six kinds of run each wrote out the same steps before OpenCode started: look for the repository's plugins, make the environment, ask OpenCode for the person's rules and, for runs that write, wrap the run in the write guard (#795, `2026-12-31-opencode-write-guard.md`). A new rule or a new kind of run had to be added six times.

## How it works

- **One helper**: `prepareOpencodeRun` in `src/main/agents/opencodeRun.ts` does those steps and gives `{ env, person, run }`. Each caller still builds its own config from `person` (`dreamEnv`, `onlyTools`, `prOpencodeEnv`, `opencodeJobConfig`) and keeps its own wording for a failure.
- **Refusals**: a plugin in the folder is a `PluginRefusal`, with the message it had before. `SettingsRefusal`, a missing program and a stop come through from `personRules` as they are; the guarded `run` throws `UnguardedRun` as before. `opencodeFailure` passes a `PluginRefusal` on unchanged, as it does the other two.
- **Flags**, the differences that were there on purpose:
  - `guarded`: true for brain jobs that write, dreams, bots and the model test; false for Ask, pull request texts and brain jobs with rights of their own (to read only).
  - `pluginHint`: the pull request text keeps "install Claude Code, or write the text yourself".
  - `skipPlugins`: the test of a dream model runs in a new empty folder and does not look for plugins.
- **Dreams and bots**: a plugin refusal is a `DreamFailed` or `BotCallFailed` with its own message also when the run was stopped meanwhile, as before, when it was looked for before the stop was checked.
- The bot keeps `neverWrite` in its own `dreamEnv` call.

## Verified

- New `src/main/agents/opencodeRun.test.ts`: the guard when asked and the run itself when not, a plugin refusal in the given words and `skipPlugins`, a settings refusal passed on, the unattended settings over the given environment.
- The tests of the six callers, `opencodeWriteGuard.test.ts` and `unattendedPrompts.test.ts` pass unchanged; `npm test`, `npm run typecheck`, `npm run lint`.

## Not verified

- The app was not run, and nothing was tried on Windows.
