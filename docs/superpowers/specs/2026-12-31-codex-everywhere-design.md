# Codex wherever Claude Code and OpenCode can work: design

2026-12-31. Status: approved by the owner on 2026-12-31 ("Ok"). Follows `2026-12-26-codex-design.md`, which left work without a person out.

## Why

The owner asked for Codex "on par with Claude code and codex", read as Claude Code and OpenCode. Free tool choice is one of
Shellie's two selling points ("our superpower is invoicing and free tool choice", 2026-12-26), and budgets already move tasks to
an agent with room. Bots, brains and dreams cannot move to Codex today.

## Goals

- Codex can be chosen for everything Claude Code or OpenCode can be chosen for: every bot, the brain's work, Ask, the brain's
  terminal, dreams, pull request texts and the Implementer.
- What was said in a task's Codex tabs teaches the brain, as for the other two.
- Agent packages reach Codex.
- The same on macOS and Windows. **No part ships before it passes on both** (owner, 2026-12-31).

## Not in this

- Copilot CLI: it stays counted only.
- Codex Cloud, its app server, and more than one Codex account.
- Choosing Codex by itself: a person picks it, as a first or second model.

**It has failed if** a Codex run can read or change what the same run on Claude Code cannot, if a colleague's Windows computer
behaves differently without saying so, if a run's cost is on no bill and nobody is told, or if Shellie changes a person's own
Codex settings.

## What Codex does differently

Claude Code and OpenCode have tools to read and write files, and Shellie names the folders. Codex does it all by running commands,
so either the commands are fenced in or they are taken away.

Tried on 2026-12-31 with Codex 0.180.0, a stand-in for the model and no account, on this Mac and on Windows Server (GitHub
Actions). "Documented" is OpenAI's own page, read that day.

| Question | macOS | Windows | Documented |
| --- | --- | --- | --- |
| Only the run's folders can be read (`":minimal" = "read"`) | Yes, with `:tmpdir` and `:slash_tmp` denied | Refused by `elevated`, `unelevated` and the default | The rule is; the refusal is not |
| Files closed by name, network closed | Yes | `elevated` only | Yes |
| Commands off (`--disable shell_tool --disable unified_exec`) | Yes | Yes, in every sandbox mode | `features.shell_tool`: yes. For `unified_exec`: "User opt-outs are ignored" |
| Codex's own edit tool (`apply_patch`) with commands off | Still offered; every write, and every read outside, refused | The same, in every sandbox mode | No |
| Helpers off (`--no-subagents`) | Yes | Yes | In its help |
| Tools served by Shellie over HTTP, approved in advance | Yes | Yes | Yes |
| A repository's `.codex/config.toml` | Not read while the folder is not trusted | The same | Yes |
| `AGENTS.md` kept out (`project_doc_max_bytes = 0`) | Yes | Yes | Only that it is a maximum |
| The person's own `AGENTS.md` in their Codex folder | Still given to the model | Not tried | No |
| `--ignore-user-config` with `-c` values: nothing of the person's settings | Yes | Yes, started without npm's `.cmd` file | Yes, and that the sign-in stays; `-c` is marked deprecated |
| `--ignore-user-config` with `--profile` | No: the profile is ignored too | Not tried | No |

When a rule could not be kept, Codex refused. Nothing leaked in any mode.

**Try it with real model names.** Codex gives its own models their tools in another way (one script tool that calls the others)
than a model it does not know. The first trials used a made-up name and so missed `apply_patch`. The later ones used GPT-6.3 Astra
and GPT-5.6 Luna.

Windows has a newer sandbox, MXC, that OpenAI recommends and that needs no administrator. Microsoft is rolling it out to Windows
11 (24H2 and 25H2). The CI computer did not have it, so it is not tried.

## Approaches

1. **Commands off and Shellie's tools for all work that needs no commands; Codex's sandbox for the Implementer** (the owner's
   choice, 2026-12-31). As strict as Claude Code, and the same on both systems. More to build.
2. *Codex's sandbox everywhere.* Less to build. On Windows every bot could read most of the disk, and many computers would need an
   administrator first.
