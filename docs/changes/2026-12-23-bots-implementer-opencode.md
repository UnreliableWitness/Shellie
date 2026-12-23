# Bots: the Implementer builds with OpenCode too

The Implementer can build and review with OpenCode 1.17.20 or later, beside Claude Code. Building as a whole is still switched off or on with the rest of the Implementer.

## What a person sees

- With an OpenCode model chosen, the bot builds. When OpenCode is missing or older than 1.17.20, its page says so and names the version. Shellie looks again every minute until it can, so an update needs no restart.
- **A repository with an OpenCode plugin of its own is not built in with OpenCode.** The page names the repository and the file, and what to do: choose Claude Code for the bot, or remove the plugin. Plugins are files in `.opencode/plugin` or `.opencode/plugins`, and `plugin` or `plugins` in `opencode.json(c)`, there or in `.opencode`.
- **Take over** opens an OpenCode tab in the bot's conversation, with its model and the person's own settings and permissions. Restarting the tab goes on in it. When the conversation is gone, the tab starts a new one and Shellie says so.
- A limit of the provider ends the call within seconds, a rate limit after about half a minute. The build then waits like it does for Claude Code. OpenCode by itself would try for ever without a word.

## How it works

- `buildAgent.ts` keeps what holds for any agent: folders, log, stops, timers, how a call ended. `claudeCli.ts` and `opencodeCli.ts` start a program and read what it says, behind the interface in `buildCli.ts`.
- **A configuration for one call**, in a folder beside the report that only the user can read (files 0600) and that is removed after the call. OpenCode reads nothing else: no settings, agents, plugins, tools, skills or MCP servers of the person or the repository. The settings of the person's providers are copied in; sign-ins stay where they are. Values of keys are masked in logs and reasons.
- **The guard** (`opencodeGuard.ts`) is a small OpenCode plugin of Shellie's own. The configuration allows the agents nothing, and the guard puts the rules in, so without it nothing can run. Shellie also ends a call whose guard did not say it was there. It compares real paths (links and capitals do not help), keeps secret files closed, hides them in search results, refuses pushes, and lets file tools write only in the task and the report folder.
- The guard also tells what OpenCode does not print: a tool that starts (for the ten quiet minutes and the words on the page), new sessions, retries, and the tokens of helpers.
- Done is an exit after a last word. A run that ends without one, which OpenCode does with exit code 0 after a refused question, is a failure.
- The session has the title `Shellie bot build <mark>`. When Shellie stopped before it knew the id, the session is found by that title and kept on the task, and the next call starts a new one.
- **Cost.** A bot's OpenCode session belongs to its task by its id, a helper's also by the session that started it. The reviewer stands outside the worktree and was not found by folder. While the bot practises none of it is billed. A model without a price stays without one.

## Two changes for more than this

- **OpenCode's reasoning tokens now count as output**, in the ledger, the budget and the day limits. OpenCode keeps them apart and prices them as output; Shellie left them out. Figures of models that reason go up for messages read after this update. Records that were kept are not rewritten.
- **An agent's push arrives nowhere at any address**, for Claude Code as well: not only `origin` but also an address written out in full and a second remote. Fetching, submodules and Shellie's own push work as before.

## Checked

- `opencodeProbe.test.ts` starts the real OpenCode (1.19.3, macOS) against a made-up model on this computer, in folders of its own: a repository and a global configuration full of loose rules, tools and servers, tries to read secrets, push and write elsewhere, a helper, a review, a limit, a missing guard. It costs nothing and is skipped by default. Run it for each new version of OpenCode; the command is in the file.
- `realAgent.test.ts` has an OpenCode variant that only takes the free model.

## Known gaps

- **Not run on Windows.** Paths and commands were written for it, but nothing was tried there. What a command leaves running may not be ended.
- A shell command can still get at a secret file by a name the guard does not see (`cat .e*`), and can write outside the task. The second holds for Claude Code too.
- The guard refuses a commit whose message says `git push`.
- A push can still arrive at a second remote that has a push address of its own, or where the person's git settings rewrite an address for pushing. The guard and Claude Code's deny rules refuse a plain `git push` there as well.
- A login shell profile that sets `XDG_CONFIG_HOME` takes OpenCode away from Shellie's configuration. The call is then ended, so building with OpenCode does not work on such a computer.
- Settings that an organization's OpenCode account or a managed computer lays over all others were not tried. Neither were providers that need a plugin to sign in; those do not work here.
- Skills of the repository are not loaded, nor instruction files in its subfolders. `AGENTS.md`, or else `CLAUDE.md`, at its root is.
- A request that is cut off during its answer is in neither OpenCode's figures nor Shellie's.
- A plugin that a repository gets in the moment between Shellie's look and the start of OpenCode is not seen.
- In a conversation that was taken over, OpenCode's question tool stays off.
- After a crash of Shellie the folder of the call, with copied provider settings, stays until the build's next call or its end.
- **Dreams** run OpenCode in a worktree of the repository, so a plugin of the repository runs there too. That was so before and is not changed here.
