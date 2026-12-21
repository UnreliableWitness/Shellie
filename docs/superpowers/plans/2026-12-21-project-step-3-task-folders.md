# The project in the brain, step 3: task folders, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every new task of a project gets one folder, `workspaces/<project>/tasks/<task>/`, holding a worktree per repository it changes; an agent asks for another repository with `shellie use <repo>`; the brief lists the project's repositories; Finish links the pull requests of one task.

**Architecture:** Built on today's task shape (home plus `extraWorkspaces`). A task made after this change carries `taskFolder`; only such tasks put worktrees and `.shellie/task.md` there, get `shellie use` and the deny rules for the clones. `shellie use` travels through the existing `shellie` shim and the local receiver, beside `shellie run`, and makes the worktree through `SetupRunner`. Old tasks keep every path they have.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-21-project-step-3-task-folders-design.md` (read "Settled after the builder check" too); parent `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md` ("Tasks"). What exists: `docs/changes/2026-12-21-project-join.md`, `docs/changes/2026-12-21-project-computer-check.md`.

## Global Constraints

- Only tasks with `taskFolder` set behave the new way. A task made before this change (no `taskFolder`) keeps its folders, its brief sentence, its Finish and clean-up exactly as today. Nothing on disk is moved.
- A task of a project is one whose work item or home repository belongs to a connection; the work item's connection wins when they differ. A task with neither keeps today's layout (`<repo>.worktrees/<slug>`, or `<userData>/scratch/<slug>`) and has no `shellie use`.
- The agent starts in the home worktree (`tasks/<task>/<repo>`), or in the task folder when the task has no repository.
- Names on disk are slugs from `src/main/projects/projectFolder.ts` rules (Windows-safe, reserved names, no `..`): task folder name at most 30 characters, a repository folder inside a task at most 24, unique inside their parent (any casing).
- Agents of a task-folder task may not edit files in the project's `repos/` folder or in any repository's own folder (a person's own folder included); the task folder stays writable. Claude Code's extra directories and rules go in the `--settings` file, never on the command line (Windows command line length, see `docs/changes/2026-12-21-brain-job-reasons.md`).
- `shellie use` refuses with one sentence and exit code 1: role `reference` or `sample`; not in the project; folder not on this computer ("Fetch it in the Project view"); task not ready; task with no project; task made before task folders. Usage errors exit 2. Already in the task: prints the path, exit 0.
- `shellie use` takes a name only; never a path, a flag or a shell line from the agent reaches git or a shell. Output goes through leak watch like `shellie run`.
- "Use another folder" is refused while an open task has a worktree of that repository; the sentence names those tasks.
- UI text: plain short sentences, no em-dashes; "Project", "Repository", "task folder". Telemetry: counts and outcomes only, no names or paths; `docs/telemetry.md` in sync.
- Change note `docs/changes/2026-12-21-project-task-folders.md` (Task 10); nothing in CLAUDE.md.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests (one full `npm test` at a time on this Mac). Tests that make git repositories name their branches (`-b main`) and use the shared helpers' git settings.

## Review Focus

- An agent tab already running when `shellie use` adds a worktree can read and edit it without a restart (the task folder is an extra directory from the start). Test in Task 3.
- Two `shellie use` calls for one repository at once (or `shellie use` while a scan joins the same worktree): one worktree, one workspace record. Test in Task 4.
- A home repository in a person's own folder: its worktree is made in the task folder and Finish removes it through that folder's git, leaving the folder itself untouched. Test in Task 8.
- A repository or task name that slugs to the same folder as another, or to a Windows reserved name, or with spaces and accents: distinct, valid folders. Test in Task 1.
- Shellie restarted while an agent tab runs (the tab holds an earlier launch's token): `shellie use` still works, as `shellie run` does with held tokens. Test in Task 5.

---

### Task 1: Folder names and the task's new fields

**Files:** Modify `src/main/projects/projectFolder.ts`, `src/main/projects/FetchQueue.ts`, `src/shared/types.ts` (+ tests `projectFolder.test.ts`, `FetchQueue.test.ts`, `types` round trip where tests exist).

**Produces:**
```ts
// projectFolder.ts
export function taskFolderName(slug: string, taken: Set<string>): string;      // <= 30, unique in taken (any casing)
export function taskRepositoryFolderName(name: string, taken: Set<string>): string; // <= 24, unique
export function taskFolderPath(root: string, project: string, name: string): string; // <root>/workspaces/<project>/tasks/<name>
// FetchQueue
async projectFolder(connectionId: string): Promise<string | null>;  // <root>/workspaces/<slug>, made on disk if missing; null when the connection is gone
// types.ts, TaskSchema
taskFolder: z.string().nullable().default(null),          // set only for tasks made with task folders
repoCommits: z.record(z.string(), z.string()).default({}),  // repoId -> commit first given in the brief
// WorkspaceSchema.source
z.enum(['detected', 'manual', 'use'])
```
- `projectFolder` reuses `projectOf` (the slug chosen once and saved in the fetch list), so `repos/` and `tasks/` share one project folder.
- `taskFolderName` and `taskRepositoryFolderName` use the same `slug` and `unique` helpers as `repositoryFolder` and refuse to produce `.fetching`/`.worktrees` forms the same way.

- [ ] Tests first: a 60-character work item slug is cut to 30 without a dash at the end; `con` becomes `con-1`; `Café Ünïcode` slugs; two names that slug alike get `-2`; casing clash; `taskFolderPath` throws on a project slug with `..`; `projectFolder` returns the same folder `repos/` uses and makes it for a connection that never fetched; old stored tasks parse with `taskFolder: null`, `repoCommits: {}`; a workspace with `source: 'use'` parses. Implement. Commit.

### Task 2: New tasks are made in a task folder

**Files:** Modify `src/main/ipc/handlers.ts` (`tasks:create`, `createWithoutRepo`, `newTask`, `buildPlan`, the Finish clean-up path `removeForFinish` / cleanup of a no-repo task), `src/main/services/SetupRunner.ts` (`task-file` step), `src/shared/naming.ts` (`claudeContext`'s pointer to task.md) (+ `handlers.part*.test.ts` where `tasks:create` is tested, `SetupRunner.test.ts`, `naming.test.ts`).

**Consumes:** Task 1.

**Produces:**
```ts
// handlers.ts (inside the handler scope)
const taskConnectionFor = (input: CreateTaskInput, repo: Repo | null): string | null; // work item's connection, else the repo's
const taskFile = (task: Pick<Task, 'taskFolder' | 'worktreePath'>): string;          // <taskFolder>/.shellie/task.md, else <worktreePath>/.shellie/task.md
// SetupPlan
taskFilePath: string;   // where the task-file step writes; git exclude only when it is inside the worktree
```
- With a connection: `taskFolder = taskFolderPath(root, project, taskFolderName(slug, names in tasks/ on disk and of open tasks))`; the home worktree is `<taskFolder>/<taskRepositoryFolderName(repo.name, ∅)>`; a task with no repository has `worktreePath = taskFolder`. The existing `Folder … already exists` and `creating` guards apply to the new paths.
- Without a connection: unchanged (`worktreeRoot(repo.path)/<slug>` or `scratch/<slug>`, `taskFolder: null`).
- `claudeContext` names the task file by its absolute path when `taskFolder` is set (the agent starts in the worktree, not beside the file); unchanged otherwise.
- Clean-up (Finish, cancel setup, discard): after the home and every extra worktree of a task-folder task are removed, the task folder is removed when nothing else is left in it but `.shellie/`; a folder Shellie cannot remove joins `pendingCleanup` as today. `isInsideWorkspaces` guards every delete.

- [ ] Tests first: a task from an Azure DevOps work item on a repository of that connection gets `taskFolder` under `workspaces/<project>/tasks/` and its worktree inside; the work item's connection wins over the repository's; a repository without a connection gets today's `<repo>.worktrees/<slug>` and `taskFolder: null`; a no-repo task of a connection lives in the bare task folder; task.md is written to `<taskFolder>/.shellie/task.md` and no git exclude is added for it; an old task's setup (Reopen) still writes task.md in its worktree; Finish of a task-folder task removes the task folder; Finish of an old task leaves `<repo>.worktrees` as today. Implement. Commit.

### Task 3: What agents of a task-folder task may read and edit

**Files:** Modify `src/main/secrets/deny.ts`, `src/main/ipc/handlers.ts` (`terminalCommand`, `startTerminal`'s OpenCode config, `prepareTab`, the `claudeThemeSettings` dependency's signature and its implementation in `src/main/main.ts` or wherever it is built), `src/main/workspaces/WorkspaceDetector.ts` / `resolve.ts` (`siblingRepos` and candidates: also look inside the task folder) (+ `deny.test.ts`, `handlers.part2.test.ts`, `WorkspaceDetector.test.ts`).

**Produces:**
```ts
// deny.ts
export function editDenyRulesFor(folders: string[]): string[];                 // Claude: `Edit(//<posix>/**)` per folder
export function opencodeEditPermission(folders: string[]): Record<string, 'deny'>; // `<abs, forward slashes>/**`: 'deny'
// handlers dependency
claudeThemeSettings?: (o: { deny?: string[]; additionalDirectories?: string[] }) => string | null;
```
- For a task-folder task: the readable folders are the task folder, the project's `repos/` folder and every repository's own folder of the project (`repo.path` of the connection's repositories that are not managed clones); they go in the settings file as `permissions.additionalDirectories` (Claude) and OpenCode's matching config (as the brain's folder goes today). Edit is denied in `repos/` and in every own folder; never in the task folder. The per-workspace `--add-dir` flags are replaced by the task folder for these tasks (a worktree made later by `shellie use` is inside it).
- Old tasks: flags and rules exactly as today (the call sites pass `{ deny }` only).
- Detection: a worktree on the task's branch inside the task folder is a candidate (it is not a sibling of any repository). An edit found in a managed clone or an own folder is recorded in `mainCheckoutEdits` as an edit in a main checkout is today.

- [ ] Tests first: `editDenyRulesFor(['C:\\data\\workspaces\\p\\repos'])` gives `Edit(//c/data/workspaces/p/repos/**)`; a folder with a space and with `[` is escaped as `denyRulesFor` escapes; OpenCode gets forward slashes on Windows-style input; a task-folder Claude tab's settings file holds the task folder, `repos/` and an own folder in `additionalDirectories` and the edit denies, and its command line holds no `--add-dir` for workspaces; an old task's tab gets today's flags; a worktree made in the task folder after the tab started is inside an `additionalDirectories` entry (the Review Focus case); detection joins a worktree in the task folder; an edit in a managed clone is recorded. Implement. Commit.

### Task 4: `shellie use` in main

**Files:** Create `src/main/workspaces/useRepository.ts` (+ test). Modify `src/main/services/SetupRunner.ts` (an extra workspace that is made, not restored), `src/main/ipc/handlers.ts` (the backend the run hub calls; `tasks:useRepository` IPC for the button), `src/shared/ipc.ts`.

**Consumes:** Tasks 1-3.

**Produces:**
```ts
// useRepository.ts (pure parts)
export type UseTarget = { repoId: string; name: string; path: string; role: 'work' | 'reference' | 'sample' | null };
export function matchRepository(asked: string, repos: UseTarget[], pageNames: Map<string, string>):
  { repo: UseTarget } | { error: string };          // by page name, folder name or remote name; case ignored; several -> sentence listing them
export function useRefusal(task: Task, repo: UseTarget | null): string | null;  // the Global Constraints refusals, exact sentences below
// handlers
useRepository(taskId: string, asked: string, out: (line: string) => void, signal?: AbortSignal): Promise<{ path: string; already: boolean }>;
// ipc
'tasks:useRepository': (taskId: string, repoId: string) => Promise<{ path: string; already: boolean }>;
// SetupPlan
extraNew?: { workspaceId: string; repoName: string; repoPath: string; branch: string; baseRef: string; worktreePath: string; copy: string[]; cloneNodeModules: boolean; commands: string[] }[];
```
- Sentences: `"<name> is a reference repository: read it at <path>, do not change it."` (same with "sample"); `"<asked> is not a repository of this project. Repositories: <names>."`; `"<name> is not on this computer. Fetch it in the Project view."`; `"This task is <status>. Wait until it is ready."`; `"This task has no project, so it cannot use other repositories."`; `"This task was made before task folders. Add the worktree as its brief says."`
- Making it: fetch, `git worktree add -b <task branch> <taskFolder>/<taskRepositoryFolderName(name, names in the task folder)> origin/<default>` (the repository's default branch at origin, local when there is no origin), copy, `node_modules` clone, the repository's `setup:` commands in a run tab named `setup · <repo>`, through `SetupRunner` with `skipHome` and one `extraNew` entry; the task stays `ready`. The workspace is stored with `source: 'use'` as soon as the worktree exists, so a scan cannot join it a second time. The brief is rewritten (Task 6's `writeBrief`). Progress lines go to `out`.
- One `useRepository` per task and repository at a time: a second call waits for the first and then answers `already`.
- Role comes from the repository's page (step 1's pages); a repository without a page has no role and is allowed.

- [ ] Tests first: each refusal sentence; matching by page name, folder name and remote name, case ignored, two matches listed; a successful use makes the worktree on the task's branch from the default branch, stores `source: 'use'`, runs copy and setup commands, keeps the task `ready`; the second concurrent call gets `already: true` and one workspace exists (Review Focus); an asked name with `../` or `-x` is only ever matched against the list. Implement. Commit.

### Task 5: The shim and the receiver route

**Files:** Modify `src/main/secrets/shim.ts` (sh and ps1), `src/main/usage/UsageReceiver.ts` (route `/v1/use`), `src/main/secrets/RunHub.ts` (`use`) (+ `shim.test.ts`, `UsageReceiver.test.ts`, `RunHub.test.ts`).

**Consumes:** Task 4's `useRepository` through the run backend.

**Produces:**
```ts
// RunBackend
useRepository(taskId: string, asked: string, out: (line: string) => void, signal: AbortSignal): Promise<{ path: string; already: boolean }>;
// RunHub
use(token: string, asked: string, out: (chunk: string) => void, signal: AbortSignal): Promise<number>; // exit code
```
- The shims accept `shellie use <repo>` beside `shellie run`; usage line becomes `Usage: shellie run <name> [-- args...] | shellie use <repo>`. They post `repo=<name>` as a form field to `${SHELLIE_RUN_URL%/run}/use` with the same token file, connect timeout and exit-line handling.
- The answer streams progress lines, then the path on its own last line before the exit line. Output passes the hub's leak filter.
- The token is resolved with `taskFor` (this launch's tokens and held ones). Unknown token 403; missing `repo` 400 with usage.

- [ ] Tests first: sh shim with `use api` posts `repo=api` to `/v1/use` (run the sh shim against a test server, as the existing shim tests do); ps1 text holds the same verb (string checks as existing ps1 tests do); the route answers 403 to a wrong token, accepts a held token (Review Focus), streams `out` lines and ends with the exit line; a refusal gives its sentence and exit 1. Implement. Commit.

### Task 6: The brief

**Files:** Modify `src/shared/naming.ts` (`renderTaskMd`, `claudeContext`, `otherReposInstruction`), `src/main/ipc/handlers.ts` (`buildPlan`'s task.md, a `writeBrief(taskId)` used by Task 4 and Reopen) ; create `src/main/projects/briefRepositories.ts` (+ tests).

**Produces:**
```ts
export type BriefRepository = { name: string; role: 'work' | 'reference' | 'sample' | null; line: string | null;
  relations: string[]; readAt: string; worktree: string | null; commit: string | null };
export async function briefRepositories(connectionId: string, task: Task): Promise<BriefRepository[]>; // from the brain's project pages, else the connection's repositories by name
// renderTaskMd gains an optional `repositories: BriefRepository[]` and renders "## Repositories" when given
```
- For a task-folder task the old `git worktree add` sentence is replaced by: `Read other repositories at their folder below. To change one, run \`shellie use <repo>\`; it makes a worktree in this task's folder and prints its path. Never edit a repository's own folder or Shellie's clones.` Old tasks keep `otherReposInstruction` word for word.
- Each repository's commit is the `HEAD` of its read folder the first time it appears in the brief, stored in `repoCommits` and kept on rewrites.
- A managed clone is read as it is on disk (its default branch). This step does not move a clone forward; if no code updates a clean clone's default branch after a fetch, say so as a known gap in Task 10's note.
- `writeBrief` rewrites `<taskFolder>/.shellie/task.md` after `shellie use` and on Reopen.

- [ ] Tests first: a brief with three repositories (one reference with a relation, one in the task with its worktree) renders name, role, line, relation, read folder, commit; an old task's brief is byte-for-byte as before; a project without pages lists the connection's repositories by name only; rewriting keeps the first commit when the clone moved on. Implement. Commit.

### Task 7: New task, the task's buttons and tabs

**Files:** Modify `src/renderer/screens/NewTaskScreen.tsx`, the task view component that shows workspace chips (`WorkspaceChips.tsx`), the tab list (`TerminalTabs.tsx`); create `src/shared/proposedRepository.ts` (+ tests, renderer tests where the screen has them).

**Consumes:** Task 4's `tasks:useRepository`.

**Produces:**
```ts
export function proposedRepository(item: WorkItemRef, connection: Connection, repos: Repo[], roles: Map<string, string | null>): string | null; // repo id
```
- When a work item is picked: a GitHub issue proposes its own repository; an Azure DevOps item proposes the connection's single repository with role `work` when there is exactly one; otherwise nothing changes. The person can still change it; the "No repo" option reads "No repository yet".
- The task's workspace chips get "Use another repository": a list of the project's repositories not in the task, reference and sample ones shown but disabled with their reason; it calls `tasks:useRepository`. Shown only for task-folder tasks; the add by hand stays for every task.
- When a task has more than one workspace, the tab list shows the repository's name above each group of its tabs. One workspace: unchanged.

- [ ] Tests first: `proposedRepository` for a GitHub issue, an Azure DevOps project with one `work` repository, with two, and with none; the button lists and disables as described and is absent on an old task; tabs group per repository only with two workspaces. Implement. Look at New task and a two-repository task at 960 × 600, light and dark. Commit.

### Task 8: Finish links the pull requests of one task

**Files:** Modify `src/main/trackers/Tracker.ts` (`PullsPart`), the Azure DevOps and GitHub pulls parts, `src/main/ipc/handlers.ts` (`finishWorkspaces`), `src/shared/` PR description builder (`prDescription`) (+ tests).

**Produces:**
```ts
// PullsPart
updateDescription(repo: RepoRef, id: number, description: string): Promise<void>;
// prDescription input gains
alsoInThisTask?: { repo: string; url: string }[];   // rendered as "Also in this task:" with a line each
```
- After a Finish that opened or found two or more pull requests for one task, each pull request Shellie created in this Finish gets its description rewritten with the others listed; a failure to rewrite is a warning on the Finish page, never a failed Finish. A pull request that existed before is not edited.
- Azure DevOps: PATCH the pull request's `description` (4000-character limit: the list is cut with "and N more"). GitHub: PATCH `/repos/{owner}/{repo}/pulls/{n}` `body`.
- A task-folder task whose home repository is a person's own folder: the worktree is removed with that repository's git (`git -C <repo.path> worktree remove`), the own folder itself is never touched (Review Focus).

- [ ] Tests first: description with two others lists both; the Azure DevOps limit cuts with "and N more"; both trackers send the right request (fake fetch, as existing tracker tests do); a Finish of two workspaces creates two pull requests then updates both; an update failure is a warning; an own-folder home worktree in a task folder is removed and the own folder stays. Implement. Commit.

### Task 9: The three leftovers from step 2

**Files:** Modify `src/main/projects/projectReport.ts` (`otherSignInLines`), `src/main/ipc/handlers.ts` + `src/shared/ipc.ts` (`repos:usePath`), the repository card in the Project view (`src/renderer/components/brain/project/`), `ProjectComputerFix.tsx` (button class) (+ tests).

**Produces:**
```ts
'repos:usePath': (repoId: string, folder: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
```
- Sign-ins Shellie can check: a name that is `GitHub` is checked against this computer's GitHub connections and `gh auth status` through the fixed tool runner; `Azure DevOps` against connections with a working token for the project's organization; `Azure` (or `Azure CLI`) with `az account show` through the fixed tool runner (no subscription names in lines or telemetry). Every other name stays "Check this yourself". Fixed table, no name from the page reaches a command.
- "Use another folder" on a repository card: pick a folder; refused with `"<name> is used by open tasks: <task names>. Finish them first."` while an open task has a workspace of that repository; refused when the folder's remote is not the repository's (a fork asks, as `repos:acceptRemote` does); otherwise the record keeps its id and gets the new path (`managed` false). The old folder is not deleted.
- The "Add the folder that has the address of …" button uses the card's button class.

- [ ] Tests first: `GitHub` signed in and not; `Azure DevOps` with and without a token; `az` missing gives "could not be checked"; an unknown name stays self-check; re-point refused with open tasks (names listed), refused on another remote, accepted otherwise with the same id. Implement. Commit.

### Task 10: Change note, telemetry and the walk

**Files:** Create `docs/changes/2026-12-21-project-task-folders.md`; modify `docs/telemetry.md`, the design doc's "Names as built" if names changed.

- Telemetry: `task.use` with outcome (`made`, `already`, `refused:<reason kind>`) and ms; `task.created` gains `folder: 'task' | 'old'`.
- The walk, on a fresh data folder with stand-in agents first in the login shell (`ZDOTDIR`, as in the step 2b note): create a task from an Azure DevOps test item, check the folder layout, run `shellie use` for a second repository from the agent tab, a reference refusal, Finish with two pull requests on the Azure DevOps test project and on the GitHub twin (draft pull requests, closed after), an old task made before the change on the same data folder still finishes where it is. Record what was seen and every gap in the note.

- [ ] Write the note (spec followed, how it works, what was verified, known gaps). Commit.