3. *Codex's app server.* Better live progress, but marked experimental, and it needs the same sandbox.

## How it works

### 1. One closed run: `codexCall`

One function in `src/main/agents/` starts every closed run, so the limits stand in one place:

- `codex exec --json --ignore-user-config --ignore-rules --skip-git-repo-check`, prompt on stdin. The person's Codex folder stays
  in use for the sign-in and the session files; Shellie writes no file there for a closed run.
- Off: commands, apps, plugins, hooks, helpers, images, browser and computer use, goals, web search. `project_doc_max_bytes = 0`.
- `approval_policy = "never"` and the strictest permissions (`:minimal` only). This is what closes `apply_patch`, which cannot be
  switched off. (A model list of our own takes it away, tried on macOS, but it would have to follow every new model.)
- Shellie's tool server with `required = true`, so a run without its tools does not start.
- **It checks what it got.** A closed run that shows a command or a file change of Codex's own (`command_execution`,
  `file_change`) is ended at once and fails with a plain reason. A Codex older than 0.180.0 is not offered for this work: that is the version tried.
- It follows the output for steps, the session id, what was used, going quiet and a plan limit, with the wording
  `brainJobReason` and `botProcess` already use.

### 2. Shellie's file tools

A server on this computer (MCP over HTTP), one per run, with a secret of its own, closed when the run ends. The part of
`lookServer.ts` that speaks the protocol becomes shared.

| Tool | What it does |
| --- | --- |
| `read_file` | A text file or a part of it; a picture comes as a picture |
| `list_files`, `search_files` | Find files by name pattern, and lines by text |
| `write_file`, `edit_file` | Write a whole file; replace one exact text |
| `git_read` | `diff` (two commits), `log`, `show`, `rev-parse`, for the brain's work only. Not `status`: no option of git stops the filters that a repository's settings name |

- Each run gives one set of rules: folders to read, folders to write, and what is closed inside them. They say the same as the
  Claude Code rules of that work (`claudeBotSettings`, `claudeDreamSettings`, `brainOpencodePermission`), and where possible both
  come from one source.
- A path is resolved to the real file before it is judged, so a link, `..`, a short Windows name or another case cannot lead
  out. For a new file its nearest existing folder is judged.
- `git_read` takes a fixed list of options and starts git without a shell; options that write a file or start a program are
  refused.
- What is refused comes back as a plain sentence the model can act on. Answers have a maximum size.

### 3. Which work uses it

| Work | On Codex |
| --- | --- |
| Bots, except the Implementer; the Security auditor's reading | Closed run: reads its folder, writes in `out`. The bot that repairs a failed build also changes its worktree, all but `.git` and the agents' own settings folders |
| Brain jobs | Closed run in the brain's folder. Codex has no `/capture`, so Shellie puts the skill's text in the prompt. A brain needs no Update skills for it |
| Ask | Closed run without the write tools; a follow-up goes on in the same session |
| Dreams | Closed run with a dream's folders; Shellie's tools can write in `.claude`, so the detour for that is not needed |
| Pull request texts | The task's own idle Codex tab is asked first, as for the other two; else a run without any tools. Order when nobody picked: Claude Code, OpenCode, Codex |
| Brain terminal | A person is there, so a normal Codex tab, with the brain's rules in a file as a task's tab has |
| Learning | `sessions/` reads Codex's session files: what was typed and said, and the commands and web lines that learning reads for the other two. Never Shellie's own runs |
| Agent packages | What branch `opencode-packages` does for OpenCode, where Codex needs it. That branch goes first |

### 4. The Implementer

It builds and tests, so it needs commands. `codexCli.ts` fills in the same `BuildCli` as the other two.

- **The builder** gets the task's briefing, `workspace-write` in the task's folders, secret files closed by name as in a Codex
  tab, no push (`pushNowhere`), and nobody to ask. It has network, as the builder on the other agents has, because `npm ci` needs it.
- **It loads what a Codex tab of the task loads**: the person's Codex settings and MCP servers, and the repository's `.codex` only
  where the person trusted that folder. The builders on the other agents get the person's servers too. Its limits are named on the
  command line, so neither can loosen them.
