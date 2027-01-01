<div align="center">

<a href="https://github.com/UnreliableWitness/Shellie/releases/latest"><img src="docs/screenshots/banner.jpg" alt="Shellie. Every task its own workspace. Every agent briefed. Every euro counted." width="100%" /></a>

### Your agents write the code. Shellie runs the project.

The desktop app for teams that build software with AI agents.

Pick a work item, press **Start**. Shellie makes the workspace, briefs your agents, counts what they cost<br />
and opens the pull request.

[![Download for Windows](https://img.shields.io/badge/Download-for%20Windows-1f56a8?style=for-the-badge)](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie-Setup.exe)
[![Download for macOS](https://img.shields.io/badge/Download-for%20macOS-122f5c?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie.dmg)

[![Release](https://img.shields.io/github/v/release/UnreliableWitness/Shellie?sort=semver&label=release)](https://github.com/UnreliableWitness/Shellie/releases/latest)
[![CI](https://github.com/UnreliableWitness/Shellie/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/UnreliableWitness/Shellie/actions/workflows/ci.yml)
[![Downloads](https://img.shields.io/github/downloads/UnreliableWitness/Shellie/total?color=1f56a8)](https://github.com/UnreliableWitness/Shellie/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-122f5c)](LICENSE)

Free and open source · signed installers · updates itself

**Works with** Claude Code · GitHub Copilot CLI · OpenCode · Codex · Azure DevOps · GitHub

[See it](#see-it-work) · [Why](#why-shellie) · [The brain](#a-brain-that-knows-the-project) · [Bots](#bots-with-one-small-job-each) · [Dreams](#dreams-that-make-your-agents-better) · [Cost](#a-bill-you-can-explain) · [Get started](#get-started-in-five-minutes) · [Documentation](https://github.com/UnreliableWitness/Shellie/wiki)

</div>

## See it work

<p align="center">
  <img src="docs/screenshots/tour.gif" alt="A task in Shellie: Start in the sprint, the workspace being set up, then Claude Code reads the work item, finds in the project's brain that the carrier allows five minutes and not fifteen, and changes the code; then the diff with a review comment, then what it cost" width="100%" />
</p>

The work item asked for a 15 minute cache. The contract with the carrier says 5. The agent knew, because the project's
brain knew. You review the diff, send a comment back to the agent, and see that it cost €3.42.

<sub>Every picture on this page is the real app showing an invented project with invented numbers.</sub>

## Why Shellie

AI agents write code fast. Everything around them is still by hand: a checkout per agent, explaining the project again,
finding out which of five terminals is waiting for you, and working out who pays for the tokens.

| Without Shellie | With Shellie |
| --- | --- |
| Stash, switch branch, reinstall, forget where you were | **One click** makes a worktree, a branch and a set of terminals per task |
| Every agent starts from zero | Claude Code, OpenCode and Codex start with the **whole work item** and the **project's brain** |
| "Which terminal was asking me something?" | One list of tasks that shows **who is working, who is done and who needs you** |
| One AI invoice, no idea what it was for | **Every request priced** and tied to a task, work item, project and customer |
| What you taught an agent is gone tomorrow | Lessons go into the brain, and **dreams** turn corrections into rules |

## From work item to pull request

```mermaid
flowchart LR
    A["Work item<br/>or issue"] -->|Start| B["Worktree + branch<br/>set up for you"]
    B --> C["Claude Code · Copilot<br/>OpenCode · Codex · shell"]
    K[("Project brain")] -. briefs .-> C
    C --> D["Review the diff<br/>comment to the agent"]
    D -->|Finish| E["Pull request<br/>time booked, cost known"]
    E -. lessons .-> K
```

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/home.png" alt="My work: what needs you, your tasks with their cost, your pull requests" /><br /><b>My work.</b> What needs you now, across every project and organization.</td>
<td width="50%" valign="top"><img src="docs/screenshots/sprint.png" alt="The sprint in backlog order with time spent against the estimate and a Start button per item" /><br /><b>Sprint.</b> Your real backlog, time spent against the estimate, and Start on every row.</td>
</tr>
<tr>
<td valign="top"><img src="docs/screenshots/changes.png" alt="A side by side diff with a comment on a line" /><br /><b>Changes.</b> Comment on a line and send it straight to the agent.</td>
<td valign="top"><img src="docs/screenshots/week.png" alt="The week as columns of coloured blocks, one per task" /><br /><b>Week.</b> Your timesheet, filled in from what you worked on.</td>
</tr>
</table>

- **Agents that survive an update.** Terminals run on while Shellie updates or restarts. No agent is stopped halfway.
- **More than one repository per task.** Shellie sees which repositories the agent changes and opens a pull request for each.
- **Pull requests that explain themselves.** The agent that did the work can draft the description, in your repository's style.
- **Nothing lost.** Finish asks before it throws away uncommitted files or unpushed commits, and a finished task can be reopened.
- **Azure DevOps and GitHub side by side.** Sprints, boards, issues, pull requests and checks, for as many projects as you have.

## A brain that knows the project

Drop in the statement of work, the meeting transcript, the slide deck, the mail in which the customer decided. An agent
turns them into a linked wiki with sources, and every task's Claude Code, OpenCode and Codex can read it.

<p align="center">
  <img src="docs/screenshots/brain.jpg" alt="A brain's home: the project's repositories in the middle, every page a star around them, grouped in named chapters, with a box to ask a question" width="100%" />
</p>

- **Feed it anything.** PDF, Word, PowerPoint, Excel, Outlook mail, draw.io, transcripts, your wiki and the
  facts of your Azure environments. Files that look like they hold a password or key are refused at the door.
- **Ask it anything.** Answers come with their sources, and say when they rest on pages nobody has checked.
- **It argues with itself.** When two sources disagree, Shellie shows both claims side by side and you decide once.
- **It reads like a book.** Chapters in order, long reads that explain a topic, and a letter when something you read
  has changed. Host the small [Shellie Reader](reader) and they are on your phone too, encrypted end to end.
- **It runs on the agent you choose:** Claude Code, OpenCode or Codex, with a second model for when a budget or plan is used.
- **Share it with one link.** A new colleague pastes the link, signs in once, and gets the project: its connection, its
  brain and its repositories.

- **It has a structure.** Kinds of pages, what each must say and how they connect, written as plain sentences, so
  an agent finds the decision and not just a page that mentions it.
- **It is the project.** The brain holds the project's repositories, what each is for and how to set them up, so a
  task or a bot starts from the brain alone.

A brain is a plain git folder of Markdown. It is yours, on your machine, and readable without Shellie.

## Bots with one small job each

<table>
<tr>
<td align="center" width="16%"><img src="assets/bots/octopus.svg" width="84" alt="" /><br /><b>Triage</b><br /><sub>sizes each new work item and says what is missing</sub></td>
<td align="center" width="16%"><img src="assets/bots/crab.svg" width="84" alt="" /><br /><b>PR reviewer</b><br /><sub>points at the lines a person should look at</sub></td>
<td align="center" width="16%"><img src="assets/bots/shrimp.svg" width="84" alt="" /><br /><b>CI fixer</b><br /><sub>fixes a failed build and waits for your push</sub></td>
<td align="center" width="16%"><img src="assets/bots/snail.svg" width="84" alt="" /><br /><b>Brain keeper</b><br /><sub>proposes what the brain should learn from closed work</sub></td>
<td align="center" width="16%"><img src="assets/bots/puffer.svg" width="84" alt="" /><br /><b>Scope guard</b><br /><sub>says when a request falls outside the project</sub></td>
<td align="center" width="16%"><img src="assets/bots/seahorse.svg" width="84" alt="" /><br /><b>Wiki keeper</b><br /><sub>corrects the page a merge made untrue</sub></td>
</tr>
</table>

<p align="center">
  <img src="docs/screenshots/bots.png" alt="The Bots page: the project's bots, what each starts on, its agent, and its runs and cost" width="100%" />
</p>

They run on your own computer, on the agent and model you choose (Claude Code, OpenCode or Codex), and you see what each
one did and cost. Every colleague allows a bot before it runs in their name, a new one can practise before it goes live,
and none of them can merge. Need another? **Say what it should do** and Shellie drafts it.

There is also an **Implementer**: for a small, low-risk bug or task it works as a senior developer of your team. It
asks on the item when something is unclear, builds in a task of its own, and leaves the pull request for a person to
open. On Codex it only checks and asks for now; it builds on Claude Code or OpenCode.

## Dreams that make your agents better

You told the agent "cents, not euros" on Monday. And again on Thursday. While your machine is idle, Shellie reads back
over past sessions and proposes what would have saved you the trouble, **with your own words as the evidence**. It
starts as a way of working in the brain; make it a rule and the next dream proposes the rule file as a pull request.
Dreams are off until you switch them on, and run on the brain's agent and within its daily limit. They
cannot run on Codex yet: a brain on Codex needs a second model on Claude Code or OpenCode for them.

Shellie also learns **ways of working**: how a kind of work went well in this project, step by step, learned from
your team's sessions and from what happened to the pull request afterwards. They live in the brain. Most go in by
themselves and you can take each one back; Shellie asks you first when one would change your own words or reach
another system. The next task and the bots start from them as ideas, not as orders.

<p align="center">
  <img src="docs/screenshots/dream.png" alt="The Dreams tab: a proposed way of working in three steps, with Keep it, Change the words first and Leave it out" width="100%" />
</p>

## A bill you can explain

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/usage.png" alt="One task's cost per model, its time, tokens and sessions" /><br /><b>Per task:</b> cost per model, your time against the agents', every session.</td>
<td width="50%" valign="top"><img src="docs/screenshots/cost.png" alt="The cost report per customer with person hours and agent hours" /><br /><b>Per customer:</b> a report by project, work item or task, ready to export.</td>
</tr>
</table>

- Every Claude Code, Copilot CLI, OpenCode and Codex request becomes a priced record in euros, on the task that made it.
- People's tasks, bots, dreams and the brain are counted apart, with person hours and agent hours beside the cost:
  what you need to invoice work that agents did.
- Set a monthly budget for Claude, Copilot, OpenAI and every other provider, and see what is left today and the forecast.
- Mark a task as not billable. Export to CSV. Or connect your company's own cost server.
- Prices come from one built-in table, so everyone on the team gets the same number.

## Get started in five minutes

| | |
| --- | --- |
| **Windows** | Run [`Shellie-Setup.exe`](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie-Setup.exe) |
| **macOS** (Apple Silicon) | Open [`Shellie.dmg`](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie.dmg) and drag Shellie to Applications |

You need git and at least one agent: Claude Code, GitHub Copilot CLI, OpenCode or Codex, with your own subscription or key.
**Get started** in the app checks what your computer has, then walks you through the rest:

1. **Does your team use Shellie already?** Paste a colleague's link, or let Shellie look for the project.
2. **If not, add your project.** On GitHub you sign in and choose its repositories, and Shellie makes the brain and
   downloads them. For Azure DevOps you paste a personal access token, then add a repository.
3. **Press Start** on a work item or issue.

Every step, and every other part of the app, is explained in the
[documentation](https://github.com/UnreliableWitness/Shellie/wiki).

<details>
<summary><b>Windows SmartScreen warns about the installer</b></summary>

The installer is signed, but SmartScreen also counts how many people have installed a new publisher's app. Check that the
publisher is **Hoebeke, Dries**, then choose **More info → Run anyway**.

</details>

<details>
<summary><b>What the Azure DevOps token needs</b></summary>

**Work Items (Read & write)**, **Code (Read & write)**, **Project and Team (Read)**, **Build (Read)** and, for a brain, **Wiki (Read)**.
The Wiki keeper bot needs **Wiki (Read & write)**. Tokens are encrypted with the operating system's secure storage and
go nowhere but to Azure DevOps.

</details>

<details>
<summary><b>Set up a repository with <code>.shellie.yml</code></b></summary>

Every key is optional. Without the file, Shellie branches from the repo's default branch and runs `npm ci` when the
repo has a `package-lock.json`. Values you change in **Settings › Repository** are kept on your machine and win over
the file; **Create .shellie.yml** writes one for you. Unknown keys make the file invalid, and Settings says so.

```yaml
# .shellie.yml, at the root of the repo
base: develop                     # branch new tasks start from
branch: "{type}/{id}-{slug}"      # {type}: feature or bugfix, {id}: the work item, {slug}: its title

copy:                             # untracked files copied from the main checkout
  - .env.local
  - appsettings.Development.json

copyAgentConfig: true             # default: also copy untracked opencode.json(c), .opencode/, .mcp.json,
                                  # .claude/settings.local.json and .vscode/mcp.json; false turns it off

setup:                            # runs in a Setup tab once the terminals are open
  - npm ci
  - npm run build:deps

run:                              # named commands: a Run button each, and `shellie run <name>` for agents
  dev: npm run dev
  seed: npm run seed

apm: [claude, copilot]            # agent packages per harness, or false to skip; default follows the task's tabs
review:
  collapse: ["**/*.snap", "package-lock.json"]   # folded in the Changes view
```

Two more files at the repo root are read when present: `apm.yml` (its `targets:` limit which harnesses get agent
packages) and `.shellie-pr.md` (a style guide for the pull request summary).

</details>

## Your code, your keys, your machine

- **No Shellie account.** The app runs on your computer and talks to your tracker with your own sign-in. Agents run
  on your own subscriptions.
- **Secrets stay out of the agents' environment.** Shellie keeps each repository's secrets encrypted, per environment.
  Your dev server gets them, and Claude Code, Copilot, OpenCode and Codex do not.
- **Cost records hold no code.** Sending them to a cost server is off until you connect one, and then the
  work item's title and type go along, but never prompts, responses, code or paths.
- **Open source, MIT.** Read it, build it, change it.

<details>
<summary><b>How secrets work, and what they do not protect against</b></summary>

**Settings › User › This computer › Secrets** and **Settings › Repository › Secrets & env** keep each repo's secrets encrypted on your
machine (Electron `safeStorage`), one value per environment: Development, Test, UAT and Production. Shellie finds
what the repo already has (`.env*` files, `appsettings.<Environment>.json`, launch profiles, .NET user secrets,
`.vscode/launch.json`, docker-compose, `local.settings.json`, `secrets/` folders) and imports what you tick; worktrees
then get their env files without those values. The values go only into the tabs you give them to (Setup, the dev
server, tests, and your own shell if you choose), never into Claude Code, Copilot, OpenCode or Codex tabs. Agents run the dev
server and other named commands through `shellie run <name>` (tests run directly in the agent's shell, without secrets), which runs the repo's named command with the secrets in a Shellie tab
and hands back masked output. A task picks its environment when it starts and can switch from the task bar; UAT and
Production ask first and show a coloured band, and Production goes back to Development after 60 minutes and at
Finish. Claude Code, OpenCode and Codex are denied reading the untracked secret files (Copilot has no such setting), and a
stored value showing up in agent output, in Changes or in the branch Finish pushes is masked and flagged, and pauses
the tab for Production. This guards against accidents, not against an agent set on leaking: an agent can change what
a named command runs, which is why UAT and Production runs show the resolved script before you approve them. Nothing
changes for a repo until you import something.

</details>

<details>
<summary><b>What anonymous usage data is collected, and how to turn it off</b></summary>

Shellie sends anonymous usage events and errors to Azure Application Insights to find bugs. Paths and repo, task, work
item and organization names are scrubbed first, and local builds send nothing. Turn it off in **Settings › User ›
About** or with `SHELLIE_TELEMETRY=0`. Everything collected is listed in [docs/telemetry.md](docs/telemetry.md).
Crash dumps stay on your machine, under `Crashpad` in Shellie's data folder; they can hold secrets, so look before you
share one.

</details>

## Built by its own agents

Shellie's issues are triaged, implemented, reviewed, fixed and merged by agents on GitHub Actions
([how that works](docs/agents.md)), and new versions ship up to twice a day. Every change has a note that says what it
does, what was checked and what was not: [docs/changes](docs/changes).

**Found a bug or miss something?** [Open an issue](https://github.com/UnreliableWitness/Shellie/issues/new/choose). A weak spot in the security? [Tell it privately](SECURITY.md). If Shellie saves you a stash today,
[give it a star](https://github.com/UnreliableWitness/Shellie) so others find it.

<details>
<summary><b>Build it yourself</b></summary>

```bash
git clone https://github.com/UnreliableWitness/Shellie.git
cd Shellie
npm install        # also fixes node-pty's spawn-helper permissions
npm start          # run the app
SHELLIE_USER_DATA=/tmp/shellie-fresh npm start   # run on a separate, fresh data folder
```

| Command | What it does |
| --- | --- |
| `npm test` | Vitest unit tests |
| `npm run typecheck` | TypeScript, no emit |
| `npm run lint` | oxlint and oxfmt |
| `npm run icons` | Render the app icons from `assets/icon/*.svg` |
| `npm run reader:build` | Build the phone reader's server and site in `reader/` |

**Built with** Electron, React, TypeScript, xterm.js, node-pty, Monaco and Vite (Electron Forge). Platform-specific
shell, path and process logic sits behind a `Platform` interface, so Windows and macOS are module swaps.

**Releases**: twice a day, at 12:00 and 17:00 Brussels time, the app changes merged to `main` since the last release
become the next minor version, built for Windows and macOS (Apple Silicon) and published as a GitHub Release that
installed copies pick up through auto-update. **Release now** (Actions › CI › Run workflow on `main`) or a `vX.Y.Z` tag
releases at once; merges that only touch docs, tests or tooling make no version. See
[docs/windows-checklist.md](docs/windows-checklist.md) for checking a Windows build by hand.

**Agents on GitHub**: issues are triaged, implemented, reviewed, fixed and merged by agents on GitHub Actions; see
[docs/agents.md](docs/agents.md). What changed and why lives in [docs/changes](docs/changes), one note per change;
designs and plans live in [docs/superpowers/specs](docs/superpowers/specs) and
[docs/superpowers/plans](docs/superpowers/plans).

</details>

<div align="center">

[**Download Shellie**](https://github.com/UnreliableWitness/Shellie/releases/latest) · [MIT license](LICENSE)

</div>
