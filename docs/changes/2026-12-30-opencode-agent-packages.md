# OpenCode gets the agent packages too

Asked by the owner, after a drawing of what happens when a session starts showed that OpenCode gets less from agent packages (apm)
than Claude Code. No separate spec.

## What changed

- **The Implementer on OpenCode uses the repository's skills and helpers.** It loads no OpenCode configuration of a repository, so
  it saw no package agents, and its rules left out the tool that opens skills. Shellie now hands it the skills in `.agents/skills`,
  `.claude/skills` and `.opencode/skills`, and the agents in `.opencode/agents` as helpers.
- **Setup installs packages for the agent that builds.** It installed for the tabs a task opens, and the Implementer has no tab. With
  Claude Code as the default tab and OpenCode as the builder, nothing was installed for OpenCode.
- **The packages' rules reach OpenCode.** apm gives Claude Code rules as files. For OpenCode it only compiles them into `AGENTS.md`,
  which is the repository's own. Shellie has them compiled into `.shellie/package-rules.md` and adds that to what OpenCode is told
  at the start, in a tab and in the Implementer. Not when `AGENTS.md` already holds compiled rules.
- **An agent that is opened later gets its packages.** A tab opened after setup first installs the packages for its agent, once per
  worktree, with a notice. This holds for every agent, not only OpenCode. The tab opens also when the install fails.

## How it works

- `opencodePackages.ts` reads the helpers. Each works under the rules of the builder's own helper, less what its file denies
  (`narrowed`): a file that asks for more gets no more. They run on the build's model, whatever their file names. They are given as
  files, because OpenCode fills in `{env:…}` and `{file:…}` in its configuration. A link that leads out of the worktree is not followed.
- `packageFiles.ts` keeps the compiled rules and `.shellie/packages.json`, the agents apm ran for in the worktree. A task from before
  this has no such list: its open tabs count as done.
- `Task.botAgent` is the agent of a build. The repository's `apm` setting and the yes for its commands count as before, for all of this.
- `apm compile` can run a package's `pre-compile` script. apm asks for trust before that, as it does for the scripts of `apm install`.

## Verified

- The whole test suite, types and lint.
- `opencodeProbe.test.ts` with OpenCode 1.19.3 and a stand-in for the model: the builder opened a skill from both folders and asked a
  package's helper. That helper's file allowed everything but editing; it still could not edit, push or read a secret file.
- apm 1.0.2 on macOS with a small package: installed for Claude Code, later for OpenCode. The files of Claude Code stayed, the rules
  were compiled, `AGENTS.md` and the state of git were unchanged. Compiling took 0.25 s.

## Known gaps

- Not run for real: a build in the app with packages, and Windows by hand. Starting apm takes seconds there, so a project with rules
  waits that much longer in setup.
- Rules for some files only (`applyTo`) are given whole at the start, under a heading that names the files, as apm does in `AGENTS.md`.
- Only the task's first repository gets packages, as before.
- Package commands are not given to the Implementer: a person types those.
- The reviewer gets none of this, so that a repository cannot tell it how to judge.
- An install that failed is not tried again for a later tab in that worktree.
