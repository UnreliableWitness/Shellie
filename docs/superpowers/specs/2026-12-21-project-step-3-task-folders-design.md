# The project in the brain, step 3: task folders (short design)

Date: 2026-12-21. Status: approach and start place chosen by the owner, 2026-12-21; design waiting for approval.
Parent design: `2026-12-20-project-in-the-brain-design.md` (sections "Tasks", "Steps", "Checking it", "What step 2a
left for 2b and step 3", "What step 2b left for step 3").

## Intent

A task is about a work item, not about one repository. Today a task's worktrees are spread over the disk, one beside
each repository (`<repo>.worktrees/<task>`), and an agent that needs a second repository is told to run
`git worktree add` itself and hope Shellie notices. Step 3 gives every new task one folder that holds a worktree per
repository it changes, and lets the agent ask for another repository with one command. The agent reads the other
repositories from the project's clones. This is also what a dark factory will stand on: a worker that can join
repositories to a task without a person.

## Decided by the owner (2026-12-21)

- **The agent starts in the first repository's worktree (option B)**, not in the bare task folder. Claude Code and
  OpenCode read a repository's own CLAUDE.md, `.mcp.json`, `.claude/settings*`, hooks and `opencode.json` from the
  folder they start in; started above the worktrees, the agent would lose them. The other worktrees sit beside it in
  the task folder. A task with no clear repository starts in the bare task folder.
- **Build on today's tasks (approach 1).** The task keeps its home worktree and its list of extra worktrees
  (`extraWorkspaces`). Only where they go and how an agent asks for one change.
- **Three leftovers from step 2 come along**: check every sign-in the project page names, point a repository at
  another folder, and the borderless "Add the folder" button.
- One release.

## What the code taught

- A task already holds several repositories: `Task` describes the home (`repoId`, `branch`, `worktreePath`, …) and
  `extraWorkspaces` the others, each with its own branch, worktree, base and pull request (`src/shared/types.ts`,
  `src/shared/workspaces.ts`). Terminals carry a `workspaceId`. Finish already takes an action per workspace and opens
  one pull request per repository (`finishWorkspaces` in `src/main/ipc/handlers.ts`).
- `WorkspaceDetector` finds worktrees an agent made (session logs, OpenCode's database, worktrees on the task's branch
  in registered and sibling repositories) and joins them as `source: 'detected'`. A person can add one by hand
  (`tasks:addWorkspace`, `source: 'manual'`).
- Worktree folders come from `worktreeRoot(repo.path)` (`src/main/paths.ts`): `<repo>.worktrees/<slug>`, the slug
  `<id>-<title>` cut to 40 characters (`src/shared/naming.ts`).
- Setup (`SetupRunner`) runs the full plan (fetch, worktree, copy, `node_modules` clone, `.shellie/task.md`, brain
  context, apm, `setup:` in a Setup tab) only for the home. An extra worktree gets restore and copy, and only on
  Reopen.
- The agent learns about other repositories from one sentence (`otherReposInstruction`, `naming.ts`) that tells it
  to run `git -C <repo> worktree add <repo>.worktrees/<slug> -b <branch> <base>`.
- A `shellie` command already reaches the running app from an agent tab: a shell shim in `<userData>/bin`, first on
  agent tabs' PATH, posts to the local receiver (`/v1/run`) with a per-task token and `$PWD`
  (`src/main/secrets/shim.ts`, `RunHub.ts`, `usage/UsageReceiver.ts`). It knows only `shellie run <name>`. This
  answers the parent design's open point on how `shellie use` reaches the app; with the app closed the shim already
  fails within its five-second connect timeout and says so.
- The project folder `<data>/workspaces/<project>/` is chosen once per connection by `FetchQueue.projectOf` and today
  holds only `repos/`.

## Approaches

1. **Build on today's tasks (chosen).** New worktrees go into the task folder; `shellie use` adds an extra
   workspace through the existing channel; Finish, chips, tabs and detection keep working on the same list. Cost:
   the "home plus extras" shape stays in the code.
2. A new task shape: a plain list of repositories with no home. Cleaner on paper, but it rewrites Finish, the tabs,
   the task page and the stored tasks, and old and new tasks would live side by side, against the rule "two models
   side by side" is an anti-goal. Option B gives the first repository a special place anyway.

## The design

### The task folder

- Every new task of a project gets `<data>/workspaces/<project>/tasks/<task>/`, `<project>` the connection's project
  folder (the same one `repos/` uses; made on first need for a project that never fetched), `<task>` the task's slug,
  made unique in that `tasks/` folder.
- A worktree for repository R is `tasks/<task>/<repo>`, `<repo>` a short slug of R's name (unique inside the task
  folder). This holds for every repository: Shellie's own clones and repositories pointed at a person's own folder
  alike. Git allows a worktree anywhere.
