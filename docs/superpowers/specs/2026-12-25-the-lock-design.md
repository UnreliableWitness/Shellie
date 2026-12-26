# The lock: a bot may look at real systems

Release D of the factory line (`2026-12-25-factory-line-design.md`, part 4). Approved by the owner on 2026-12-25.

## Why

Many bugs can only be understood where they happen: in the logs, or in how an app is set up. A person looks there; the
Implementer guesses from the code, or is stuck. Ways of working have such steps, and the bot is told they are "not yours
to do".

## Goals

- The bot can see what is wrong in a real system before it builds.
- It can never change anything there, also when a model is wrong or a text it reads tells it to.
- A person chooses what may be read, and can see each thing that was read.

## Non-goals

- Locking up the builder. See "What this does not do".
- Writing to a real system, ever.
- Databases. Whether a database sign-in only reads is up to that database; Shellie cannot promise it.

## Facts it rests on

- Claude Code's own sandbox runs on macOS, Linux and WSL2, not on native Windows, where Shellie ships. On macOS it leaves
  the Keychain and the sign-ins of `gh`, npm and Docker readable. (Claude Code docs, read 2026-12-25.)
- The Implementer runs on Claude Code or on OpenCode, so the lock has to hold for both. A sandbox would be another one for
  each; a list of tools is something both have.
- An agent can be started without any command line. Tried on 2026-12-25 on macOS, one run each: Claude Code 2.1.358 (Haiku)
  and OpenCode 1.19.3 (a free model). Each had reading, finding files, searching and one tool of ours, and none for a
  command, a page or writing. A log line that told it to run a command was not followed.
- OpenCode's own rules do not keep it in its folder: with `external_directory` denied it still read and searched a file outside.
  Shellie's plugin does (`opencodeProbe.test.ts`, "reviews", run again on 1.19.3). So on OpenCode the looker never runs without it.
- The bot's reviewer already works like this with both. Its OpenCode rules are held by Shellie's own plugin (the guard), which the
  looker uses too. Neither was tried on Windows yet.
- Shellie already reads Azure for the brain, with a fixed list of calls that only read, and takes secrets out
  (`src/main/brain/azure/`).

## Approaches

1. **A looker without a command line** (recommended). A separate agent looks, and has one way out: a tool of Shellie.
   Shellie makes the call. Works the same on Windows and macOS. The builder gets only what the looker found.
2. A sandbox around the builder. One agent does all, but there is none on native Windows and it leaks on macOS.
3. Builds in a container or a virtual machine. The strongest, but every company computer needs Docker or the like, and each
   repository has to build in it.

## How it works

1. The bot takes an item. When the project lets it look somewhere, the looker runs first, before Understand.
2. The looker gets the item, the code and the names of what may be read. It asks Shellie, for example "errors of shop-api
   on test, last 24 hours".
3. Shellie checks the ask against its own list, makes the call with the person's sign-in, takes out secrets, shortens the
   answer and gives it back. The looker never sees the sign-in and never writes a command or a query of its own.
4. The looker writes what it found in a few lines. The builder gets those lines as a fact to check, never as an order.

At most ten reads and ten minutes for each build. When it finds nothing or cannot look, the build goes on without it.

## What may be read first

Azure, in the environments a person already chose for the brain: the errors, failed requests and slow calls of
Application Insights, whether an app runs, and its settings by name only. Shellie writes the queries; the looker only fills in
the app, the time and a word to look for.

Other systems with an address come later: only `GET`, only addresses on a list, with a key made for reading.

## What a person sees

- A switch for each environment on the Implementer's Overview, off at first, for this computer.
- On the page of a build: what it looked at, when, and what it found.

## Private data

Logs can hold names and mail addresses of customers, and what the looker reads goes to the AI like the code does. So:

- Mail addresses, long numbers and secrets are taken out before the looker gets a line. A name in free text can slip through.
- Raw lines are not kept. The build keeps what was asked and the looker's few lines, on this computer only.
- Nothing of it is put in a comment, a pull request or the brain: the builder and reviewer are told so, and Shellie checks
  their texts for copied parts of it.

## What this does not do

The builder still has a command line and runs as the person. It is told to stay in its repositories, as today; that is a
request, not a lock. This design gives it no reason to go looking by itself, and does not make it safer.

**Changed by the owner on 2026-12-26:** the builder is no longer told to stay in its repositories. It works by the ways in
the brain as a person does, and may use the development environment. Release 3 (other systems by address, for the looker) is
not needed for that.

## Releases

1. The looker with Azure, on Claude Code and on OpenCode: it runs on the agent and model the bot has. The tool of Shellie is
   the same small server for both. First both are tried on Windows for the same things as on macOS.
2. Steps of a way of working that reach such a system go to the looker, in place of "not yours to do".
3. Other systems by address.

## Decided by the owner (2026-12-25)

1. A separate looker; the builder stays as it is.
2. Azure first.
3. Production too: each environment has its own switch, off at first, and production asks once more before it goes on.
4. It works on OpenCode as well as on Claude Code, from the first release.

## As built, release 1

- Three questions: errors, failed requests and slow calls. Whether an app runs, and its settings by name, are left for later.
- "Raw lines are not kept" holds for what Shellie keeps: the build, its run log and its page. Claude Code and OpenCode keep
  their own session on this computer, with the cleaned answers, because Shellie counts the cost from it. The brain never
  learns from that session.
- Release 2 is built too: the looker gets the steps of the given ways that reach another system, and answers what it can of
  them with its three questions.
- Copied parts are taken out, eight words in a row or more, not sent back to the agent.
- How it works and what was tried: `docs/changes/2026-12-25-look-at-the-log.md`.
- Tried on Windows on 2026-12-25 with OpenCode 1.19.3 on a runner of GitHub: the looker had the same four tools, and could not read
  `.env` or a file outside. Claude Code's looker was not tried on Windows: a runner has no sign-in.
