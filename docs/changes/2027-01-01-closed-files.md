# What you close stays closed in every run without a person

Part of `docs/superpowers/specs/2026-12-31-codex-everywhere-design.md`. It holds for the bots, the dreams and the reviewer of the
Implementer on Claude Code, for the bots on Codex, and for the runs of a brain on Codex, which are not offered on screen yet.
For OpenCode see `2026-12-31-opencode-write-guard.md`.

## What it does

- **Files closed for Claude Code are closed to these runs**: in your own settings, your company's, and those of the brain and of
  each repository that the run reads. A `deny` and an `ask` both close, as nobody is there to answer. Nothing else of those
  settings comes in: no hooks, no variables and nothing they allow.
- **Files closed in Codex's settings are closed to a run on Codex**: the profile that `default_permissions` in your `config.toml`
  names with those it builds on, the company's `requirements.toml` (`/etc/codex/`, on Windows `%ProgramData%\OpenAI\Codex\`),
  and the `.codex/config.toml` of each folder, up to the top of its repository. Of the last only what it closes counts,
  whether you trust the folder or not.
- **Places count, whole tools do not.** For a bot, a dream and a review, a rule counts when it names a file, a folder or a
  pattern. `Edit`, `Edit(*)`, `Edit(**)`, `Edit(./**)`, `Edit(/**)`, `Edit(//**)` and `Edit(**/*)` are rules for the tool, and
  the same goes for `Read`. This is as on OpenCode. The runs of a brain keep to rules for a whole tool as well.
- **A folder that Shellie made for the run** (that of a bot, and a worktree) lies in Shellie's own data folder or beside your
  repository. A rule for a folder above it, such as `Read(~/Library/**)`, leaves it open. Names and patterns still close in
  it: `**/.env`, `Read(**/secrets/**)`.
- **A brain in Shellie's data folder**, where a new one goes, is open to these runs in the same way: a rule for a folder above
  the data folder does not close it, in Claude Code's settings and in Codex's. A rule for the data folder itself (also as
  `~/**/Shellie/**`), or for something in it, does. A brain that you placed elsewhere is closed by a rule for a folder above it.
- **A copy is closed as its original is.** A rule for a file in your repository or brain holds for the worktree or copy of it,
  and one that closes all of the repository closes all of the copy. The log of a bot and of a review then says so in one line.
- **Dreams keep to what the brain itself closes.** A new brain closes what only Shellie writes: its sources, the ways of
  working, the pages of the project, its repositories and what runs. A dream reads those and writes the other pages. Shellie
  takes over no proposal for one of them.
- **Where a run answers stays open**: the `out` folder of a bot and the data folder of a dream are Shellie's.
- **A run does not start** when the rules close the folder it works in, when one of Codex's files is there and cannot be
  read, and when a chosen profile is in none of them. The reason says so, and names the file.
- **Ask, brain jobs and pull request texts on Claude Code** do not find in a search what you want to be asked about.
- **A skill named in a prompt is not added to it on Codex.** Codex adds the text of a skill when a prompt has its name after a
  `$`. Prompts are text here, so those skills are off for the run.
- **Used up is used up.** No credits, a spend cap, a quota and too many requests count as a limit on Codex, like the usage limit.

## How it works

- `src/main/agents/closedPlaces.ts` tells each rule from the folders of the run on. Claude Code gets the result as deny rules
  with whole paths in Shellie's own settings file, and Shellie's tools for Codex get it as `FolderRules.closed`. A deny goes
  before every allow in Claude Code, so a rule for a folder above is left out there.
- Claude Code itself reads none of these settings in such a run: the sources stay as they are (`--setting-sources`). Its
  documentation says that the company's settings are read all the same. Shellie gives them too, as the company's rules for
  relative paths have to hold in each copy.
- A file for a `.claude` folder, which Shellie puts in place after a dream, is held to the same rules.
- The brain in the folder of a bot or a review is a copy without its settings. Shellie remembers which brain it is of
  (`noteCopy`), and reads the settings there.
- A rule with many marks is read in one pass. A name of more than 255 characters, and a Codex pattern with more than four names
  that hold `**`, count as closing all below.
- `src/main/agents/codexPerson.ts` reads Codex's files. Nothing else of them is kept, and no error quotes them. Codex is not
  asked: the command that knows all its rules also starts your MCP servers, and its app server does not tell the company's.
- When the company does not allow the profile you chose, what its own default closes is closed as well.
- In a run of a brain a narrower rule that opens its folder is followed. One that opens a folder deeper in it is not: that
  stays closed. A pattern that Shellie cannot follow exactly closes more, never less.
- `namedSkills` in `closedCodex.ts` switches the skills off with `skills.config`. A link to a skill, and names past what a
  command line on Windows has room for, get a space after the `$` instead.

## Verified

- The real Claude Code 2.1.358 with a stand-in for the model on macOS: files closed by the person (with `deny`, with `ask`, by
  whole paths) and by the repository, in each kind of run, and in a review's copy of a brain. Each run reads, lists, searches and writes
  (`src/main/agents/unattendedPrompts.test.ts`; how to run it is in the file). A dream with a new brain reads and writes its pages.
- The real Codex 0.180.0 on macOS: `codex sandbox` closes the same files as Shellie for nine settings, a project's own among
  them (`src/main/agents/codexLimits.test.ts`). No text of a skill is added, by name, by a link, and when a session goes on.
- Tests for each form of a rule, and for the default data folders of macOS and Windows, made on macOS.

## Known gaps

- Settings that a company sends from its cloud or by device management are in no file, so Shellie does not know them. Claude Code
  reads its own; a relative path in them then starts in the folder of the run, and not in each copy. For Codex those of
  `/etc/codex/config.toml`, `managed_config.toml` and a file chosen with `--profile` are not read either. That the company's
  settings are read by Claude Code in these runs is from its documentation, and was not tried.
- The index and the list of related pages in a bot's copy of the brain can name a page that is closed.
- Not tried on Windows.
