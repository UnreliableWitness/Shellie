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
- **When.** `setup:check` (with `force` for Check again) answers from a cache in memory; a check runs 20 s after
  the main window shows, and `setup:changed` carries every new report. Telemetry `setup.checked` has booleans and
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
  saves `agentsCheckedAt` (and the one-time tab pre-tick) through the helper the Agents section now shares
  (`agentsCheckedPatch` in `agentsPretick.ts`).
- **Home.** One quiet line above the Get started band, only while a needed check fails ("Git is missing on this
  computer."), with Fix (the This computer page) and Dismiss. Dismiss saves the failing ids, sorted and joined, in
  `onboarding.setupDismissed`; the line comes back only when a different set fails.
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

## Known gaps

- The git-missing Home line was not seen in the app: with git cut from `PATH` on this Mac, `xcode-select` went too
  and git read "Could not check" (correctly not a problem, so no line). Its words are covered by the tests.
- Not run on Windows.
- An app left open for days does not check again by itself, and opening the page shows the cached report; Check again is the way to a fresh one.
- The list only says what is missing: nothing installs or signs in from it yet (Part 2). No invite yet (Part 3).
- When no agent works, only Claude Code is named as needed; OpenCode would do as well.
