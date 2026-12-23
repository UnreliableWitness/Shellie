# Bots: the Implementer builds with OpenCode too

The Implementer can build and review with OpenCode 1.17.20 or later, beside Claude Code.

## What a person sees

- With an OpenCode model chosen, the bot builds. When OpenCode is missing or older than 1.17.20, its page says so and names the version. Shellie looks again every minute until it can, so an update needs no restart.
- **A repository with an OpenCode plugin of its own is not built in with OpenCode.** The page names the repository and the file, and what to do: choose Claude Code for the bot, or remove the plugin. Plugins are files in `.opencode/plugin` or `.opencode/plugins`, and `plugin` or `plugins` in `opencode.json(c)`, there or in `.opencode`. Every file in those folders counts, also behind a link or with a name that starts with a dot (OpenCode loads those), except exactly `README.md`, `.gitkeep` and `.DS_Store`. It is looked for again before every call of the builder, so one that the builder wrote itself is not run in the next round.
- **Switching from Claude Code to OpenCode asks the OK again**, because the card promises less: Shellie keeps OpenCode from opening files with secrets, but a command or a script can still read one, and also the keys in the person's OpenCode provider settings (they are copied for the call). Until the new OK the bot checks and asks. A build that began with Claude Code goes on. An OK given with OpenCode covers Claude Code too, so the way back asks nothing. When OpenCode cannot build here, that is said first and no OK is asked.
- **Take over** opens an OpenCode tab in the bot's conversation, with its model and the person's own settings and permissions. Restarting the tab goes on in it. When the conversation is gone, the tab starts a new one and Shellie says so.
- A limit of the provider ends the call within seconds, a rate limit after about half a minute. The build then waits like it does for Claude Code. OpenCode by itself would try for ever without a word.

## How it works

- `buildAgent.ts` keeps what holds for any agent: folders, log, stops, timers, how a call ended. `claudeCli.ts` and `opencodeCli.ts` start a program and read what it says, behind the interface in `buildCli.ts`.
- **A configuration for one call**, in a folder that only the user can read (files 0600) and that is removed after the call. It is in the computer's folder for temporary files under a name that cannot be guessed, and nothing the agent is told or given names it. What a crash of Shellie left there goes when Shellie starts again, whatever agent the bot has then, and at each call. OpenCode reads nothing else: no settings, agents, plugins, tools, skills or MCP servers of the person or the repository. The settings of the person's providers are copied in; sign-ins stay where they are. Values of keys, also those of a single model, are masked in logs and reasons. Every file those settings and sign-ins come from is closed to the agents, and so is the folder of the call; no variable of a command leads to it.
- **The guard** (`opencodeGuard.ts`) is a small OpenCode plugin of Shellie's own. The configuration allows the agents nothing, and the guard puts the rules in, so without it nothing can run. Shellie also ends a call whose guard did not say it was there. It compares real paths (links and capitals do not help), keeps secret files closed, hides them in search results, follows `cd` and variables in a command to see which files it names, refuses pushes, and lets file tools write only in the task and the report folder.
- OpenCode's database is only asked about a build with an OpenCode model. A look waits a tenth of a second and is tried five times, with the app going on in between; after that the session counts as not found.
- The guard also tells what OpenCode does not print: a tool that starts (for the ten quiet minutes and the words on the page), new sessions, retries, and the tokens of helpers.
- Done is an exit after a last word. A run that ends without one, which OpenCode does with exit code 0 after a refused question, is a failure.
- The session has the title `Shellie bot build <mark>`. When Shellie stopped before it knew the id, the session is found by that title and kept on the task, and the next call starts a new one.
- **Cost.** A bot's OpenCode session belongs to its task by its id, a helper's also by the session that started it. The reviewer stands outside the worktree and was not found by folder. While the bot practises none of it is billed. A model without a price stays without one.

## Two changes for more than this

