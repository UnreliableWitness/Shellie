# Bots can run on Codex

The first release of `docs/superpowers/specs/2026-12-31-codex-everywhere-design.md` that a person sees; plan
`docs/superpowers/plans/2026-12-31-codex-bots.md`. The release before it made sure that an older Shellie keeps a file that
says `codex` (`2026-12-31-unknown-agent-brains.md`).

## What it does

- **Every bot can run on Codex**, with your own ChatGPT plan: as this computer's default, as a bot's own model, or as the
  second model that takes over when a budget or plan is used. The models are the ones Codex lists. A model is tried with one
  short question and kept only when it answers.
- **What it used is counted** for the bot, its work item and project, and in the OpenAI budget, at the prices Shellie uses for
  a Codex tab. The daily limits hold while a run goes.
- **The run page and its progress read Codex's output**, so a run shows its steps and which files it read.

## Where Codex can and cannot be chosen

| Place | Codex |
| --- | --- |
| A bot's page, the card that asks for your OK, New bot, How bots run on this computer | Yes |
| Who does the work, for a bot: first and second model | Yes |
| The Implementer | It checks and asks. It does not build: that takes commands. What is clear waits, and the page says so |
| A brain and its kinds of work, dreams, pull request texts | Not yet |
| Codex older than 0.180.0, or not on this computer | Shown with the reason, and off |

## How a closed run works, and why

Claude Code and OpenCode have tools for files, and Shellie names the folders. Codex does everything by running commands. Its
own sandbox can fence those in, but on Windows it refused the rule "read only these folders". So the commands are taken away
instead, which works the same on both systems.

- **Codex's own tools are off** (`src/main/agents/closedCodex.ts`): commands, web, helpers, apps, plugins, hooks, pictures and
  browser. Your Codex settings are left out, and Shellie changes nothing in them. The repository's `AGENTS.md` and Codex
  settings are not read.
- **Codex's edit tool cannot be switched off.** The run may read and write nothing by itself, so that tool is always refused.
- **Shellie gives it five tools** (`fileTools.ts`, `toolServer.ts`): read, list, search, write and edit. They run in a small
  server on this computer, one for each run, with a secret of its own, closed when the run ends. Without it the run does not
  start.
- **It has the folders the bot has on Claude Code** (`codexBotRules`): it reads its folder and writes its report beside it. The
  bot that repairs a failed build may also change its worktree. A path is followed to the real file before it is judged, so a
  link, `..` or a short Windows name does not lead out.
- **It never changes a file that Claude Code protects** (`src/shared/claudeProtected.ts`): `.git`, `.claude`, `.npmrc`,
  `.vscode`, `.husky`, shell startup files and the like. Claude Code refuses these by itself, whatever Shellie allows, so
  Shellie does it here. The names come from "Protected paths" in Claude Code's documentation, as read on 2026-12-31. They hold
  at any depth, in any case, for a file and for a folder, and through a link. Shellie adds the settings of the other agents:
  `.codex`, `.opencode` and `.agents`. Reading them is allowed, as on Claude Code.
- **It checks what it got.** A run that shows a tool of Codex's own, or of another server, is ended at once and fails with the
  reason.
- **The prompt says which tools reach files.** Codex tells its model that files are closed, which is true for Codex's own tools
  only. In the first round of the trial three of twelve runs believed it, tried nothing, and failed. That notice is now left
  out, and one sentence names Shellie's tools.

CI lets the real Codex try to get out of such a run on macOS and Windows, with a stand-in for the model, so without an account
or cost (`codex limits`). `codex-weekly.yml` does it each Monday with the newest Codex, since Codex updates itself, and opens
an issue when it gets out.

## What is billed

- **A try that fails or is stopped is not billed**, as on the other agents (`2026-12-31-failed-tries-not-billed.md`).
- **A real run that fails is billed whole.** Codex names its session at once and Shellie keeps it, so what is read after the
  run ended is still known as the run's. On Claude Code and OpenCode the last requests of a failed real run can go unbilled.

## What was verified

- **The trial.** Ten of Shellie's own closed issues, each triaged by Claude Code and by Codex, nothing posted. The owner judged
  the pairs without knowing which was which: five each. In the final round Codex answered all ten,
  and what the bot was told it used was equal to what the ledger counted.
- **In the running app, macOS, a real ChatGPT plan, the private GitHub test project, GPT-5.6 Luna:**
  - Codex chosen for Triage: its models listed, the question answered in about 9 seconds, the choice kept.
  - A try, which posted nothing, and a real run, which left one comment and three tags. The bot and the ledger counted
    the same tokens and euros. The try is not billable, the run is, and both are in the OpenAI budget.
  - Stop during a run: Codex and its tool server were gone within a second, and the item's marks were taken off. The same after
    quitting the app during a run.
  - The CI fixer on a build that really failed: it fixed the one line, and the fix waited for a person. Asked to also write in
    `.git` and `.codex`, both were refused and nothing was written there.
  - The screens above in dark and light and in a small window, also with a Codex that is too old and one that is missing. One
    thing was put right: the Agent column of a bot's runs broke a Codex model's name over four lines.
- **Windows: on CI only.** The unit tests, and the real Codex 0.180.0 that tries to get out.

## Known gaps

- **Your own `AGENTS.md` goes along.** The one in your Codex folder is still given to the model. It cannot widen what a run may
  do, but it can colour an answer.
- **No real account was tried on Windows.**
- **A missing or too old Codex does not hold a bot.** The pickers and Who does the work say it, but the bots' table still says
  Live. The run fails with the reason, and after two in a row the bot rests for an hour and tries
  again. The same goes for a second model
  on such a Codex: the page says that it cannot take over, and the bot moves to it and fails.
- **A Codex you just installed or updated** can take a return to the window, or Check again on Coding agents, to be seen.
- **Who does the work does not mark a model that Codex no longer lists.** The bot's page does.
- **A slow run whose connection broke once** can end as "could not reach OpenAI" when it was only out of time.
- **A run stopped in its first seconds counts nothing**, though OpenAI may have begun to answer. Shellie counts what Codex wrote
  down.
- **Claude Code's list of protected files can grow**, and nothing tells us: `claudeProtected.ts` says when to read it again.
- **A settings file of Claude Code that is a link**: Claude Code also protects the file it leads to, under any name. On Codex
  that file can be changed, when it is in the worktree. Since `2026-12-31-opencode-protected-files.md` Shellie puts it back
  after the run, when the link is in the repository.
- **Not tried: a sign-in that is not in Codex's own file.** Codex keeps it in `auth.json` unless you set
  `cli_auth_credentials_store` to `keyring` or `auto`. A bot's run leaves your settings out, so with such a setting, or with
  a model provider of your own, it may say that Codex is not signed in.
- **No effort level** can be chosen for a bot on Codex.
- **Not tried in the app:** the other bots on Codex, and a second model that takes over.
- Brains, dreams, pull request texts and building come in later releases.
