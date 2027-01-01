This page is a map of Shellie's code: which processes there are, how a screen talks to them, and where the big things start. Read it before your first change.

Shellie is an Electron app written in TypeScript. The screens are React, with one zustand store. Terminals use xterm.js and node-pty. Every file named here is in the [repository](https://github.com/UnreliableWitness/Shellie).

## The processes

```mermaid
flowchart TB
    subgraph app["Shellie, the app"]
        R["Renderer<br/>React screens, xterm.js"]
        P["Preload<br/>window.shellie"]
        M["Main process<br/>stores, trackers, bots, brain, cost"]
        W["OpenCode worker<br/>a thread of main"]
        H["Helper for programs<br/>ptyHost.ts"]
        G["Git helper<br/>gitHost.ts"]
    end
    T["Terminal host<br/>terminalHost.ts, outlives the app"]
    A["Agents and shells<br/>in the terminals"]
    R <--> P
    P <--> M
    M --- W
    M <--> H
    M <--> G
    M <-->|local socket or pipe| T
    T --> A
    A -->|usage, 127.0.0.1| M
```

| Process | Starts in | What it does |
| --- | --- | --- |
| Main | `src/main.ts` | Loads the stores, makes the services, opens the windows and answers every call from a screen. |
| Renderer | `src/renderer.tsx` | Draws the screens. It has no Node and no file access. A second small window shows the splash (`src/splash`). |
| Preload | `src/preload.ts` | The only bridge between the two: it puts `window.shellie` in the page. |
| Helper for programs | `src/ptyHost.ts` | Runs agents without a tab (a brain job, a bot) and starts every program except git. Starting a process can take seconds on Windows, and in main that would freeze the window. |
| Git helper | `src/gitHost.ts` | Starts git, for the same reason. |
| Terminal host | `src/terminalHost.ts` | Owns the terminals. It is a separate process, so terminals keep running while Shellie updates or restarts. It starts with the first terminal. |
| OpenCode worker | `src/openCodeWorker.ts` | A worker thread that reads OpenCode's database, so a large one does not block main. |

When one of the two helpers cannot be used, main runs the program itself. The packaged terminal host runs on a plain Node binary that ships with the app. It stops ten minutes after its last terminal ended.

## From a screen to main

`src/shared/ipc.ts` is the contract. It has two types:

- `Channels`: every call a screen can make, with its arguments and its result.
- `Events`: every message main sends by itself, with its payload.

A call goes like this:

1. A screen calls `api().invoke('tasks:list')`. `api()` is in `src/renderer/api.ts`.
2. The preload holds the call until main has finished starting, then sends it on.
3. `registerIpc` in `src/main/ipc/register.ts` refuses calls that do not come from one of the app's own pages, and runs the handler with that channel's name.
4. The handler returns a value or throws. The preload turns a thrown error into a plain message for the screen.

Most handlers are made in `src/main/ipc/handlers.ts`. Larger areas have their own file, such as `brain/brainHandlers.ts`, `bots/botHandlers.ts` and `dreams/dreamHandlers.ts`.

**To add a call:** add it to `Channels`, then write the handler. TypeScript reports a channel without a handler.

## From main to the screen

Main keeps the state. A screen keeps a copy, and hears when to refresh it.

1. Something changes in main, for instance a task in `TaskStore`.
2. Main calls `broadcast(event, payload)`, which sends one of the `Events` to the window.
3. `src/renderer/App.tsx` listens to the events that every screen needs (`tasks:changed`, `repos:changed`, `connections:changed`, `notice`) and puts them in the store (`src/renderer/store.ts`).
4. Other data is read by the component that shows it. `useLiveQuery` reads once and again at each event. `createSharedRead` shares one read among all components that show the same value.

Some events carry the new value, such as `tasks:changed`. Others only say that something changed, such as `ledger:changed`, and the component reads again.

Screens are in `src/renderer/screens`, parts of screens in `src/renderer/components`. Colours come from `src/renderer/styles/tokens.css`.

## Where things start

| Thing | Starts in | Then |
| --- | --- | --- |
| A task | `tasks:create`, which calls `create` in `src/main/tasks/newTask.ts` | `taskSetup.ts` builds the plan. `SetupRunner` does the steps: fetch, worktree, copied files, task file, brain context, agent packages, terminals. |
| An agent's tab | `src/main/tasks/agentLaunch.ts` | Makes the command and its environment for each kind of agent. `TerminalManager` starts it in the terminal host. |
| A bot's run | `startBotScheduler` in `src/main/bots/scheduler.ts` | Every minute it asks per project whether a bot may start. Bot runs go one at a time on a computer. `runBot` in `bots/run/driver.ts` claims the item, runs the agent and posts the answer. |
| A build of the Implementer | `src/main/bots/implement` | `steps.ts` holds the steps. A build works in a task, made through the same code as a person's task. |
| A brain job | `enqueue` of `BrainJobRunner` in `src/main/brain/jobs.ts` | One queue per brain. `brain/scheduler.ts` looks every 15 minutes for work that is due. |
| A dream | `DreamRunner` in `src/main/dreams/DreamRunner.ts` | `dreams/scheduler.ts` decides when. |

Agents that run without a tab start through `src/main/agents`. That folder also holds the rules for what such an agent may read, write and run. Be careful there, and read the tests next to the code first.

## The Platform interface

Everything that differs between Windows and macOS is behind one interface: `src/main/platform/Platform.ts`. It covers shells, how each agent is started, killing a process with all its children, opening an editor, finding programs, and OneDrive and Teams. `darwin.ts` and `windows.ts` implement it, and `createPlatform()` picks one.

Put new shell, path and process code there. Do not test `process.platform` in a feature.

A test (`src/main/windowsHide.test.ts`) fails when code starts a process without `windowsHide`, because Windows would show a console window for a moment.

## How usage is captured per task

Each agent reports in its own way:

| Agent | How Shellie sees its requests |
| --- | --- |
| Claude Code | Its tab gets OpenTelemetry settings (`src/main/usage/telemetryEnv.ts`) that carry the task's id. It sends to `UsageReceiver` on `127.0.0.1`, port 4319 by default. Shellie also reads its transcripts. |
| GitHub Copilot CLI | It writes its telemetry to one file per task. `CopilotFileTailer` reads that file. |
| OpenCode | Shellie reads OpenCode's own database. |
| Codex | Shellie reads Codex's own session files. |

From there:

1. `LedgerService` (`src/main/ledger`) makes one record per request.
2. `attribute.ts` decides whose it is: a task, a bot, a dream, a brain, a repository or nothing. It uses the task id, the session and the folder.
3. `src/main/pricing` gives it a price in euros.
4. `LedgerStore` keeps it, and `CostSender` sends it to a cost server when one is connected. Costs of brains and dreams are never sent.

While Shellie is closed and terminals run on, the terminal host takes over the port and keeps the messages. Shellie reads them at its next start.

## The folders of src/main

| Folder | What it does |
| --- | --- |
| `agents` | Runs agents without a tab, and holds their limits |
| `ask` | Turns an agent's tool calls into the steps you see while it answers |
| `attention` | Notices that an agent waits, asks or is done |
| `bots` | Bots: schedule, runs, built-in bots, your own bots, the Implementer, the Security auditor |
| `brain` | Brains: pages, sources, jobs, structure, sharing, Azure facts, ways of working |
| `budget` | Monthly budgets and limits, and the readers of the agents' own records |
| `costServer` | The connection with a company's cost server, and sending records to it |
| `diagnostics` | Local crash dumps, and a profile when main stands still |
| `docs` | The files a task's Docs tab shows |
| `dreams` | Dreams: gathering, running, results |
| `editors` | Finds editors and opens them |
| `gitHost` | Main's side of the git helper |
| `github` | Signing in to GitHub |
| `home` | What My work shows from the trackers |
| `ipc` | The handlers and their registration |
| `ledger` | The cost ledger: one priced record per request |
| `line` | A project's line, from to size to merged |
| `live` | The live view of a project |
| `migrate` | Moves data of the app's earlier name, MIAC |
| `platform` | What differs between Windows and macOS |
| `prDraft` | Drafts of pull request descriptions |
| `pricing` | The price table |
| `programHost` | Main's side of starting programs in a helper |
| `projects` | Projects: adding one, its repositories, fetching them |
| `ptyHost` | Main's side of the helper for agents without a tab |
| `pulse` | Pull request, build and review state per task |
| `reader` | Sends brain pages to the phone reader |
| `reading` | The reading list |
| `review` | The Changes tab: diffs and comments |
| `secrets` | Secrets, `shellie run`, and watching for leaks |
| `services` | Shared services: git, the task, connection and repository stores, terminals, setup |
| `sessions` | Finds and reads agents' sessions |
| `setup` | Checks what your computer has, and installs what is missing |
| `tasks` | Making a task, its setup, its agents and its pull requests |
| `telemetry` | Anonymous app telemetry |
| `terminalHost` | The terminal host, and main's connection with it |
| `test-helpers` | Stand-ins for tests |
| `time` | Person hours and agent hours |
| `trackers` | Azure DevOps and GitHub behind one `Tracker` interface |
| `usage` | The usage receiver, settings, and the JSON file store |
| `workspaces` | The repositories a task works in |

`src/shared` holds types and logic that both sides use.

## See also

- [Data on disk](Data-on-disk)
- [Build and test](Build-and-test)
- [Contributing](Contributing)
- [Glossary](Glossary)
