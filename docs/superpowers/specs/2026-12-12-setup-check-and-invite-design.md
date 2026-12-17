# Setup check and invite: a colleague is working on day one

Date: 2026-12-12. Owner's words: "make sure new users have a very smooth onboarding experience", "make sure dependencies are installed", "the app can notify and guide users in setting up Shellie". The new user is **a colleague** the owner sends the installer to. What the owner had to do by hand on 2026-11-30: "installing dependencies to ease their work like cli's and git and the join brains". Asked for: "everything planned out and implemented and test scenarios for all".

## Why

A colleague on a clean Windows machine could not start: git was not installed (`spawn git ENOENT`, fixed to a plain message in #431), then Git Credential Manager looped on sign-in (#433). Each failure showed only when a feature broke, and the owner had to tell them what to install and where the brain lives. Today Shellie:

- detects the three agent CLIs (`agents:detect`) but only whether they are installed, not signed in;
- says git is missing only when a git call fails, and asks for a quit and reopen after installing;
- checks nothing else, and nothing again after Get started is dismissed;
- needs the owner to send the Azure DevOps organization, project, repositories and brain address by chat.

## Goals

1. Shellie knows, at any time, what on this computer is missing or signed out, and shows it as one list with one fix per line.
2. The fix is a button: Shellie installs the tool or runs its sign-in, in a terminal the person sees, and the line turns green by itself, without restarting Shellie.
3. The owner sends one invite; the colleague opens it and is led from an empty machine to their first task, with the project, repositories and brain already named.
4. Every part has written test scenarios, automated where a test can reach, and a hand-run list for what needs a real clean machine.

## Non-goals

- Bundling git or Node inside Shellie (about 50 MB per platform, GPL obligations, and terminals and agents need a real install anyway).
- Updating tools that are installed (no "new version of git" notices).
- A product tour or feature tips.
- Linux.
- Installing anything without a click.
- Putting a token, key or password in an invite.

## Anti-goals

- A wizard that blocks the app: every step stays skippable, as Get started is today.
- A nag: nothing on Home unless something a feature needs is broken, and every notice can be dismissed.
- A fix that loops or fails silently: a failed install keeps its output on screen and offers the manual way.
- A slower start: the check never runs before the main window shows.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| A | Guide only: list what is missing, link to the download page | Cheap, cannot break; the colleague still installs everything by hand |
| **B** | **Shellie runs the official installers in a visible terminal** | Removes the hand work; depends on winget and vendor installers, so every line needs a manual fallback |
| C | Bundle git in the app | Git can never be missing; 50 MB, GPL, own updates, and it does not help the agent CLIs |

**Picked: B**, with A as each line's fallback. The owner answered "everything planned out and implemented" to the proposal that recommended B and an invite, so B and the invite are both in. Choosing B over C is Claude's recommendation that the owner accepted without comment.

## Built in three steps, one pull request each

Each step works by itself and is released before the next.

### Step 1: the setup check

**The list of checks** (`src/shared/setup.ts`, `src/main/setup/`): one registry, each entry with an id, a title, why Shellie needs it, a probe and (step 2) its fixes.

| Id | Looks at | States |
|---|---|---|
| `git` | `findGit()` and `git --version` | ok (version), missing |
| `git-identity` | `git config --global user.name` and `user.email` | ok, missing (only checked when git is there) |
| `claude`, `opencode`, `copilot` | installed (today's probe), then signed in | ok, signed out, missing, installed but sign-in unknown |
| `node` | `node --version`, `npm --version` | ok, missing |
| `ado:<connectionId>` | the stored token still signs in (`connections:verify`'s call) | ok, token refused, unreachable |

Signed in is read without an AI call. Claude Code: `claude auth status` (JSON `loggedIn`; its `email` and `orgName` are shown on the line and never sent as telemetry). OpenCode: `opencode auth list` (strip the colour codes; one credential or more is signed in; **none is "sign-in unknown", not signed out**, because OpenCode also runs on free models and on keys from the environment). Copilot CLI has no status command known to us and `copilot --help` hangs without a terminal: the builder looks for a config file that says who is signed in and otherwise reports "sign-in unknown". Unknown counts as ok and says so. Every probe has the timeout.

On macOS `/usr/bin/git` exists without the command line tools and running it opens Apple's install dialog: the git probe asks `xcode-select -p` first and reports missing without touching the shim.

**Needed or optional.** Needed: `git`, `git-identity`, and one agent installed and signed in. Optional: the other agents, `node` (shown as needed when a repository's setup commands or an agent install use npm), each connection. The summary is one of: all set, N things to fix (needed), or all set with N optional.

**When it runs.** On demand (the page's Check again), when the setup page or Get started opens, and once in the background after the main window has shown, at most once a day. Probes run in parallel with a timeout each (the agent probe's 5 s); a timeout is "could not check", never "missing". The result is cached in memory with its time. An offline machine gives `ado:*` "unreachable", which is not a problem to fix.

**Where it shows.**
1. **Settings › This computer** (new, user scope): the full list, grouped Needed and Optional, each line with its state, the version or account when known, and why Shellie needs it. Check again at the top.
2. **Get started**: step 1 changes from "Agents" to "This computer": its card names what is missing ("Git and Claude Code are missing") or "Everything Shellie needs is here", and opens the same list with the step strip. The agents' tab choices (today's Agents page) stay reachable from that page and from Settings as now; `agentsCheckedAt` keeps its meaning (the step was opened and continued).
3. **Home**: one quiet line in the existing Get-started band place, only when a needed check is failing ("Git is missing on this computer. Fix"), with Dismiss; dismissed per problem, it returns only when a different needed check fails.
4. **At the point of use**: the existing git-missing error and "No agent CLI found" texts gain an "Open setup" action that goes to the list.

IPC: `setup:check` (args: `force?: boolean`, result: `SetupReport`), event `setup:changed`. Telemetry: `setup.checked` with booleans and counts only (which ids are ok, no versions' paths, no account names); documented in `docs/telemetry.md`.

### Step 2: fix from the list

**Recipes** (`src/main/setup/recipes.ts`, behind `Platform`): per check, per platform, an ordered list of ways, each a command line shown to the person before it runs, and a manual page.

| Check | Windows | macOS | Manual page |
|---|---|---|---|
| git | `winget install --id Git.Git -e --source winget` | `xcode-select --install` | git-scm.com/downloads |
| node | `winget install --id OpenJS.NodeJS.LTS -e --source winget` | `brew install node` when brew exists | nodejs.org/download |
| claude | the vendor's PowerShell installer | the vendor's shell installer | the vendor's install page |
| opencode | `npm i -g opencode-ai` | the vendor's installer, else npm | opencode.ai |
| copilot | `npm i -g @github/copilot` | the same | the vendor's page |
| sign-ins | `claude auth login`, `opencode auth login`, `copilot` (its own `/login`) | the same | |
| git-identity | a two-field form in the line (name, email), saved with `git config --global` | the same | |

The exact command lines are verified against each vendor's current install page when the step is built, and the page checked is recorded in the change note. A way is offered only when its own needs are met (winget present, npm present, brew present); with none, the line shows only the manual way: Open download page and a copyable command.

**Running a fix.** Fix on a line opens a terminal panel under the list (a pty through `TerminalManager`, in the person's home folder, not tied to a task) with the command already printed, and runs it. The person answers anything the installer asks, including Windows' own administrator prompt; Shellie never raises its own rights. "Set up everything" at the top first lists every command it will run, in order (git, node when a chosen install needs npm, agents, then sign-ins), and runs them one after another in the same terminal after one confirmation, stopping at the first failure. **Which agents:** only what is needed. With an invite open, the agents the invite names (the inviter's own task tabs); without one, no agent when one is already installed, else the one the person ticks in the confirmation (Claude Code ticked by default). It never installs an agent nobody chose.

The fix terminal is one terminal under a reserved owner id (not a task): left out of task counts, attention and the adoption of terminals after a restart, and killed when Shellie quits.

**After a fix.** When the command exits: on Windows the PATH is read again from the registry (machine and user) and put into Shellie's own environment, so later probes and new terminals see the tool (`Platform.refreshPath()`); `gitBinary`'s cached lookup already retries until found. Then that line is probed again. Exit code 0 but still missing: "Installed, but Shellie can't find it yet. Check again", then the manual way with "quit and reopen Shellie" as the last resort. Non-zero exit: "That didn't work", the output stays, Try again and the manual way. A fix never retries by itself.

**Sign-in fixes** run the tool's own login in the same panel; the line is probed again when the command exits.

**Azure DevOps token refused**: the line's fix is today's "Update token" for that connection.

Telemetry: `setup.fix` (check id, way kind, outcome ok/failed/cancelled, duration); no command output.

### Step 3: the invite

**What it is.** A link `shellie://invite?d=<base64url of JSON>` and the same text to paste. The JSON (`InviteSchema`, version 1):

- `from`: the inviter's name as they typed it (optional, shown as "Ask <name> for access");
- `provider`: `azure-devops` (the only value version 1 accepts; "Invite a colleague" is not offered on a project of another provider);
- `organizationUrl`, `project`, `connectionName`;
- `agents`: the agent ids the inviter's new tasks open (so the colleague installs the same ones);
- `repos`: `{ name, remoteUrl }[]` (the repositories linked to that connection; the address is each one's `origin`, read when the invite is made, with a user part such as `org@` taken out; a repository without a usable https or ssh address is left out and named on the Invite page as left out);
- `brains`: the join links of the connection's shared brains;
- `costServerUrl` (optional, when the inviter is connected to one).

No token, key, email or local path. Opening an invite validates all of it with the rules that exist: the organization as `parseJoinLink` requires (Azure DevOps over https), each repository by `parseRepoUrl`, each brain by `isJoinLink`, the cost server by `validServerUrl` and https only (no localhost); a size cap (16 kB); anything else is refused with "This invite can't be read". An invite only fills in forms: nothing is installed, connected, cloned or joined without the person's click on that step.

**Making one.** Settings › Project gets "Invite a colleague": it shows exactly what the invite holds (the list above, as read-only lines), a name field for `from`, and Copy invite. Nothing is sent anywhere by Shellie.

**Opening one.** The link opens Shellie (the scheme is registered already; `invite` joins `join`), or the person pastes it into "Have an invite?" on Get started or in Settings › This computer. The invite is kept in the settings folder (`invite.json`) until finished or dismissed, so a restart in the middle (after installing git) comes back to it.

**The invite page** (`invite` screen) replaces Get started while an invite is open; for someone already set up, the link opens the page directly and Home shows "Continue your invite" until it is finished or forgotten. `main.ts` takes the link in the three places it takes a join link (argv, `open-url`, `second-instance`). Its steps, each a card with one button, done ones ticked by what is true on the machine (not by having clicked):

1. **This computer**: step 1's list, with step 2's fixes.
2. **Connect <project>**: today's Connect page with the organization and project filled and ticked; the person pastes their own token. The page links to Azure DevOps' token page and lists the scopes, as today.
3. **Repositories**: one line per repository. "Clone" asks once for a parent folder (default: the person's home `source` folder), clones, then goes through today's inspect and add, linked to the connection. An Azure Repos address is cloned with the connection's token (`gitAuth`); an address on another host with the machine's own git sign-in (and Shellie's GitHub sign-in when there is one), and when that fails the line says so and keeps "I have it already". "I have it already" picks a folder instead. Done when a repository with that remote is in Shellie. Needs steps 1 (git) and 2.
4. **Join <brain>**: one per brain; opens today's join page with the link. Needs git and step 2. When the person's account cannot open the brain's repository, today's message stands and adds "Ask <from> for access".
5. **Cost server** (only when the invite has one): the address filled in today's form; email and key are typed.

"Start working" at the end goes to Home and clears the invite. "Not now" keeps it; "Forget this invite" removes it.

Telemetry: `invite.created` (counts of repos and brains), `invite.opened`, `invite.step` (step kind, done), `invite.finished`; no names or addresses.

## Decisions

Owner's: the new user is a colleague; installs and brain joining were the hand work; build everything, with test scenarios.

Claude's calls (not discussed, open to correction):

- B over bundling git, with a manual fallback on every line.
- Needed means git, a git identity, and one signed-in agent; everything else is optional.
- Node is checked but optional.
- GitHub CLI and Azure CLI are not checked: Shellie no longer needs either.
- The check runs in the background once a day at most, after the window shows.
- Fixes run in a visible terminal; "Set up everything" lists its commands first.
- Three pull requests in the order check, fixes, invite.
- The invite carries the inviter's typed name and the cost server's address, and no personal data otherwise.
- The invite page replaces Get started while an invite is open.
- Cloning is offered from the invite only (not a general "clone a repository" feature).
- Invites are for Azure DevOps projects; the schema names the provider so GitHub can follow.
- "Set up everything" installs only the agents the invite names, or the one the person ticks.
- OpenCode without a stored credential and Copilot without a readable status are "sign-in unknown" and count as ok.

## Test scenarios

Automated (Vitest, main and renderer), per step:

**Step 1**
1. Every check maps probe output to its state: git present/missing; identity set/half set/missing and skipped without git; each agent installed + signed in, installed + signed out, missing, status command hangs (could not check), status output unreadable (unknown).
2. A probe that throws or times out never yields "missing".
3. Summary: all needed ok; one needed failing; only optional failing; no agent at all; one agent signed out and another signed in (ok).
4. `ado:*`: token ok, refused (401), offline (unreachable, not a problem).
5. Cache: a second call within the day does not probe; `force` does; the background run waits for the window.
6. Settings › This computer renders groups, states, Check again; Get started's first card names what is missing; Home shows the line only for a needed failure, Dismiss hides it, a different failure shows it again.
7. Platform probes on Windows and macOS command builders (quoting, PowerShell form).

**Step 2**
8. Recipes: for each check and platform the right ways in order; a way is left out when its need (winget, npm, brew) is missing; no way leaves only the manual one.
9. Run: the command shown is the command spawned; exit 0 then found gives ok; exit 0 and still missing gives the "can't find it yet" state; non-zero keeps output and offers Try again; closing the panel mid-run reports cancelled and kills the process tree.
10. `refreshPath` on Windows merges machine and user PATH from the registry reader, expands `%VAR%`, keeps Shellie's own additions, and is a no-op on macOS.
11. "Set up everything": order, one confirmation, stops at the first failure, skips what is already ok.
12. Git identity form: saves both values, refuses an empty name or a malformed email, never passes them through a shell line.
13. Sign-in fix re-probes on exit; a refused Azure DevOps token routes to Update token.

**Step 3**
14. Invite round trip: made from a connection with repositories and brains, parsed back equal; no field of the stored connection's token or path appears in it (asserted on the encoded text).
15. Refusals: not base64, not JSON, wrong version, a non-Azure organization, an http or credentialed repository address, a non-join brain link, a cost server that is not https, over 16 kB, unknown extra fields dropped.
16. `shellie://invite` from argv (Windows), `open-url` (macOS), before the window loaded (pending) and while running; a join link still opens the join page.
17. The invite survives a restart (`invite.json`), is cleared on Start working and on Forget.
18. Step states from the machine: each of the five steps done and not done; repositories done by remote match (case and `.git` insensitive); steps 3 and 4 locked until git and the connection exist, with the reason shown.
19. Clone: runs with the connection's token in the environment (never on the command line), into parent/name; an existing folder is refused with a message; a failed clone leaves no half folder registered; then inspect and add with the connection id.
20. Connect page prefilled from an invite; the cost server form prefilled.
21. Invite a colleague in Settings shows exactly what the invite holds and copies it.

Hand-run on real machines (recorded in each change note as run or not run):

- H1. A clean Windows 11 user profile without git, Node or any agent: open an invite, Set up everything, sign in to one agent, connect, clone, join the brain, start a task.
- H2. Windows without winget (or with it disabled): every line falls back to the manual way.
- H3. Declining the administrator prompt during the git install: the line says it did not work and offers the manual way.
- H4. macOS without the command line tools: `xcode-select --install` path.
- H5. A machine where everything is present: the check is all green in under five seconds and Home shows nothing.
- H6. An account without access to the brain's repository: the join step says to ask the inviter.

## Left to the builder

File layout under `src/main/setup/` and `src/renderer/components/setup/`; the terminal panel's wiring to `TerminalManager`; the exact copy, within the tone of today's Get started; where the parent folder for clones is remembered; how Copilot's sign-in is read.

## Known limits, said up front

- H1 to H4 need machines this session does not have; until someone runs them, the Windows install path is proven by tests of the commands and states only.
- winget may ask for administrator rights and is not on every Windows machine.
- A vendor changing its installer breaks that line's automatic way until the recipe is updated; the manual way keeps working.
