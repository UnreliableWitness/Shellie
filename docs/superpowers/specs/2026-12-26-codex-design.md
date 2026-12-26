# Codex CLI in Shellie: design

2026-12-26. Status: approved by the owner on 2026-12-26 ("Yes to all"). Release 0 (#691) and release A (#692) and release B are built.

## Why

Shellie's two selling points, in the owner's words: "our superpower is invoicing and free tool choice". Codex is the best-known agent Shellie does not have. A company with Claude Code on one project and Codex on another should get one bill per customer.

## Goals

- A Codex tab in a task, like Claude Code's: it starts with the work item and the brain, and says when it waits.
- Every Codex request priced and on the right task, work item and customer, with agent hours.
- Installing and signing in to Codex from Shellie's setup check.
- Copilot CLI stays, counted only, and the app says plainly that it does not get the task.

## Not now

- Bots, dreams, brain work and pull request texts on Codex. Those run without a person, and their limits must be proven first.

**It has failed if** an hour or a euro of Codex work is missing from an invoice without anyone being told, or if Shellie changes a person's own Codex settings.

## What was tried

Codex 0.180.0 on macOS, 2026-12-26, in a scratch folder, with its own `CODEX_HOME` and a stand-in for the model on this computer. No account was used.

| Question | Answer |
| --- | --- |
| Where are the tokens? | In its session files, `$CODEX_HOME/sessions/<year>/<month>/<day>/rollout-*.jsonl`: session id, folder, model, and after each request the tokens |
| Does it say when it waits? | Yes, with the signal Shellie already reads from Claude Code (OSC 7501): `working`, `blocked` with `kind=permission`, `done`, `idle` |
| Can it be given a briefing? | Yes, `developer_instructions`, both from a settings file named with `--profile` and with `-c`. The repository's `AGENTS.md` is still read |
| Can it be kept from secret files? | Yes: a permissions profile with `"<file>" = "deny"` blocked `.env` in `codex sandbox`, while the folder stayed writable and the brain readable but not writable |
| Can a session be resumed? | `codex resume <id>` is offered at exit. The id is made by Codex, not by Shellie |

Two warnings from this:

- **`-c` is marked deprecated** in Codex's own help. The other way, `--profile <name>`, reads `<name>.config.toml` from the person's Codex folder.
- **`input_tokens` includes the cached ones.** 1,000 input with 400 cached and 100 written to the cache is 500 new tokens. Adding them up as for Claude Code would charge the cached part twice. Reasoning tokens are part of the output.

The session file's format is not documented as stable by OpenAI.

Codex's source added this while release A was built: each request has a line of its own (`token_usage_record`) since 0.153, fast mode is said on a separate line, a session is compressed after a week and moved when archived, and a fork copies its parent's lines. See `docs/superpowers/plans/2026-12-26-codex-counted.md`.

## Approaches

**Counting.**
1. *Session files* (chosen). Complete, also for Codex used outside a Shellie tab, and what the ledger does for Claude Code and OpenCode. Risk: the format can change, so a file with requests Shellie cannot read must be shown, not skipped.
2. *Telemetry to Shellie's receiver.* Documented, but only for tabs Shellie starts, and lost while Shellie is closed.

**Briefing.**
1. *A settings file per task in the Codex folder, `shellie-<task>.config.toml`, with `--profile`* (chosen). The way Codex points to. It adds files to a folder that is the person's, so Shellie removes them at Finish and touches no other file there. A person who uses a profile of their own needs a choice: see question 2.
2. *`-c` flags.* No files, but deprecated, and long texts on a Windows command line are fragile.
3. *A `CODEX_HOME` of Shellie's own.* Clean, but the person would have to sign in again and would lose their own settings.

## How it works

1. **Card.** `codex` in `AGENTS`: tool `codex`, briefed, signals `terminal`, setup choice `openCodex`.
2. **Launcher.** `codexLaunch` in `agentLaunch.ts` writes the task's profile (briefing, denied files, folders it may read) and starts `codex --profile shellie-<task>`. `Platform` gets `codexCommand`, for both systems.
3. **Session.** Codex makes the id, so Shellie finds it after the start by folder and time, as it does for OpenCode, and Restart runs `codex resume <id>`.
4. **Counting.** A reader of the session files with a cursor per file, beside the one for Claude Code. A record is one request. A request belongs to a task by session, else by folder and period, as for OpenCode.
5. **Prices.** OpenAI's list prices for the models Codex offers, in `officialRates.ts`, with the higher price above 272,000 input tokens. A model without a price shows as "not priced", as today.
6. **Hours.** From the `working` and `done` signals.
7. **Setup check.** Install and sign-in for both systems.
8. **Copilot CLI.** New task and Get started say that it is counted but does not get the task.

## Tried for release B

Codex 0.180.0 on macOS, 2026-12-26, real sessions with a stand-in for the model that asks Codex to read a secret file. Not tried on Windows.

| Question | Answer | So |
| --- | --- | --- |
| Do denied files hold when the person has the older `sandbox_mode`? OpenAI's page says the older setting wins | They hold, with `read-only`, `danger-full-access` and none, and an approval cannot open them | A test with the real program guards this; a later Codex may follow its page |
| Does our file leave the person's own level alone? | No. Someone on read-only could write | The task's file extends the level the person has: read-only stays read-only, a named profile of their own is extended |
| And full access? | It cannot be extended | It becomes the normal level: the task's folder is writable, the rest asks. Secret files stay closed, and the app says so |
| Does `developer_instructions` add to the person's own? | No, it replaces them | Theirs are put in front of ours |
| Does a project's own `.codex/config.toml` go over our file? | Yes, and it opened the secret files | The permissions are named on the command line too, which goes over both |
| Does a path with brackets work? | No, it is read as a pattern | Brackets are written as `?` |
| Where does "trust this folder" go? | In our file | Shellie carries it to the next task |
| May it read outside the task's folder? | Yes, the whole disk | The secret files in the repositories' main folders are closed too |
| Do patterns such as `**/.env` work? | Yes | As for Claude Code |
| Does a resumed session get a newer briefing? | No, it keeps the one it started with | As for Claude Code |
| Can a session be resumed once the file is gone? | No: "Could not load saved permission profile" | The file stays while the task exists and is written again when a finished task is reopened. Someone who resumes such a session by hand must choose a permission profile |

A resumed session follows a newer list of denied files.

## What the type checker does not catch

It names about a dozen places when the card is added. These it does not, so each gets a test:

- `taskOf` in `ledger/attribute.ts` finds a task by folder only for OpenCode.
- `HOUR_COLUMNS` in `ledger/report.ts` is a fixed list, while the cells follow the tools. Codex hours go in a column at the very end: the owner decided on 2026-12-25 that existing columns keep their place.
- The time report's CSV and the cost lines on Home and on a finished task name each tool.
- `AgentSecondsSchema` in `shared/time.ts` drops the seconds of a tool it does not know, and must take older bookings without Codex.
- `LedgerService` hands only OpenCode's requests to the Usage tab.
- **Going back to an older Shellie:** see "Risk" below.
- The company's cost server must accept `codex` as a tool. Its code is not in this repository.

## Risk: an older Shellie

`state.json` is checked as a whole. A Shellie from before Codex that finds a tab of kind `codex` takes the whole file for damaged: it keeps a backup and starts with no tasks and no repositories. That happens only to someone who goes back a version, but it looks like losing everything.

So the first thing to ship, at least one version before the Codex tab, is a reader that leaves out a tab of a kind it does not know and keeps the rest.

## Order

1. Release 0: older versions survive a tab they do not know (above).
2. Release A: counting, prices, hours, setup check and a plain Codex tab.
3. Release B: briefing, denied files, resume, and the plain words about Copilot CLI.

A is useful alone, because it already completes the invoice.

## To check on real machines

- A real account: the model names and tokens of a ChatGPT plan and of an API key.
- Windows: the signal, the denied files and the session folder. None of this was tried there.
- Codex's shared background server: in the trial it did not get in the way, but it was not tried with several tabs.

## Decided (owner, 2026-12-26)

Codex gets a monthly budget, like every agent: "I want a monthly budget on all the harnesses". It is part of `2026-12-26-budgets-share-the-work-design.md`, whose first release comes before Codex.

## Questions, answered "Yes to all" by the owner on 2026-12-26

1. **What does Codex on a ChatGPT plan cost the customer?** Proposal: OpenAI's list price per token, as Shellie already does for a Claude subscription, so all agents are counted the same way.
2. **A small file per task in the person's Codex folder, removed at Finish: is that all right?** Proposal: yes. Someone who sets a Codex profile of their own in the repository's start command keeps it, and then that tab gets no briefing.