- A task with no clear repository starts in the bare task folder (today's scratch folder moves here for project
  tasks). A task with no project keeps `<userData>/scratch/<slug>`.
- `.shellie/task.md` moves to the task folder (`tasks/<task>/.shellie/task.md`), outside every repository, so it no
  longer needs a git exclude. The agent's system-prompt line points at it.
- Tasks that exist when this ships keep their folders and finish where they are. Nothing on disk is moved.
- Windows paths: the project slug is at most 24 characters and a repository slug 40; the task slug in a task
  folder is cut shorter (builder's call, target: the whole prefix up to the repository folder under 100 characters
  on a usual data folder) so deep `node_modules` paths keep room.

### Starting a task

- New task starts from the work item. Shellie proposes the repository the item clearly belongs to: a GitHub issue's
  own repository; an Azure DevOps item whose project has exactly one repository with role `work`. Otherwise the last
  repository used in that project, as today. The person can change it or choose "No repository yet".
- The repository chosen becomes the home. Its worktree is made in the task folder; the rest of setup runs as today.
- The agent tabs start in the home worktree (option B), or in the task folder when there is no home.

### `shellie use <repo>`

- On agent tabs only, like `shellie run`, through the same shim and the same token. The shim gains the verb; the
  receiver gains a route (or `/v1/run` a kind) that main serves.
- `<repo>` is matched against the project's repositories by page name, folder name or remote name (one match or a
  sentence listing the candidates).
- It makes the worktree `tasks/<task>/<repo>` on the task's branch from the repository's default branch at origin
  (fetched first), adds it to `extraWorkspaces` with a new `source: 'use'`, runs that repository's setup (copy,
  `node_modules` clone, `setup:` commands, in a run tab named for the repository) and prints the path and the
  setup's result. Output goes through leak watch like `shellie run`.
- Already in the task: prints the path, does nothing else.
- Refused with one sentence: a repository whose role is `reference` or `sample`; a repository not in the project; a
  repository whose folder is not on this computer (with "Fetch it in the Project view"); a task that is not ready; a
  task with no project.
