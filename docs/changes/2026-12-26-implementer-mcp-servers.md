# The Implementer has the MCP servers of the person's own sessions

Shellie left them out, because a server can change things or send mail and nobody watches a build. The owner decided: the bot
needs the same ones as their own sessions.

- **Claude Code:** the builder starts without `--strict-mcp-config`. It gets the servers of the person's settings, those of the
  repository's `.mcp.json` and the claude.ai connectors. Headless it does not ask before it starts the repository's own.
- **OpenCode:** Shellie gives each call a configuration of its own, so the servers are carried over: from the person's
  settings and from the `opencode.json` of the task's first repository (`opencodeProviders.ts`). A tool the person turned off
  or wants to be asked about stays off. A server that is a program gets the environment a command gets, so it finds its own
  settings. Keys in a server's headers, environment and address, and its sign-ins, are taken out of the log.
- **Only the builder**, and the helpers it starts. The check of an item, the look at the log, the reviewer and all other bots
  have none.
- **What it is told:** no push, no pull request and no change to the work item, also not with a tool; and no mail or message to
  people unless a way of working says so. The list of what the person allows names the servers. That OK is asked again
  since `2026-12-26-implementer-works-by-the-ways.md`, which was not released yet, so nobody is asked twice.

## Known gaps

- Those are instructions: a server that can push or send mail can do so for the bot too.
- A server that needs a new sign-in cannot ask for it during a build; its tools are missing then.
- Codex does not build yet.

## Verified

- On macOS with Claude Code 2.1.358 and Haiku, started without that flag: a server of `.mcp.json`, one of the person's
  settings and the claude.ai connectors were there, and a tool of the first one was used. With the flag there were none.
- On macOS with OpenCode 1.19.3 and a stand-in for the model (`opencodeProbe.test.ts`): the builder used a tool of a
  person's server, the server found the person's own settings folder, and the reviewer had none of it.
- Not run for real: Windows, a remote server with a sign-in in OpenCode, and a whole build in the app.
