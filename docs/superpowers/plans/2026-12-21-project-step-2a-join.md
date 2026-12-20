# The project in the brain, step 2a: join sets up the project, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A colleague pastes a brain's link, signs in, and Shellie creates the project's connection from the brain's project page and fetches its repositories into the project's folder.

**Architecture:** A fetch service clones code repositories into `<data>/workspaces/<project>/repos/<repo>` with progress and registers them as managed repositories. A function builds a tracker connection from the project page's facts and a sign-in. The join clones the brain to a waiting place, reads the pages, and no longer needs the project connected first. The join screen becomes one guided flow; the Project view gains Fetch.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest; git through `GitClient` and `createGitAuth`. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-21-project-step-2-join-and-preflight-design.md` (section 2a), parent `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; what step 1 built: `docs/changes/2026-12-20-project-in-the-brain.md`.

## Global Constraints

- Existing users see no change until they press Fetch or join another project. A brain with skills older than version 20, or without a project page, joins as today.
- Shellie writes no file into a repository it fetches (no `.shellie.yml`, nothing else).
- A sign-in reaches git only through the environment header (`createGitAuth` / `extraHeaderEnv`), never an address, a command line, a log or a git config file. A clone's remote is the page's clean address.
- Never act on a project or repository page that does not fit its form: show its problems (`readProjectPage`, `readRepositoryPage`).
- Fetched folders live only under `<data>/workspaces/`. Deleting a folder happens only for a repository whose record says `managed` and whose path is inside that root, after the person confirms.
- Bots are shown, never switched on by the join.
- Windows is the release target: `core.longpaths=true` for every clone, short slugs, no path from a page used unslugged.
- UI text: plain short sentences, no em-dashes; on screen "Project" and "Repository" and a repository's own name. Telemetry: counts and states only, no names or addresses; `docs/telemetry.md` in sync.
- Change note `docs/changes/2026-12-21-project-join.md` (Task 8); nothing in CLAUDE.md.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests. Git tests use real temporary repositories (`src/main/test-helpers/gitRepo.ts`), a local bare repository standing in for a remote; set branch names explicitly (CI's git defaults to `master`).

## Review Focus

- A fetch that is cancelled, fails half way, or is cut by quitting the app: no half folder is ever registered or left behind, and it can be tried again.
- Two repositories with the same name from different owners, and a project name with characters Windows refuses or that is very long: distinct, short, valid folders.
- A join stopped at any step (wrong token, the person closes the screen, the app quits): nothing half made stays (no connection without the person having signed in for it, no brain record, no waiting clone), and the link can be used again.
- A project page whose tracker differs from a connection already on this computer, or two connections that could match: the screen says so and creates no duplicate.
- A repository the sign-in cannot reach: its row says why, the others are fetched.

---

### Task 1: Fetching a repository into the project folder

**Files:** Create `src/main/projects/projectFolder.ts`, `src/main/projects/fetchRepository.ts` (+ tests); modify `src/shared/types.ts` (`Repo.managed`), `src/main/services/RepoRegistry.ts`.

**Produces:**
```ts
export function projectSlug(name: string, taken: Set<string>): string;      // short, Windows-safe, unique
export function repositoryFolder(root: string, project: string, identity: string, taken: Set<string>): string;
// <root>/workspaces/<project>/repos/<name>; owner added on a clash, then a short hash
export function isInsideWorkspaces(root: string, path: string): boolean;

export type FetchProgress = { step: 'connecting' | 'receiving' | 'checking-out'; percent: number | null };
export async function fetchRepository(d: FetchDeps, o: {
  address: string;            // the page's clean address
  folder: string;             // final folder
  defaultBranch: string;
  signal: AbortSignal;
  onProgress: (p: FetchProgress) => void;
}): Promise<{ ok: true } | { ok: false; reason: 'cancelled' | 'unauthorized' | 'not-found' | 'unreachable' | 'no-room' | 'failed'; message: string }>;
```
- Clones into `<folder>.fetching-<random>` with `--progress`, `-c core.longpaths=true`, no credential prompt (batch ssh, `GIT_TERMINAL_PROMPT=0`), the auth header from the environment; renames to `<folder>` when complete; on any other outcome removes the temporary folder. A leftover `*.fetching-*` folder from an earlier run is removed before a new fetch.
- No fixed ten-minute limit: the fetch fails only when no progress line arrived for five minutes.
- `message` is a plain sentence that never contains the address's credentials or the token (addresses are already clean; still pass every git message through the existing secret scrub).
- `Repo` gains `managed: boolean` (default false; old records parse). `RepoRegistry.addManaged(folder, connectionId)` registers without writing a config; `RepoRegistry.remove` gains `deleteFolder` that works only for `managed` records inside the workspaces root.

- [ ] Tests first: a fetch from a local bare repository (files there, remote is the clean address, longpaths set); cancel during the fetch; a remote that does not exist; a leftover temporary folder; slugs for clashing and awkward names; `remove` refuses to delete an own folder or a path outside the root. Implement. Commit.

### Task 2: The fetch queue

**Files:** Create `src/main/projects/FetchQueue.ts` (+ test); modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts` (or a new `src/main/projects/projectHandlers.ts` wired in `main.ts`), `docs/telemetry.md`.

**Produces:**
```ts
export type FetchState =
  | { state: 'waiting' } | { state: 'fetching'; step: FetchProgress['step']; percent: number | null }
  | { state: 'done'; repoId: string } | { state: 'failed'; reason: string; message: string } | { state: 'cancelled' };
// IPC
'project:fetch': (connectionId: string, items: { identity: string; address: string; defaultBranch: string }[]) => void
'project:fetchCancel': (connectionId: string, identity: string) => void
'project:fetchStates': (connectionId: string) => Record<string /* identity */, FetchState>
// event 'project:fetchChanged' (connectionId)
```
- At most three fetches at once across all projects. A finished fetch is registered through `addManaged`, linked to the connection. Asking for a repository that is already on this computer (by `remoteIdentity` of its folders' remotes) answers `done` at once.
- What was asked for and not finished is kept in the data folder, so after a restart the queue takes it up again (a fetch cut by quitting starts over; its temporary folder is removed first).
- Telemetry `project.fetch`: outcome and duration bucket only.

- [ ] Tests first with a fake `fetchRepository`: three at a time; cancel one waiting and one running; a failure does not stop the others; already here; the list survives a restart. Implement. Commit.

### Task 3: A connection from the project page

**Files:** Create `src/main/projects/connectionFromProject.ts` (+ test); modify the connection handlers in `src/main/ipc/handlers.ts` only to export what is needed (`saveConnection`).

**Produces:**
```ts
export async function connectionForProject(d: Deps, facts: ProjectFacts, signIn: { pat: string } | { connectionId: string } | null):
  Promise<
    | { state: 'there'; connectionId: string }
    | { state: 'made'; connectionId: string; note: string | null }     // note: e.g. the board is gone
    | { state: 'needs-sign-in'; for: 'azure-devops' | 'github'; where: string }   // organization or owner, in words
    | { state: 'refused'; message: string }>;
```
- A connection that matches the page (Azure DevOps: organization, compared the way step 1's `projectCheck` compares, and project; GitHub: owner and board number) is used as it is; nothing is created.
- Azure DevOps: `https://dev.azure.com/<organization>` plus the project; a token already stored for that organization (another connection of it) is reused.
- GitHub: with a token, read the owner's kind and find the board by number through the existing probe and boards calls; no such board: a connection without a board and a note.
- It goes through the same save path as the connect screens (`assertCanSave`, `checkConnection`), so no duplicate can be made.

- [ ] Tests first (fake fetch): there already; made for Azure DevOps with a reused token; needs sign-in; GitHub with a board, with a board that is gone, with a refused token; a page naming another organization than an existing connection of the same project name does not match it. Implement. Commit.

### Task 4: The join reads the project

**Files:** `src/main/brain/share/join.ts`, `src/main/brain/share/folder/joinFromFolder.ts` only where it shares the connection rule, `src/shared/brainShare.ts` / `src/shared/ipc.ts` (the preview's result), `src/main/brain/brainHandlers.ts`, tests.

- `previewJoin` (after the brain's sign-in works) clones the brain into a waiting folder under the data folder (reused by `joinBrain`, removed when the join is abandoned, on a new preview of another link, and at the next start when older than a day) and returns, when the brain's skills are version 20 or newer and it has a project page:
```ts
project: {
  facts: ProjectFacts | null; problems: FormProblem[];            // problems: stop
  connection: Awaited<ReturnType<typeof connectionForProject>>;    // with the sign-in given so far
  repositories: { identity: string; name: string; role: RepositoryFacts['role']; address: string; defaultBranch: string;
                  here: boolean; problems: FormProblem[] }[];
  bots: number;
} | null   // null: join as today
```
- `joinBrain` takes `{ signInForTracker?, fetch: string[] /* identities */, leaveOut: string[] }`: it creates or finds the connection first (when it must be created and cannot, nothing else happens), then registers the brain as today, then hands the repositories to the fetch queue, and remembers the left-out ones (the Project view's per-computer list; move that list from the renderer's localStorage to a main-side store both use, keeping what is in localStorage on first read).
- With `project: null` everything behaves as today, including "Add the X project in Shellie first".
- Nothing half made stays when any step fails (see Review Focus).

- [ ] Tests first: a version 20 brain with a project page and no connection joins and makes the connection; an older brain joins as today; a broken project page stops with its problems; the tracker sign-in missing; abandon removes the waiting clone; a second join of the same link after a failure works. Implement. Commit.

### Task 5: The join screen

**Files:** `src/renderer/screens/BrainJoinScreen.tsx`, `src/renderer/components/brain/join/JoinGit.tsx` (and a new `JoinProject.tsx` beside it), tests, styles with tokens only.

- The checklist fills in: the link, signed in for the brain, the project (name, tracker in words), the connection ("Already on this computer" / "Will be added" / a sign-in step: the existing GitHub sign-in component, or a token field for the Azure DevOps organization), the repositories as rows (name, role in words, "Here already" or a ticked "Will be fetched"; unticked reads "Left out on this computer"), bots ("N bots are set up for this project. Look at them" after the join).
- "Set up" does the join; then the rows show each fetch's state and percentage with Cancel and, when failed, the reason and "Try again". Leaving the screen does not stop the fetches; a quiet line in the Project view shows them.
- A broken project page: its problems and "Open the brain" are not possible before a join, so the sentence says who can fix it: "Ask a colleague to open the Project view and fix this page."
- `project: null`: today's screen, unchanged, with one line when the reason is old skills.

- [ ] Component tests first for each state. Implement. Commit.

### Task 6: Get started

**Files:** `src/renderer/onboardingState.ts`, `src/renderer/screens/GetStartedScreen.tsx`, tests.

- The first choice is "Join your team's project" (opens the join screen) beside "Start a new project" (today's steps). The agents step stays first for both.
- After a join that made the connection, the connect, repository and brain steps count as done (a repository being fetched counts).
- People who already finished or dismissed Get started see nothing new.

- [ ] Tests first (the done rules, the two ways, an existing user). Implement. Commit.

### Task 7: Fetch in the Project view, and removing a fetched repository

**Files:** `src/renderer/components/brain/project/*`, `src/renderer/screens/settings/repo/*` (the remove action), `src/main/ipc/handlers.ts` (`repos:remove` with the delete), tests.

- A repository card that is not on this computer: "Fetch", then its state and percentage with Cancel; failed: the reason and "Try again". One quiet line above the cards while fetches run ("Fetching 2 repositories").
- A repository in the person's own folder: "Let Shellie keep it" fetches a clone into the project folder and, when done, switches the record to it; the line then says where the old folder is and that Shellie left it alone.
- Removing a managed repository asks in place ("Remove api and delete Shellie's copy of it? Your work that is not pushed is lost."), names unpushed branches and uncommitted changes when there are any, and deletes the folder; an own folder is only forgotten, as today. Open tasks on the repository refuse the removal as today.

- [ ] Tests first. Implement. Commit.

### Task 8: Change note

- [ ] `docs/changes/2026-12-21-project-join.md` (spec, how it works, verified, rulings, gaps); in the parent design mark what step 2a did of "What step 1 left for step 2"; `docs/telemetry.md` checked. Commit.
