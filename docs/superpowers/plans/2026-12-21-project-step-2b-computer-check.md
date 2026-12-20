# The project in the brain, step 2b: the per-project computer check, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For each project, Shellie lists what this computer still lacks to work on it (pages, sign-in, repositories, tools and versions, an agent, bots), each line with a fix or a plain instruction.

**Architecture:** A project report beside the computer's setup check, built in main from the brain's project and repository pages, the fetch queue, the existing per-connection and agent lines, and a table of known tools whose versions Shellie reads itself. It reuses the setup check's states and its fix panel. The Project view shows it as "This computer"; New task shows one quiet line.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-21-project-step-2-join-and-preflight-design.md` (section 2b); what exists: `docs/changes/2026-12-20-project-in-the-brain.md`, `docs/changes/2026-12-21-project-join.md`.

## Global Constraints

- Shellie runs only tools from its own fixed table, each with its own fixed arguments. A name, flag or range from a page is never passed to a shell or used as a program name.
- The check never blocks: not a task's start, not a bot run, not the app's start. It runs in the background and can be slow or fail without anything else waiting.
- Tool versions are read at most once every ten minutes per tool, and when the person asks again.
- No install is started by itself. A fix that installs uses the existing setup fixes and the person's click; other tools get their own install page as a link.
- Never act on a page that does not fit its form: the report's first line says so and the lines that depend on it are left out.
- Existing users and projects without a brain or without a project page: nothing new appears except an empty-state line where the report would be.
- UI text: plain short sentences, no em-dashes; "Project" and "Repository"; a repository by its own name; a tool by its common name ("Node", ".NET", "Python"). Telemetry: counts and states only, no names, versions of tools are fine, no paths; `docs/telemetry.md` in sync.
- Change note `docs/changes/2026-12-21-project-computer-check.md` (Task 6); nothing in CLAUDE.md.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests. Tests never run a real tool: version reading is tested with a fake runner; tests that make git repositories name their branches.

## Review Focus

- A page that names a tool outside the table, a tool name with shell characters, or a range Shellie cannot read: shown as "Check this yourself", never run, never a crash.
- A tool that is installed but prints its version oddly (to stderr, with a prefix, several lines, a Windows Store stub that opens a window): read correctly or reported as "could not be read", never hanging the check.
- A computer where a tool is missing: the line says which repositories need it and how to get it.
- A repository in the person's own folder whose remote no longer matches its page (a fork, a moved repository): one clear line, with a way to say "this is right".
- A slow or dead network drive, a tracker that does not answer: the report still arrives, with those lines marked "could not be checked".

---

### Task 1: Known tools and version ranges

**Files:** Create `src/shared/projectNeeds.ts`, `src/main/projects/toolVersions.ts` (+ tests).

**Produces:**
```ts
// shared
export const KNOWN_TOOLS: readonly { id: string; name: string; aliases: string[]; installUrl: string }[];
// node, dotnet, python, java, go, docker, git, az
export function knownTool(name: string): (typeof KNOWN_TOOLS)[number] | null;   // by id or alias, case ignored
export function parseRange(range: string): Range | null;       // ">=22", "9", "9.x", "^20.1", "~3.11", ">=17 <22", "22.1.0"
export function satisfies(version: string, range: Range): boolean;
// main
export async function readToolVersion(d: { run: Runner; now: () => number }, toolId: string, o?: { fresh?: boolean }):
  Promise<{ state: 'ok'; version: string } | { state: 'missing' } | { state: 'unreadable' }>;
```
- Each tool has its fixed command and arguments in main (`node --version`, `dotnet --version`, `python3 --version` then `python --version`, `java -version` (stderr), `go version`, `docker --version`, `git --version`, `az version --output json`), run through `Platform.toolCommand` with a five second limit, and its own way to read the version from the output. Nothing from a page reaches a command.
- Results are kept for ten minutes per tool; `fresh` reads again.
- A range Shellie cannot read gives null (the caller shows "Check this yourself").

- [ ] Tests first: every range form against versions; each tool's real-world outputs (including Java's stderr, `go version go1.22.3 darwin/arm64`, the Azure CLI's JSON, Python 2 versus 3, a Windows Store stub that prints nothing); missing; a hang cut at the limit; the ten-minute keep. Implement. Commit.

### Task 2: The project report

**Files:** Create `src/shared/projectCheck.ts` (types; not the Health check of the same theme in `src/main/brain/projectCheck.ts`: name the file `projectReport.ts` if that reads clearer), `src/main/projects/projectReport.ts` (+ test); modify `src/shared/ipc.ts`, `src/main/projects/projectHandlers.ts`.

