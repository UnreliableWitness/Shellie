# Setup check: what this computer has and lacks

Asked for: a colleague on a new computer should see at a glance what Shellie needs that is not there (git, a name
and email in git, an agent that is installed and signed in) instead of meeting it as an error halfway through a
task. This is Part 1 of three: the check and the list. Part 2 (fix from the list: install and sign-in buttons, a
PATH refresh) and Part 3 (the invite) are not built yet.

Spec: `docs/superpowers/specs/2026-12-12-setup-check-and-invite-design.md` (Step 1). Plan:
`docs/superpowers/plans/2026-12-12-setup-check-and-invite.md` (Part 1, tasks 1-4).

## What it does now

- **The checks** (`src/shared/setup.ts`, `src/main/setup/`): git, your name and email in git (only when git is
  there), Claude Code, OpenCode and GitHub Copilot CLI (installed, then signed in, read without an AI call), Node.js
  and each Azure DevOps connection's token. Needed: git, the identity, and one agent that works; the rest is
  optional. A probe that fails or times out says "Could not check", never "missing"; unknown and unreachable are not
  problems. On macOS the git probe asks `xcode-select -p` first so Apple's install dialog never opens.
- **How each line is read.** The identity is `git -C <home> config --includes --get user.name` (and `user.email`):
  system and global config with their `include`s, as a commit outside a repository sees them. When it is not set
  and the global config has an `includeIf` (`git config --global --get-regexp ^includeif\.`), the line is "Could not
  check", since a conditional include only applies inside a repository. An agent whose path probe timed out or
  could not run before printing a path (`timedOut` on `AgentProbe`; `agents:detect` callers still see not found)
  is "Could not check", not "Not installed"; an installed agent whose sign-in cannot be read is "Installed, sign-in
  not checked" (its line always carries a version or "installed", so the words can tell the two apart). `claude
  auth status` is read from the last line starting with `{` that parses with a `loggedIn` key, so a login shell
  profile printing its own braces does not break it. An Azure DevOps line asks `whoAmI` (the connection data call)
  and writes nothing: no `connections.json` status change and no `connections:changed`; a rejected token
  (`AdoError` unauthorized or `TokenUnavailableError`, as `withConnection` reads them) is "Token refused", anything
  else "Could not reach it".
- **The summary** is, in this order: something needed to fix; else "unsure" when git, the identity, or every agent
  that might work (none ok, one or more unknown) could not be checked ("Shellie could not check Git and Claude
  Code." on the page and in Settings beside Check again, and on Get started's card; Home shows nothing); else
  optional ones not set up; else all here.
- **When.** `setup:check` (with `force` for Check again) answers from a cache in memory, or runs a check when
  there is none: only the This computer page and Settings › This computer call it on open. Home's line and the Get
  started cards (page and Home band) call `setup:cached`, which returns the cached report or null and never starts a
  check, so the check that runs 20 s after the main window shows is the launch's only one unless a page asks.
  `setup:changed` carries every new report. Until a report exists, Get started's card 1 keeps its neutral line. Telemetry `setup.checked` has booleans and
  counts only (`docs/telemetry.md`).
- **Settings › This computer** (user scope, before Agents and terminals): the list grouped Needed and Optional,
  each line with one mark (a tick when ready, a warn mark only for a needed line that fails, a quiet ring
  otherwise), its state ("Ready · 2.54.0", "Not installed", "Not set", "Signed out", "Token refused", "Could not
  reach it", "Could not check", "Installed, sign-in not checked") and why Shellie needs it. Check again at the top
  shows "Checking…" while it runs.
- **Get started.** Step 1 is now "This computer" (the step key stays `agents`, so `agentsCheckedAt` keeps its
  meaning). Its card names what is missing ("Git and Claude Code are missing.", "Claude Code is signed out.") or
  says "Everything Shellie needs is here." with the tabs a new task opens. Its button opens the This computer page:
  the same list, the step strip, a link "Choose the tabs a new task opens" to the Agents page, and Continue, which
  saves `agentsCheckedAt` (and the one-time tab pre-tick; the button reads "Checking…" and is disabled while the
  agents are detected) through the helper the Agents section now shares
  (`agentsCheckedPatch` in `agentsPretick.ts`).
- **Home.** One quiet line above the Get started band, only while a needed check fails ("Git is missing on this
  computer."), with Fix (the This computer page) and Dismiss. Dismiss saves the failing ids, sorted and joined, in
  `onboarding.setupDismissed` (the latest 10 sets are kept); the line comes back only when a different set fails.
- **At the point of use.** A notice whose text or details hold the git-missing error ("Git isn't installed on
  this computer…", now built from `GIT_MISSING_START` in `shared/setup.ts`) gets an Open setup action to
  Settings › This computer; it is added in the store's `notify`, so every place that shows that error gets it. The
  Agents section's "No agent CLI found" line has an Open setup link too.

## Verified

- Unit tests for the summary, the probes, the service and its cache (tasks 1-3), and for the renderer
  (`SetupList.test.tsx`): groups and states, unknown not shown as a problem, Check again with `force` and
  "Checking…", `setup:changed` followed, card 1's texts, the page's Continue saving `agentsCheckedAt` and going on,
  the Home line shown for a needed failure, hidden for optional ones, hidden after Dismiss and back for a different
  failure, Open setup on the git-missing notice and on "No agent CLI found".
- Dev app on a fresh data folder (CDP, dark and light): Get started, the This computer page, Settings › This
  computer and Home with the line. The Home line was seen for real with an empty global git config
  (`GIT_CONFIG_GLOBAL` pointing at an empty file): "Your name and email in git are not set." with Fix and Dismiss;
  Fix opened the page with the warn mark on that line, Dismiss hid it and saved `["git-identity"]`. The git-missing
  notice showed Open setup and it opened Settings › This computer.

- Review fixes (same day): tests for the identity command, `includeIf` giving unknown and none giving missing, a
  timed-out agent probe, a failed detection versus an installed agent with unknown sign-in, a profile's braces
  before `claude auth status`, error mapping for Azure DevOps lines, a handler test that `setup:check` leaves the
  connection's status and broadcasts alone (a 401 gives "Token refused" while the status stays ok), the "unsure"
  summary and its precedence, `withNeeded` directly, Home never calling `setup:check` and showing the line when
  `setup:changed` arrives, Home silent for unsure, card 1's neutral line without a report, Continue busy, and the
  dismissed list kept to 10. Not rechecked in the dev app.

## Known gaps

- The git-missing Home line was not seen in the app: with git cut from `PATH` on this Mac, `xcode-select` went too
  and git read "Could not check" (correctly not a problem, so no line). Its words are covered by the tests.
- Not run on Windows.
- An app left open for days does not check again by itself, and opening the page shows the cached report; Check again is the way to a fresh one.
- The list only says what is missing: nothing installs or signs in from it yet (Part 2). No invite yet (Part 3).
- When no agent works, only Claude Code is named as needed; OpenCode would do as well.
- What `claude auth status` prints for an API key, Bedrock or Foundry sign-in is unverified; such a sign-in may
  read "Signed out" or "Installed, sign-in not checked".
- A recheck of the identity line uses the git line from before the recheck (Part 2).
- The setup check does not turn a connection red in Settings: its Azure DevOps lines only read.
