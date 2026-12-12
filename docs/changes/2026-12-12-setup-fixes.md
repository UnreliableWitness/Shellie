# Setup fixes: install and sign in from the list

Asked for: what the setup check finds missing should be fixable from the list itself, in a terminal the person
can see, with the official installers and a manual way when none can run. This is Part 2 of three. Part 1 (the
check and the list, `2026-12-12-setup-check.md`) is merged; Part 3 (the invite) is not built yet.

Spec: `docs/superpowers/specs/2026-12-12-setup-check-and-invite-design.md` (Step 2: fix from the list, and the
anti-goals). Plan: `docs/superpowers/plans/2026-12-12-setup-check-and-invite.md` (Part 2, tasks 5-8).

## What it does now

- **Recipes** (`src/main/setup/recipes.ts`, the command lines behind `Platform.installWays` and `signInWay` in
  `src/main/platform/setupWays.ts`, `darwin.ts`, `windows.ts`): per check and platform an ordered list of ways, each a
  command line shown before it runs and run as written. A way is offered only when what it needs is there (winget,
  brew, npm; Copilot's npm way only with Node 22 or later); a line with none shows only its download page.

  | Check | Windows ways, in order | macOS ways, in order | Download page |
  |---|---|---|---|
  | Git | `winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements` | `xcode-select --install` | https://git-scm.com/downloads |
  | Node.js | `winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements` | `brew install node` | https://nodejs.org/en/download |
  | Claude Code | `irm https://claude.ai/install.ps1 \| iex`, then winget `Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash`, then `brew install --cask claude-code` | https://code.claude.com/docs/en/setup |
  | OpenCode | `npm i -g opencode-ai` | `brew install opencode`, then `npm i -g opencode-ai` | https://opencode.ai/docs/ |
  | GitHub Copilot CLI | winget `GitHub.Copilot`, then `npm i -g @github/copilot` | `brew install --cask copilot-cli`, then `npm i -g @github/copilot` | https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli |

  Sign-ins: `claude auth login`, `opencode auth login`, `copilot login`, all interactive in the same terminal.
  Pages read on 2026-12-12: code.claude.com/docs/en/setup and /cli-reference; opencode.ai/docs and
  github.com/anomalyco/opencode; docs.github.com (install-copilot-cli, authenticate-copilot-cli);
  git-scm.com/install/windows and /install/mac; github.com/microsoft/winget-pkgs (OpenJS/NodeJS/LTS);
  learn.microsoft.com (winget).
- **The runner** (`src/main/setup/SetupFixes.ts`, IPC `setup:fixes`, `setup:run`, `setup:stop`, `setup:identity`,
  events `setup:fixState` and `setup:changed`): runs the chosen ways one after another in one terminal (`setup-fix`,
  owner `shellie-setup`, in the home folder; never a task's, never adopted after a restart, killed at quit), stopping
  at the first that does not fix its line. Malformed steps are refused ("Nothing to run") before the run starts.
  After each exit it reads the PATH again (Windows) and probes the line: fixed is ok whatever the exit code (winget
  exits non-zero for "already installed" when only Shellie's PATH was stale), a non-zero exit with the line still a
  problem is failed, exit 0 and still a problem is not-found, or handed-off after a hands-off way (`SetupWay.handsOff`,
  only macOS' `xcode-select --install`, which opens Apple's installer window and exits at once), Stop is cancelled. An
  agent install that leaves the agent signed out (Claude Code) counts as ok: its sign-in becomes the line's next fix,
  and a later step `{ checkId: agent, wayId: 'login' }` finds it. Each `setup:fixState` carries the running (or last)
  step's command line, so a page following a run it did not start shows the right "Running: ...". Stop passes the
  process id to the tree kill only while the step's process runs (between steps a stale id could belong to another
  process by now).
  The terminal's own kill and stop go through the runner; restart is refused. Telemetry `setup.fix` (check kind,
  way id, outcome, seconds; no output).
- **The PATH refresh** (`Platform.refreshPath`, `src/main/setup/refreshPath.ts`): on Windows the machine and user
  PATH are read from the registry after an install and put into Shellie's own environment, so later probes and new
  terminals find the tool; elsewhere a no-op.
- **The list** (`src/renderer/components/setup/`): each problem line has its first way as a button beside its state
  ("Install", "Sign in"), and with more than one way an "Other ways" disclosure: the other ways by label, Open
  download page and Copy command (the first way's command line). A line with no way says "Shellie can't install
  this by itself on this computer." with Open download page. "Your name and email in git" shows a Name and Email
  form with Save (main refuses an empty name and a malformed email; the refusal shows under the form). A refused
  Azure DevOps token has "Update token", to the connection in Settings. An installed agent whose sign-in is unknown
  (Copilot, usually) keeps its sign-in under Other ways only. The fixes are read when the list opens with a problem
  or such an agent line and again on each `setup:changed` (reading them probes the installers), never on Home; Home's Fix still opens the
  This computer page.
- **The panel** (`SetupTerminal.tsx`) opens under the list: "Running: <command line>" (and "Step 2 of 3") over the
  terminal task tabs use (`TerminalView`, its exit bar off), with Stop. It shows the terminal only once a step's
  process started; it stays, with every step's output, until Close or leaving the page. How it ended: "That didn't
  work." with Try again (from the failed step), Open download page and Copy command; "Installed, but Shellie can't
  find it yet." with Check again, and "Quit and reopen Shellie." once Check again still finds it missing (or a second
  not-found); "Finish Apple's installer window, then Check again." with Check again after a handed-off (never the
  quit-and-reopen line); "Stopped."; an ok needs no words (the line turns Ready). Other fix buttons are disabled while it runs.
  A run keeps going when the page is left (installs are long): main keeps the current run, or the last run's end,
  and `setup:fixStatus` gives it to the page when it opens again, so the panel shows it running (with Stop, the line
  buttons disabled, the terminal attached again with the current step's output) or how it ended, with its buttons.
  Close forgets that end (`setup:fixClear`); a new run replaces it.
- **Set up everything** (`SetupEverything.tsx`), shown when its list has two or more items, unticked agent installs
  counted (git missing plus one optional agent not installed shows it, the agent unticked): a confirmation "Shellie will
  run these, one after another:" with the command lines numbered in order (git, Node.js only when a ticked agent
  installs with npm, the agent installs as checkboxes, then the sign-ins: "Sign in to Claude Code: claude auth login"
  after each ticked install, from the install fix's `thenSignIn`, and for installed but signed-out agents that are
  needed or named; unticking an agent takes out its install and its sign-in), "Windows may ask
  for permission during an install." when a step uses winget, Run them and Cancel. Agents ticked: those an invite
  names (prop `agents`, for Part 3), else Claude Code only when no agent is installed. It is the page's one primary
  button while it shows; Continue on the This computer page steps back to a plain button.
- **Fake mode for hand checks** (`src/main/setup/fake.ts`): `SHELLIE_SETUP_FAKE=1` (dev only, ignored when packaged)
  replaces every way's command line with a harmless `echo` plus a short sleep, and an exit 0 marks the line ok
  without probing; `SHELLIE_SETUP_FAKE_FAIL=<check id>` makes that check's stand-in exit 1.

## Verified

- Unit tests: recipes per platform and installer (an agent install carries its sign-in), the PATH refresh, the runner (order, stop at first failure,
  skipped steps, not offered, spawn failure, stop on macOS and Windows, fake mode, the identity's refusals, an agent
  install left signed out counting as ok, `status` while running, after the end and after `clear`), and the renderer (`SetupTerminal.test.tsx`, `SetupEverything.test.tsx`,
  `IdentityForm.test.tsx`): the button per fix kind, manual-only lines, Other ways and Copy command, Update token,
  when fixes are read, the panel's command line and Stop, the four outcomes, no terminal when nothing started, the
  confirmation's order (installs then their sign-ins), ticks, unticking removing both steps, when it shows, Windows
  note and the exact steps sent, the identity form's two refusals, and a page opened during a run (panel with Stop,
  fix buttons disabled) or after a failed one ("That didn't work.", Try again, Close clearing it in main).
