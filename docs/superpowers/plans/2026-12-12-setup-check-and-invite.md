# Setup check and invite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shellie checks what a computer needs, fixes it from one list, and an invite leads a colleague from an empty machine to a first task.

**Architecture:** A registry of checks in main (`src/main/setup/`) produces a `SetupReport` over IPC; the renderer shows it in Settings, Get started and Home. Fixes are recipes (command lines per platform) run in one non-task terminal through `TerminalManager`. An invite is a validated JSON in a `shellie://invite` link that fills existing forms (Connect, Add repository, Join brain).

**Tech Stack:** Electron main (TypeScript), React + zustand renderer, zod schemas in `src/shared`, Vitest. Formatting is oxfmt (`npm run lint`), not prettier.

**Spec:** `docs/superpowers/specs/2026-12-12-setup-check-and-invite-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Three pull requests: Part 1 (check), Part 2 (fixes), Part 3 (invite). Each is merged and green on macOS and Windows CI before the next starts.
- All shell, path and spawn logic goes behind `Platform` (`src/main/platform/`): no `process.platform` branch in `src/main/setup/` outside the platform modules.
- A probe that throws or times out is `unknown`, never `missing`. Probe timeout 5000 ms (Copilot hangs without a terminal).
- Nothing is installed, connected, cloned or joined without a click on that step.
- No token, key, email or local path in an invite; no account name, version path or command output in telemetry.
- The background check never runs before the main window has shown, and at most once per 24 h.
- User text (name, email, folder) never goes through a shell line: argv or environment only.
- Every part adds its own `docs/changes/2026-12-12-<topic>.md` and keeps `docs/telemetry.md` in step; never edit CLAUDE.md status lines.
- Checks before a part is done: `npm run typecheck`, `npm run lint`, `npm test`.
- Copy: plain words, the tone of today's Get started page; "Azure DevOps" in full; no em dashes.

## Review Focus

1. Windows PATH with `%USERPROFILE%`-style entries and a trailing semicolon after an install: `refreshPath` must expand and not duplicate (Task 6).
2. A tool installed in a folder with spaces (`C:\Program Files\Git\cmd`): probes and recipes quote it (Tasks 2, 5).
3. An invite pasted with surrounding spaces, line breaks from a chat app, or twice in a row: trimmed, joined, and the second open replaces the first after asking (Task 9, 11).
4. Check again clicked while a check runs, or a fix started while another runs: one run at a time, the second waits or is refused with a message (Tasks 3, 7).
5. A clone target that already exists, or a parent folder that was deleted since it was remembered: refused with a message, nothing registered (Task 10).

---

# Part 1: the setup check (PR 1)

### Task 1: shared types and summary

**Files:** Create `src/shared/setup.ts`, `src/shared/setup.test.ts`.

**Produces:**

```ts
export type SetupCheckId = 'git' | 'git-identity' | AgentId | 'node' | `ado:${string}`;
export type SetupState = 'ok' | 'missing' | 'signed-out' | 'refused' | 'unreachable' | 'unknown';
export type SetupCheck = {
  id: SetupCheckId;
  state: SetupState;
  /** Version, account or connection name shown on the line; never sent as telemetry. */
  detail: string | null;
  needed: boolean;
};
export type SetupReport = { checkedAt: string; checks: SetupCheck[] };
export type SetupSummary = { kind: 'ok' } | { kind: 'fix'; ids: SetupCheckId[] } | { kind: 'optional'; ids: SetupCheckId[] };
/** Whether a state is a problem to fix: missing, signed-out, refused. `unknown` and `unreachable` are not. */
export const isProblem: (s: SetupState) => boolean;
/** Marks `needed`: git, git-identity, and the agents as a group (see below). */
export function withNeeded(checks: Omit<SetupCheck, 'needed'>[]): SetupCheck[];
export function summarize(r: SetupReport): SetupSummary;
export const SETUP_TITLES: Record<'git' | 'git-identity' | AgentId | 'node', string>;
export const SETUP_WHY: Record<same keys, string>;
```

Agent rule: if any agent is `ok` or `unknown`-while-installed, no agent is needed; otherwise the agents that are installed but `signed-out` are needed, and when none is installed `claude` is needed. `node` and `ado:*` are never needed.

- [ ] **Step 1:** Write `setup.test.ts`: `summarize` gives `ok` when all needed are ok; `fix` with `['git']` when git is missing; `fix` with `['claude']` when no agent is installed; `ok` when claude is signed-out and opencode is ok; `fix` with `['claude']` when claude is signed-out and the others missing; `optional` with `['node']` when only node is missing; `unknown` and `unreachable` never appear in `ids`; git-identity missing while git missing lists only git.
- [ ] **Step 2:** Run `npx vitest run src/shared/setup.test.ts`, expect FAIL (module missing).
- [ ] **Step 3:** Implement `src/shared/setup.ts`.
- [ ] **Step 4:** Run again, expect PASS. Commit.

### Task 2: probes

**Files:** Create `src/main/setup/probes.ts`, `src/main/setup/probes.test.ts`. Modify `src/main/platform/Platform.ts`, `darwin.ts`, `windows.ts` and their tests.

**Consumes:** `ProbeRunner`, `runProbe`, `detectAgents` from `src/main/services/agentDetector.ts`; `findGit` from `gitBinary.ts`.

**Produces:**

```ts
// Platform additions
/** macOS: `xcode-select -p` (exit 0 when the command line tools are there); absent on Windows. */
gitToolsProbe?(): Command;
/** `<name> <args…>` with the user's PATH loaded, output on stdout (probeCommand's quoting rules). */
toolCommand(name: string, args: string[]): Command;