- **OpenCode's reasoning tokens now count as output, for everyone who uses OpenCode with Shellie**: in the cost ledger, the budget, and the day limits of dreams and bots.
  - OpenCode prices reasoning as output. Version 1.3.17 and later write it beside the output, and Shellie left it out: a request with 20 output and 30 reasoning tokens was counted as 20 and is now counted as 50.
  - Versions 1.2.10 and 1.3.0 have it in the output already (50). Those figures were right and stay the same. Where between 1.3.0 and 1.3.17 it changed was not looked up.
  - Shellie tells them apart by the message's own `total`: the reasoning is added only when input, output and cache together are less than that. A message without a `total` is counted as before.
  - So tokens and euros of models that reason go up, for messages Shellie reads for the first time after this update. Records that were kept are not rewritten. The day limits read OpenCode's database itself, so they count it at once, also for messages of earlier that day.
- **An agent's push arrives nowhere at any address**, for Claude Code as well: not at `origin`, not at an address written out in full, and not at any other remote the task's worktrees have when the call starts, also when that has a push address of its own. Fetching, submodules and Shellie's own push work as before. A test of the repository that pushes, even to a temporary remote, fails for the agent; its instructions say so. Shellie's own check runs the tests without this.

## Checked

- `opencodeProbe.test.ts` starts the real OpenCode (1.19.3, macOS) against a made-up model on this computer, in folders of its own: a repository and a global configuration full of loose rules, tools and servers, tries to read secrets, push and write elsewhere, a helper, a review, a limit, a missing guard. It costs nothing and is skipped by default. Run it for each new version of OpenCode; the command is in the file.
- `realAgent.test.ts` has an OpenCode variant that only takes the free model. Run for real on 2026-12-23: build, go on and review once, and build and go on again with the last changes. The Claude Code variant passed on the same day with those changes.
- The bot's page in a browser with sample data, light and dark, 1280 and 900 wide: the OK asked again for OpenCode, allowed, and an OpenCode that is too old.

## Known gaps

- **Not run on Windows.** Paths and commands were written for it, but nothing was tried there. What a command leaves running may not be ended.
- **A shell command can still get at a secret file when it does not name it.** The guard reads the command, not what it does. It does not see a pattern (`cat .e*`), a search or copy of a whole folder (`grep -r KEY .`, `cp -r . elsewhere`), a name that is put together (`cat .e$X`), or a program, script or test that opens the file itself. Claude Code's deny rules have the same limit. In this way the copied provider settings can be reached too, by a script that searches the folder for temporary files or the running programs.
- Where the guard cannot work out a folder (`cat $X/.env`), it refuses by the name alone, so it can refuse a harmless file with the name of a secret one. It also looks from every folder a command goes to, not only the last. It follows at most ten folders of one command, those that are there first; after that the name alone is enough to refuse, but a link in a folder it no longer follows is not seen. Within one command it asks the disk once for each path.
- A shell command can write outside the task. That holds for Claude Code too.
- The guard refuses a commit whose message says `git push`.
- A push can still arrive at a remote that the agent adds during the call and gives a push address of its own, where the person's git settings rewrite an address for pushing, or when a command takes these settings out of its environment. With a git before 2.46 a remote's own push address is not cleared, `origin`'s included (from git's documentation, not run). The guard and Claude Code's deny rules refuse a plain `git push` in all these cases.
- A login shell profile that sets `XDG_CONFIG_HOME` takes OpenCode away from Shellie's configuration. The call is then ended, so building with OpenCode does not work on such a computer.
- Settings that an organization's OpenCode account or a managed computer lays over all others were not tried. Neither were providers that need a plugin to sign in; those do not work here.
- Skills of the repository are not loaded, nor instruction files in its subfolders. `AGENTS.md`, or else `CLAUDE.md`, at its root is.
- A request that is cut off during its answer is in neither OpenCode's figures nor Shellie's.
- A plugin that a repository gets in the moment between Shellie's look and the start of OpenCode is not seen.
- In a conversation that was taken over, OpenCode's question tool stays off.
- After a crash of Shellie the folder of the call, with copied provider settings, stays until Shellie starts again. When another process has its old number by then, it stays longer.
- **Dreams** run OpenCode in a worktree of the repository, so a plugin of the repository runs there too. That was so before and is not changed here.