**Produces:**
```ts
export type ReportLine = {
  id: string;                                   // stable per line, e.g. 'pages', 'sign-in', 'repo:<identity>', 'need:<identity>:<tool>', 'agent', 'bots'
  about: 'pages' | 'sign-in' | 'repository' | 'need' | 'agent' | 'bots';
  repository?: string;                          // its own name, for lines about one
  state: SetupState | 'self-check';             // the setup check's states plus "check this yourself"
  text: string;                                 // one plain sentence
  fix: null | { kind: 'open-project-view' } | { kind: 'sign-in'; connectionId: string } | { kind: 'fetch'; identity: string }
     | { kind: 'choose-folder'; repoId: string } | { kind: 'confirm-fork'; repoId: string } | { kind: 'setup-fix'; checkId: string }
     | { kind: 'link'; url: string } | { kind: 'bots' };
};
export type ProjectReport = { connectionId: string; at: string; lines: ReportLine[]; summary: 'ok' | 'fix' | 'unsure' };
'project:report': (connectionId: string, o?: { fresh?: boolean }) => ProjectReport | null   // null: no brain or no project page
// event 'project:reportChanged' (connectionId)
```
- Lines, in this order: the pages fit their form (one line; when not, only this line and the sign-in line); the tracker's sign-in (from the setup check's per-connection line); per repository page: here or not (not here: fix Fetch; left out: a quiet ok line "Left out on this computer"; being fetched: its state), an own folder whose remote differs from the page (fix: choose the folder, or confirm it is right, which is remembered on the repository's record); per repository that is here, per need: holds, fails ("api needs .NET 9 or newer. This computer has 8.0.4."), missing (with the tool's install fix or link), or "Check this yourself: <tool> <range>" for a tool outside the table or a range Shellie cannot read; an agent is installed and signed in (the setup check's lines); the project's bots: how many of those the page expects are set up here.
- The report is built in the background, each part with its own time limit; a part that cannot be checked gives a line with state `unknown` and "could not be checked", and the rest still arrives. It is kept per connection and rebuilt when the brain's pages change, a fetch finishes, a sign-in changes, or the person asks.
- A need of a repository that is left out or not here is not checked.

- [ ] Tests first, with fakes for every source: each line kind and state; a broken page; a part that times out; needs grouped per repository; the keep and the rebuild triggers. Implement. Commit.

### Task 3: "This computer" in the Project view, and Settings

**Files:** `src/renderer/components/brain/project/` (a new `ProjectComputer.tsx` + test), `src/renderer/screens/settings/project/ProjectPagesCategory.tsx`, the join screen's last step (`src/renderer/components/brain/join/JoinProject.tsx`), styles with tokens only.

- A section "This computer" at the top of the Project view: the summary in one line ("Ready to work on this project." / "3 things are missing."), then the lines grouped (Project, Repositories with each repository's needs under it, Agent, Bots), each with its state mark and its fix as a button or link. "Check again" reads everything fresh. An information line says what Shellie checks and that it runs only the tools it knows.
- Fixes reuse what exists: Fetch (the fetch rows), sign in (the connect screens' parts), the setup fix panel for tools Shellie can install, a link for the others, "Look at them" for bots, the folder picker for choose-folder, an in-place question for confirm-fork.
- Settings › project shows the summary line and "Open the Project view".
- After a join, the join screen's last step shows the summary line and "See what is missing".
- No project page or no brain: one sentence, as the Project view already does.

- [ ] Component tests first: each line kind and fix; the summary; check again; empty states. Implement. Commit.

### Task 4: One quiet line before a task starts

**Files:** `src/renderer/screens/NewTaskScreen.tsx` (or where the task's repository is chosen), a small hook, tests.

- When the chosen repository belongs to a project with a report and that report has a problem for this repository (its needs, its folder) or for the project's sign-in or agent: one quiet line under the repository choice ("This computer lacks 2 things for api. See what is missing."), which opens the Project view's "This computer". The line never disables Start, and nothing waits for the report: when there is none yet, there is no line.

- [ ] Tests first. Implement. Commit.

### Task 5: Sign-ins and bots editable in the Project view

**Files:** `src/renderer/components/brain/project/BrainProject.tsx` and the project card, `src/shared/projectView.ts`, `src/main/brain/project/accept.ts`, tests.

- The project card gets an edit mode like a repository card (its base kept when editing starts, the same three-way save): add or remove a sign-in's name (free text, checked by the form's rules), and tick which of the brain's bots the project expects (from the brain's bot pages).
- The tracker stays read-only, with one line saying it follows the project this brain belongs to.

- [ ] Tests first (both sides: the save merges or refuses as for repositories). Implement. Commit.

### Task 6: Change note

- [ ] `docs/changes/2026-12-21-project-computer-check.md`; in the parent design mark what 2b did of "What step 2a left for 2b and step 3"; `docs/telemetry.md` checked. Commit.