// probes.ts
export type ProbeDeps = { platform: Platform; run: ProbeRunner; findGit: () => string | null; readFile: (p: string) => Promise<string | null>; home: string };
export function probeGit(d: ProbeDeps): Promise<Omit<SetupCheck, 'needed'>>;
export function probeGitIdentity(d: ProbeDeps, git: string): Promise<Omit<SetupCheck, 'needed'>>;
export function probeNode(d: ProbeDeps): Promise<Omit<SetupCheck, 'needed'>>;
export function probeAgentSignIn(d: ProbeDeps, id: AgentId): Promise<{ state: 'ok' | 'signed-out' | 'unknown'; detail: string | null }>;
```

Rules: `probeGit` on macOS runs `gitToolsProbe` first and returns `missing` without running git when it exits non-zero. Git identity: `git config --global --get user.name` and `user.email` through `execFile`-style argv (the found git path, not a shell); both set is ok with detail `name <email>`. Claude: `toolCommand('claude', ['auth','status'])`, parse the first JSON object in stdout, `loggedIn === true` is ok with detail `email` when present, `false` is signed-out, anything else unknown. OpenCode: `toolCommand('opencode', ['auth','list'])`, strip `\x1b\[[0-9;]*m`, match `/(\d+)\s+credentials?/`, n >= 1 ok, else unknown. Copilot: read `<home>/.copilot/config.json` through `readFile`; a non-empty `logged_in_users` array (or `last_logged_in_user`) is ok with the login as detail, anything else unknown; never run `copilot`.

- [ ] **Step 1:** Tests in `probes.test.ts` with a fake `run` keyed by command: spec scenarios 1 and 2 (git present/missing; macOS tools missing never calls git; identity set, half set, missing; claude logged in, logged out, garbage output, timeout code -1, thrown; opencode "1 credentials" with colour codes, "0 credentials", no line; copilot file present, absent, malformed; node present with npm, node without npm is ok with detail naming node only, missing). Platform tests: `toolCommand('claude',['auth','status'])` on Windows is the PowerShell form with each arg single-quoted, on macOS the login-shell form; a name with a space is quoted.
- [ ] **Step 2:** Run, expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/main/setup src/main/platform`, expect PASS. Commit.

### Task 3: the check service, IPC and schedule

**Files:** Create `src/main/setup/SetupCheck.ts`, `SetupCheck.test.ts`. Modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `src/main.ts`, `src/renderer/test-helpers/fakeApi.ts`, `docs/telemetry.md`.

**Consumes:** Task 1 and 2; `detectAgents`; the handler `connections:verify` uses (`verifyConnection`) for `ado:*`.

**Produces:**

```ts
export type SetupCheckDeps = ProbeDeps & {
  detect: () => Promise<AgentsDetected>;
  connections: () => { id: string; name: string; project: string }[];
  /** Resolves ok, or rejects; an error with `status` 401/403 is refused, anything else unreachable. */
  verify: (connectionId: string) => Promise<void>;
  now: () => number;
  onChanged: (r: SetupReport) => void;
  event: (name: 'setup.checked', props: Record<string, boolean | number>) => void;
};
export function createSetupCheck(d: SetupCheckDeps): {
  /** The cached report, or a fresh one when there is none or `force`; concurrent calls share one run. */
  check(force?: boolean): Promise<SetupReport>;
  /** Runs when the last check is older than 24 h; called once after the main window shows. */
  background(): Promise<void>;
  /** Probes one check again and updates the cached report (Part 2 uses it after a fix). */
  recheck(id: SetupCheckId): Promise<SetupReport>;
};
// ipc.ts
'setup:check': { args: [force?: boolean]; result: SetupReport };
// events
'setup:changed': SetupReport;
```

Telemetry `setup.checked`: `{ git, gitIdentity, claude, opencode, copilot, node: boolean (state ok or unknown), needed: number (problems among needed), optional: number, connections: number, connectionsRefused: number }`.

- [ ] **Step 1:** Tests: all probes run in parallel and one that rejects yields `unknown` for that id only; a second `check()` does not probe, `check(true)` does; two concurrent calls probe once; `background()` does nothing under 24 h and probes after; `ado:*` ok/refused(401)/unreachable (network error); `git-identity` is absent from the report when git is missing; `recheck('git')` replaces only that line and fires `onChanged`; the telemetry props hold no strings.
- [ ] **Step 2:** Run, FAIL. **Step 3:** Implement, wire `setup:check` in `handlers.ts` next to `agents:detect`, call `background()` in `main.ts` where the main window is revealed (after `booting` turns false), add the fake API entry (an all-ok report), document the event.
- [ ] **Step 4:** `npx vitest run src/main/setup src/main/ipc`, PASS; `npm run typecheck`. Commit.

### Task 4: the list in Settings, Get started and Home

**Files:** Create `src/renderer/components/setup/SetupList.tsx`, `useSetup.ts`, `setupWords.ts`, `SetupList.test.tsx`, `src/renderer/screens/ComputerScreen.tsx` (the Get started step's page), `src/renderer/components/home/SetupLine.tsx`, `src/renderer/styles/setup.css`. Modify `src/renderer/screens/settings/UserScope.tsx` and `scopeNav.tsx` (section `user-computer`, title "This computer"), `GetStartedScreen.tsx`, `onboardingState.ts`, `components/ui/StepStrip.tsx` (label "This computer" for key `agents`), `store.ts` (screen `{ kind: 'computer'; from: 'get-started' | 'home' }`), `App.tsx`, `HomeScreen.tsx`, `shared/usage.ts` (`onboarding.setupDismissed: string[]`, default `[]`), the matching tests.

**Produces:** `useSetup(): { report: SetupReport | null; checking: boolean; again(): void }` (invokes `setup:check`, follows `setup:changed`); `<SetupList report onAgain />` rendering groups Needed and Optional; `setupLine(check): { title: string; state: string; why: string }` in `setupWords.ts`; `<SetupLine />` on Home.

Behaviour: the Get started card 1 (key stays `agents`, title "This computer") reads from `summarize`: `fix` names the titles ("Git and Claude Code are missing" / "… is signed out"), else "Everything Shellie needs is here." plus today's tabs sentence; its button opens `computer`, whose Continue sets `agentsCheckedAt` (as the Agents page does today) and whose page links "Choose the tabs a new task opens" to the `agents` screen. Home's `SetupLine` shows only when `summarize` is `fix` and the sorted ids joined are not in `setupDismissed`; Dismiss appends that key. The git-missing error text and "No agent CLI found" get an "Open setup" action going to Settings > This computer.

- [ ] **Step 1:** Tests (spec scenario 6): groups and states render; Check again calls `setup:check` with `true` and shows "Checking…"; `unknown` reads "Could not check" and is not styled as a problem; card 1's three texts; Home line shown for `fix`, hidden for `optional`, hidden after Dismiss, shown again when the failing ids differ; `computer` Continue saves `agentsCheckedAt` and goes to the next step.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** `npx vitest run --project renderer`, PASS.
- [ ] **Step 5:** Run the dev app on a fresh data folder (`SHELLIE_USER_DATA=<scratch> npm start`), look at Get started, the page, Settings > This computer and Home in dark and light; with `PATH` cut down so git is not found, confirm the Home line. Record what was seen in `docs/changes/2026-12-12-setup-check.md`.
- [ ] **Step 6:** `npm run typecheck && npm run lint && npm test`. Commit, open PR 1.

# Part 2: fix from the list (PR 2)

### Task 5: recipes

**Files:** Create `src/main/setup/recipes.ts`, `recipes.test.ts`. Modify `Platform.ts`, `darwin.ts`, `windows.ts` (+tests), `src/shared/setup.ts`.

**Produces:**

```ts
// shared
export type SetupWay = { id: string; label: string; /** Shown before it runs, run as written. */ commandLine: string };
export type SetupFix = { checkId: SetupCheckId; kind: 'install' | 'sign-in' | 'identity' | 'token'; ways: SetupWay[]; manualUrl: string | null };
// Platform
/** Which installers exist here: probes winget / brew / npm. */
installersProbe(): Command[]; // one per name, exit 0 when found
installWays(check: 'git' | 'node' | AgentId, has: { winget: boolean; brew: boolean; npm: boolean }): SetupWay[];
signInWay(agent: AgentId): SetupWay | null;
// recipes.ts
export function fixesFor(report: SetupReport, has: {...}, platform: Platform): SetupFix[];
export const MANUAL_URLS: Record<'git' | 'node' | AgentId, string>;
```

Command lines: the spec's table. Before writing them, open each vendor's install page (Claude Code, OpenCode, GitHub Copilot CLI, Git for Windows winget id, Node winget id) and use what the page says today; list the pages and the date in the change note. A check in state `ok`/`unknown` has no fix; `signed-out` has a `sign-in` fix; `git-identity` has kind `identity` with no ways; `ado:*` refused has kind `token` with no ways.

- [ ] **Step 1:** Tests (scenario 8): Windows with winget gives git and node their winget lines; without winget, `ways` is empty and `manualUrl` set; npm-based agent ways are absent without npm and present with it; macOS git is `xcode-select --install`; node on macOS has a way only with brew; signed-out agents get their login line; no fix for ok lines.
- [ ] **Step 2-4:** FAIL, implement, PASS. Commit.

### Task 6: PATH refresh

**Files:** Modify `Platform.ts`, `windows.ts`, `darwin.ts` (+tests). Create `src/main/setup/refreshPath.ts` (+test).

**Produces:** `Platform.pathProbe?(): Command` (Windows: PowerShell printing the machine PATH, a line `---`, the user PATH, unexpanded); `mergedPath(machine: string, user: string, current: string, env: NodeJS.ProcessEnv): string`; `refreshPath(platform, run, env = process.env): Promise<boolean>` writing `env.Path`/`env.PATH`.

- [ ] **Step 1:** Tests (scenario 10 and Review Focus 1): `%USERPROFILE%\bin` expands; entries are compared case-insensitively and without a trailing backslash; a trailing `;` adds no empty entry; entries only in `current` (Shellie's own additions) are kept at the end; macOS returns false and changes nothing; a failed probe changes nothing.
- [ ] **Step 2-4:** FAIL, implement, PASS. Commit.

### Task 7: the fix runner

**Files:** Create `src/main/setup/SetupFixes.ts` (+test). Modify `src/shared/ipc.ts`, `handlers.ts`, `main.ts`, `fakeApi.ts`, `docs/telemetry.md`. Read `src/main/services/TerminalManager.ts` and how `main.ts` adopts terminals after a restart first.

**Produces:**

```ts
export const SETUP_OWNER_ID = 'shellie-setup';
export const SETUP_TERMINAL_ID = 'setup-fix';
'setup:fixes': { args: []; result: SetupFix[] };
/** Runs the ways in order in the setup terminal; resolves when started. `agents`: which agent installs to include for a whole run. */
'setup:run': { args: [steps: { checkId: SetupCheckId; wayId: string }[]]; result: TerminalDef };
'setup:stop': { args: []; result: void };
'setup:identity': { args: [name: string, email: string]; result: SetupReport };
// event
'setup:fixState': { running: boolean; step: number; total: number; checkId: SetupCheckId | null; outcome: 'ok' | 'failed' | 'not-found' | 'cancelled' | null };
```

Rules: one run at a time (a second `setup:run` rejects "A setup step is already running"). Each step spawns `platform.runCommand(commandLine)` in the home folder under `SETUP_OWNER_ID`; the terminal is excluded from task terminal counts, attention and restart adoption, and killed at quit. On exit: `refreshPath`, then `recheck(checkId)`; exit 0 and state ok is `ok` and the next step starts; exit 0 and still a problem is `not-found` (stop); non-zero is `failed` (stop); `setup:stop` kills the tree (`platform.killTree`) and reports `cancelled`. `setup:identity` validates (name non-empty after trim, email matching `^[^\s@]+@[^\s@]+\.[^\s@]+$`) and runs `git config --global user.name <name>` and `user.email` as argv through `GitClient`'s runner. Telemetry `setup.fix`: `{ check: 'git' | 'node' | 'agent' | 'sign-in' | 'identity', way: string (the way id), outcome, seconds }`.

- [ ] **Step 1:** Tests (scenarios 9, 11, 12, 13, Review Focus 4): the spawned command equals `runCommand(way.commandLine)`; the four outcomes; a three-step run stops at a failing second step and never starts the third; a step whose check is already ok is skipped; a second run while one runs rejects; stop kills and reports cancelled; identity refuses empty and malformed input and passes values as argv; the setup terminal never appears in the adopted set (test the filter function you add).
- [ ] **Step 2-4:** FAIL, implement, PASS. Commit.

### Task 8: fix buttons and the terminal panel

**Files:** Modify `SetupList.tsx`, `setupWords.ts`, `setup.css`, `ComputerScreen.tsx`, `UserScope` section; create `src/renderer/components/setup/SetupTerminal.tsx`, `SetupEverything.tsx`, `IdentityForm.tsx` (+tests). Reuse the xterm component task tabs use (`TerminalTabs.tsx`'s pane); do not write a second terminal view.

Behaviour: each problem line shows its first way as a button ("Install", "Sign in"), a disclosure "Other ways" for the rest and the manual way (Open download page, Copy command). `kind: 'identity'` shows the two-field form; `kind: 'token'` shows "Update token" going to today's connection page. Clicking a way opens the panel under the list with the command line shown above the terminal. "Set up everything" (shown when two or more lines have a way) opens a confirmation listing each command line in order (git, node only when a listed agent way uses npm and node is missing, agents, sign-ins), with agent installs as checkboxes: ticked for the agents an open invite names (Part 3 passes them; none in Part 2), else only when no agent is installed, Claude Code ticked. Outcomes from `setup:fixState`: `failed` "That didn't work." with Try again and the manual way; `not-found` "Installed, but Shellie can't find it yet." with Check again, then "Quit and reopen Shellie" as the last line.

- [ ] **Step 1:** Tests: buttons per fix kind; no automatic way shows only the manual way; the confirmation lists the lines in order and sends exactly the ticked steps to `setup:run`; the four outcome texts; the identity form's two refusals; a running fix disables the other Fix buttons.
- [ ] **Step 2-4:** FAIL, implement, `npx vitest run --project renderer` PASS.
- [ ] **Step 5:** Dev app on a scratch data folder with a `PATH` that hides `opencode`: run its real install way is NOT done on the owner's machine; instead put a stand-in recipe through `SHELLIE_SETUP_FAKE=1` (dev only: every way's command line becomes `echo` plus a sleep and a marker file the probe looks for) and watch a run go green, a failing one keep its output, and Stop. Record run and not-run hand scenarios (H1 to H5) in `docs/changes/2026-12-12-setup-fixes.md`.
- [ ] **Step 6:** Full checks, commit, PR 2.

# Part 3: the invite (PR 3)

### Task 9: the invite format

**Files:** Create `src/shared/invite.ts`, `invite.test.ts`.

**Produces:**

```ts
export const InviteSchema: z.ZodType<Invite>; // { v: 1, provider: 'azure-devops', from?: string (<= 80), organizationUrl, project, connectionName, agents: AgentId[], repos: { name: string; remoteUrl: string }[] (<= 50), brains: string[] (<= 20), costServerUrl?: string }
export type Invite = …;
export const INVITE_MAX_BYTES = 16 * 1024;
export function inviteLink(i: Invite): string; // shellie://invite?d=<base64url(JSON)>
/** The invite in a link or pasted text (spaces and line breaks inside are removed); null for anything else. */
export function parseInvite(text: string): Invite | null;
export const isInviteLink: (text: string) => boolean;
/** `https://org@dev.azure.com/…` becomes `https://dev.azure.com/…`; null when not https or ssh. */
export function cleanRemote(url: string): string | null;
/** Same repository: host and path compared lower-case, without `.git`, a user part or a trailing slash. */
export function sameRemote(a: string, b: string): boolean;
```

Validation reuses `parseJoinLink`'s organization rule (export `isAzureOrganization` from `brainShare.ts`), `parseRepoUrl`, `isJoinLink`, `validServerUrl` plus `https:` only.

- [ ] **Step 1:** Tests (scenarios 14, 15, Review Focus 3): round trip equal; every refusal in scenario 15; unknown fields dropped; a link broken over two lines parses; `cleanRemote` and `sameRemote` cases (`.git`, case, `org@`, visualstudio.com is not equated with dev.azure.com).
- [ ] **Step 2-4:** FAIL, implement, PASS. Commit.

### Task 10: making, opening, keeping and cloning (main)

**Files:** Create `src/main/invite/InviteStore.ts`, `inviteHandlers.ts`, `clone.ts` (+tests). Modify `src/shared/ipc.ts`, `handlers.ts`, `main.ts` (the three link places and `pendingJoin` handling, renamed to cover both), `fakeApi.ts`, `docs/telemetry.md`.

**Produces:**

```ts
'invite:make': { args: [connectionId: string, from: string]; result: { link: string; invite: Invite; leftOut: string[] } };
'invite:open': { args: [text: string]; result: Invite };   // validates, saves invite.json, returns it
'invite:current': { args: []; result: Invite | null };
'invite:forget': { args: []; result: void };
'invite:pending': { args: []; result: string | null };      // a link opened before the window listened
'invite:pickParent': { args: []; result: string | null };   // remembered in settings as `cloneParent`
'invite:clone': { args: [remoteUrl: string, parent: string, connectionId: string | null]; result: { folder: string } };
// event
'invite:opened': Invite;
```

`invite:make`: the connection must be `azure-devops`; repositories are those whose `connectionId` matches, their `origin` read with `GitClient`, cleaned with `cleanRemote`, the unusable ones named in `leftOut`; brains are the connection's shared brains' `brain:joinLink`; agents are the settings' default terminals that are agents; `costServerUrl` from the cost server status when connected and https. `invite:clone`: folder is `parent/<repo name>`; refuse when it exists or the parent does not; clone into `<folder>.partial` and rename on success, remove on failure; Azure Repos addresses get `gitAuth`'s header environment for the connection, others the plain environment with `GCM_INTERACTIVE=never` and Shellie's GitHub token when signed in (see `repoSignIn.ts`). Telemetry: `invite.created { repos, brains }`, `invite.opened`, `invite.finished`.

- [ ] **Step 1:** Tests (scenarios 14, 16, 17, 19, Review Focus 5): made invite matches the fixture and its encoded text contains neither the token nor any local path; `leftOut` names a repo without a usable remote; open saves, current returns it after a new store instance, forget clears; argv, open-url and pending paths for an invite link, and a join link still routes to the join page; clone passes the token only in env, refuses an existing folder and a missing parent, leaves nothing after a failed clone (use a local bare repo as remote, as `join.test.ts` does).
- [ ] **Step 2-4:** FAIL, implement, PASS. Commit.

### Task 11: the invite page and Invite a colleague

**Files:** Create `src/renderer/screens/InviteScreen.tsx`, `src/renderer/inviteSteps.ts`, `src/renderer/components/setup/InviteColleague.tsx`, `HaveInvite.tsx` (+tests). Modify `store.ts` (screen `{ kind: 'invite' }`), `App.tsx` (`invite:opened`, `invite:pending`, and `firstScreen` giving `invite` when one is kept), `onboardingState.ts`, `GetStartedScreen.tsx` and Settings > This computer (the "Have an invite?" field), `ConnectScreen.tsx` (prefill from `{ organizationUrl, project }`), the cost server form (prefill), `BrainJoinScreen.tsx` ("Ask <from> for access" when an invite with `from` is open and the preview reports no access), Settings > Project (the Invite a colleague card), `HomeScreen.tsx` ("Continue your invite" line), `SetupEverything.tsx` (ticks the invite's agents).

**Produces:**

```ts
export type InviteStepKey = 'computer' | 'connect' | `repo:${string}` | `brain:${string}` | 'cost';
export type InviteStep = { key: InviteStepKey; title: string; state: 'done' | 'todo' | 'locked'; lockedWhy: string | null };
export function inviteSteps(i: Invite, s: { report: SetupReport | null; connections: Connection[]; repoRemotes: Record<string, string | null>; brains: BrainView[]; costServer: CostServerStatus }): InviteStep[];
```

Step states: `computer` done when `summarize` is not `fix`; `connect` done when a connection has the invite's organization (compared as `sameRemote` compares hosts and paths) and project; a repo done when a registered repository's remote is `sameRemote`; a brain done when a brain with that join link's repository exists; `cost` done when connected to that address. Repos and brains are `locked` ("Needs git" / "Connect the project first") until git is ok and `connect` is done. Opening a second invite while one is kept asks "Replace the invite from <from>?" first.

- [ ] **Step 1:** Tests (scenarios 18, 20, 21, Review Focus 3): every step's done/todo/locked with its reason; Clone asks the parent once, calls `invite:clone`, then goes to add-repo with the folder and connection; "I have it already" picks a folder; Connect opens prefilled; Join opens `brain-join` with the link; Start working forgets and goes Home; Forget this invite; Invite a colleague lists exactly the invite's fields and `leftOut`, and Copy puts `link` on the clipboard; pasting into "Have an invite?" with garbage says "This invite can't be read"; the replace question.
- [ ] **Step 2-4:** FAIL, implement, `npx vitest run --project renderer` PASS.
- [ ] **Step 5:** Dev app, two scratch data folders: make an invite in one (seeded with the Azure DevOps test project `unreliablewitness/Shellie`, PAT from the Keychain as `tools/ado/` does, a stand-in shared brain per the memory recipe), start the other with the link as an argument, walk the five steps with the real test project, clone included. Record what was run, and H1, H2, H3, H6 as not run when they were not, in `docs/changes/2026-12-12-invite.md`.
- [ ] **Step 6:** Full checks, commit, PR 3.