- In the app a person does the same with "Use another repository" on the task (this replaces or extends today's add
  by hand; builder's call which).
- Detection stays as the safety net: a worktree the agent makes itself is still found and joined.

### The brief

- `.shellie/task.md` lists the project's repositories: name, role, the line on what it is for, its relations, and
  where to read it (`repos/<repo>` at the default branch, or the person's own folder). Repositories already in the
  task are marked with their worktree path.
- The sentence that told the agent to run `git worktree add` is replaced by: read other repositories at their path;
  to change one, run `shellie use <repo>`; never edit a clone or another checkout.
- The task records, per repository it read or used, the commit at the time the brief was written (the clone's
  `HEAD`); the brief names it.
- A project without project pages gets today's brief with the new `shellie use` sentence and its repositories by
  name only.

### Terminals and Finish

- Run tabs (`run:` commands, dev servers) are already per workspace. The task's tab list groups them per repository
  when the task has more than one. No new tab kinds.
- Finish keeps its per-workspace actions. A pull request it opens names the work item and the other pull requests
  of the same task (a line each), and is updated with the names of those opened after it when Shellie can (builder's
  call whether to edit the earlier ones or only link forward).
- Clean-up removes each worktree and, once all are gone, the task folder.

### Keeping agents out of the clones

- A task's tabs never start in `repos/`. The brief says the clones are read-only. An edit found in a clone is
  recorded as `mainCheckoutEdits` is today, and shown on the task with "Move these changes to the task" left as
  today's handling (not new in this step).
- Edit tools are denied in the clones and in every repository's own folder (see "Settled after the builder check").
- The project's clones are never checked out to another branch by Shellie while a task reads them; a fetch updates
  their default branch only when the working copy is clean.

### The three leftovers

- **Every sign-in the page names is checked.** The computer check today checks the connection's sign-in; it now also
  lists each name in the project page's sign-ins with "Check this yourself" unless Shellie knows how to check it.
  Whether sign-ins get kinds is left for step 4.
- **Point a repository at another folder.** On a repository's card: "Use another folder", which re-points the
  existing record (same id, so tasks, chips and the computer check follow) after checking the folder's remote
  matches (a fork asks, as today). This settles which folder a task uses after a keep or a fork.
- **The "Add the folder" button** gets the same look as the card's other buttons.

## Non-goals

- Moving existing tasks into task folders.
- Reading another running task's branch.
- A new task model or a different Finish flow.
- `.shellie.yml` into the brain (step 4); commands still come from each repository's `.shellie.yml`.

## Checking it

- Unit tests per part: the folder names (length, clashes, reserved names), `shellie use` matching and refusals, the
  brief, the re-point.
- A walk on a fresh data folder with a stand-in agent that calls `shellie use` for a second repository, then a Finish
  with two pull requests, on the Azure DevOps test project and on the GitHub twin.
- An old task made before the change still opens, runs and finishes where it is.
- The new screens at 960 × 600, light and dark.

## Left to the builder

- The route or kind for `shellie use` on the receiver, and how the shim prints progress.
- Slug lengths and the clash rule inside a task folder.
- Whether "Use another repository" replaces or extends the current add by hand.
- How Finish links the pull requests of one task to each other.
- Wording, in the app's plain style.

## Settled after the builder check (Claude's calls)

- **Deny rules, as the parent design says.** Agent tabs of a new task get permission rules that deny writing in the
  project's `repos/` and in every repository's own folder (a person's own folder included), for Claude Code and
  OpenCode alike; the task folder stays writable, so sibling worktrees work. The task folder is added as a working
  directory, so the sibling worktrees and `.shellie/task.md` raise no prompts. Shell commands can still write
  (rules cannot cover every shell line); the clone-edit check above is the safety net.
- **"Use another folder" is refused while an open task has a worktree of that repository**, with a sentence naming
  the tasks. No stored data changes shape and no worktree ends up tied to a repository Shellie no longer knows.
- **Old tasks keep the old way.** A task made before this change has no task folder: `shellie use` answers with one
  sentence that the task was made before task folders and the agent may add the worktree as its brief says; the
  by-hand add and detection work as today. Old tasks finish where they are, so the old layout only shrinks.
- **The brief is written at the start and rewritten after each `shellie use`** (and on Reopen). The commit per
  repository is recorded the first time that repository appears in the brief and kept, so the brief says which
  commit the agent was first given. Every repository listed gets one, since Shellie cannot see what the agent read.
- **A task of a project** is one whose work item or home repository belongs to a connection. It gets a task folder
  under that connection's project folder, with or without project pages (without them, the brief lists the
  connection's repositories by name, and `shellie use` matches among them). When the work item's connection and the
  home repository's differ, the work item's wins. A task with neither keeps today's layout and has no `shellie use`.