- The review round (fix status, sign-ins after installs, when Set up everything shows) was checked by tests only, not
  in the dev app.
- The whole-branch review wave, by tests only: a non-zero exit with the line fixed is ok (also an agent install left
  signed out, the run going on); a hands-off way's exit 0 is handed-off and stops the run, its failure or fix is
  failed or ok as any other, and the macOS git way is hands-off; install then sign-in in one run; every state's
  command line, and a followed run showing it; malformed steps refused without a stuck runner; Stop between steps
  passing no process id; the panel's handed-off words with Check again and no quit-and-reopen; an installed
  Copilot of unknown sign-in alone on the list reading the fixes and showing Sign in.
- Dev app in fake mode on a scratch data folder, with `PATH` without Homebrew, `HOME` pointing at an empty folder and
  `GIT_CONFIG_GLOBAL` pointing at an empty scratch file (CDP, light and dark): a Claude Code stand-in run from Other
  ways (the Homebrew way) going green and the line turning Ready; a failing stand-in (`SHELLIE_SETUP_FAKE_FAIL=claude`)
  showing "That didn't work." with Try again, Open download page and Copy command, its output kept (and the earlier
  run's above it); an OpenCode sign-in stopped with Stop ("Stopped."); a three-step run started through `setup:run`
  and followed by the open page ("Step 2 of 3", every step's output kept, stopping at the failing third); the
  identity form's two refusals, then a save that wrote only the scratch config (the real `~/.gitconfig` unchanged)
  and turned the line Ready. The Set up everything confirmation was rendered in the app with a made-up report of
  Windows ways (this Mac had no two lines with a way) to check its look, ticks and the Windows note; its Run them was
  not clicked there.

- After the simplify pass (which had no review of its own) a fresh reviewer read that commit: no path runs a command nobody clicked for, twice, or other than shown. Two things it found are fixed with tests: a probe of the installers that could not run (a slow first launch) is no longer remembered, and the installers are forgotten after an install step also when the step breaks.

## Known gaps

- No real install or sign-in was run, on macOS or Windows. Hand scenarios from the spec, all not run:
  - H1. A clean Windows 11 profile without git, Node or an agent: Set up everything, sign in, connect, clone, start a
    task (also needs Part 3).
  - H2. Windows without winget: every line falls back to the manual way.
  - H3. Declining Windows' administrator prompt during the git install: "That didn't work." and the manual way.
  - H4. macOS without the command line tools: the `xcode-select --install` way.
  - H5. A machine with everything present: all green within five seconds, nothing on Home.
- "Installed, but Shellie can't find it yet.", "Quit and reopen Shellie." and "Finish Apple's installer window, then
  Check again." were not seen in the app: in fake mode an exit 0 always marks the line ok. They are covered by tests.
- OpenCode installs the 1.x package (`opencode-ai`) although a v2 line exists (`@opencode/cli`, installed by
  `https://opencode.ai/v2/install`, no Windows package manager). Shellie's OpenCode support is verified on 1.19, so
  the owner decides when to move.
- Node.js is put before an agent only when the agent's chosen way is npm, and an npm way is only offered when npm is
  there already, so on a computer without Node an npm-only agent (OpenCode on Windows) has no way (only its download
  page) until Node is installed and the list checked again: Set up everything does not chain that by itself.
- On Windows, Stop during an install that runs elevated (after the administrator prompt) cannot end it: the panel
  says "Stopped." while the installer may carry on.
- `runCommand` on Windows starts PowerShell non-interactively: a vendor script that asks a question through
  PowerShell itself would fail. Not checked on a real machine.
- When the PATH is read again after an install (Windows), the entries Shellie's own environment had added move after
  the machine and user entries.
- A Check again after a handed-off that still finds the line a problem counts as a try, so a not-found later in the
  same panel shows "Quit and reopen Shellie." at once.
- A page opened again mid-run shows only the current step's output (earlier steps' output went with the closed
  terminal view). A run that ended ok is not shown again.
- After a non-zero exit the runner still reads the PATH and probes the line (a fixed line is ok whatever the exit
  code), which can take a few seconds before "That didn't work." shows.
- Part 3 (the invite, which passes the agents to Set up everything) is not built yet.