- **It needs an OK of its own**, as building with OpenCode does (`botGrant`), since what it promises differs. The card says what is
  different: secret files are closed by name, and on which sandbox it runs.
- **The reviewer and the look at a running app** need no commands: closed runs.
- **On Windows** it uses MXC where the computer has it, else `elevated` when that is set up. Before the first build Shellie tries
  the real rules once: a file that must be closed, one that must be readable, a write. Only when all three are right can Codex be
  chosen there. Otherwise the choice shows why, and what to do: the approval that Codex asks for, on a person's click.
- `unelevated` is never used: it cannot close files.

### 5. Choosing it

- A Codex model is written `codex:<model>` beside `claude-code:sonnet` and `provider/model`, so one string stays enough. The
  pickers list what Codex lists itself (`codexModels`), and a model is tested in the closed run it will get.
- `BrainAgent` and `BotAgent` get `codex`. Places that ask "is it OpenCode?" become a question to the agent, so that the type
  checker names what is missing. The brain's options get `codexModel`; without one, the first model Codex lists.
- Codex counts as a first and a second model, is paid from the OpenAI budget and stops at Codex's own plan limit.

### 6. Cost

Bot, dream and brain runs are told apart by their folder, which the ledger does for every agent. New: a build's Codex sessions are
known by id (`botSessions`), and Security auditor runs, which OpenCode tells apart by title, by the session their run recorded. A
closed run keeps its session file, since that is where its tokens are read. Nothing changes in the CSV files.

## An older Shellie

Files that hold the agent's name are checked as a whole, and one unknown name makes Shellie start empty: `brains.json`, `botAgent`
of a task in `state.json` (that would lose every task), the queue of the ways of working, and the conflicts of a brain. **Release 0**
makes these readers survive an unknown agent: the brain, the task and the queue stay, and a brain's jobs wait with a reason. It
ships before the rest. Its plan starts with a search for every other place.

## Order

Each release is useful alone and merges only when the checks below pass on macOS and Windows. For releases 0 to 3, Windows on CI
is enough, since they need nothing of the Windows sandbox but its refusal. Release 4 needs a person at a normal Windows computer.

0. Readers that survive an unknown agent.
1. The file tools, the closed run, and the bots. **It starts with a trial on the owner's ChatGPT plan**: the same work items triaged
   on Claude Code and on Codex without commands, ten items, nothing posted. The owner sees both answers side by side, without the
   agent's name, and decides whether to go on. Only the closed run, the file tools and one bot are built before that.
2. The brain: jobs, Ask, terminal.
3. Dreams, pull request texts, learning from Codex sessions, packages.
4. The Implementer. **It starts with a trial on a normal Windows computer** without administrator rights, with MXC where it has
   it. If neither MXC nor `elevated` holds there, the Implementer on Codex waits on both systems; releases 0 to 3 stand.

## How it is checked

- **Permanent, on CI, on both systems:** the real Codex, pinned, under the names of real models, against a stand-in that tries to
  get out: read and write outside, also with `apply_patch`, follow a link, run a command, reach the network, start a helper, use a
  repository's own Codex settings. Started through Shellie's own `Platform`, so quoting on Windows is tried too. No account, no cost.
  Codex updates itself on people's computers, so a second job runs the same against the newest Codex each week.
- Unit tests for the path rules on both systems, first seen to fail.
- By hand with the real plan, on macOS: one of each kind of work, its cost compared with what Codex wrote.

## Left to the builder

File and function names, the exact limits on answer size, the wording on screen within `docs/words.md`, and how the shared rules
are written down.

## Not known yet

- How to keep the person's own `AGENTS.md` out of a closed run. It cannot widen what the run may do, but it can colour an answer.
- How well a real model works without its commands (release 1 starts with it).
- MXC, and a Windows computer without administrator rights (release 4 starts with it).
- Whether the closed run can be started through npm's `.cmd` file on Windows, whose quoting is fragile. If not, Shellie starts the
  program behind it.
- `-c` is deprecated. If Codex drops it, the closed run needs a profile file in the person's Codex folder and must then switch off
  their own servers and instructions by name. The weekly job says so in time.
