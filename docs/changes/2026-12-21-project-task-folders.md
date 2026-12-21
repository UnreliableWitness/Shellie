# The project in the brain, step 3: task folders

Step 3 of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-21-project-step-3-task-folders-design.md`; plan `docs/superpowers/plans/2026-12-21-project-step-3-task-folders.md`; parent design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; the step before it: `2026-12-21-project-computer-check.md`). Every new task of a project gets one folder that holds a worktree per repository it changes, and an agent asks for another repository with one command: `shellie use <repo>`. Step 4 (`.shellie.yml` in the brain) is not built.

## What it is for

A task is about a work item, not about one repository. Before this step the worktrees of a task lay spread over the disk, one beside each repository (`<repo>.worktrees/<task>`), and an agent that needed a second repository was told to run `git worktree add` itself and hope Shellie noticed. Now the task has a folder, the agent asks Shellie for the second repository, and Shellie makes the worktree, runs that repository's setup and tells the agent where it is. This is also what a dark factory will stand on: a worker that joins repositories to a task without a person.

The owner chose two things (2026-12-21). The agent starts in the first repository's worktree, not in the bare task folder, so it keeps that repository's own CLAUDE.md, `.mcp.json`, settings and `opencode.json`. And the task keeps its shape (a home worktree plus extra worktrees); only where they go and how an agent asks for one change. One release.

## What a person sees

**The task folder.** A new task of a project is made in `<data>/workspaces/<project>/tasks/<task>/`, with the worktree of each repository inside as `<repo>`. This holds for Shellie's own clones and for repositories pointed at a person's own folder. `.shellie/task.md` lives in the task folder, outside every repository, so nothing is written into the repository and no git exclude is added. Finish removes each worktree and then the task folder.

- Tasks that exist when this ships keep their folders and finish where they are. Nothing on disk is moved.
- A task with no project keeps `<userData>/scratch/<slug>` and the old layout.
- A task with no repository yet starts in the bare task folder.

**New task.**
- Shellie proposes the repository the work item belongs to: a GitHub issue's own repository, or the one repository with role `work` of an Azure DevOps project. Otherwise New task starts on the project's default repository, then the repository of the project's newest task, then the first in the list. The person can change it. Choosing by hand stops the proposal.
- The choice "No repository yet" keeps the picked work item. The task is made in the bare task folder with the item stored.
- The Folder line under the choice shows the folder main would make, not the old layout.

**"+ Repository" on the task.** A chip-styled button, only on a task with a task folder that is ready. It lists the project's repositories that are not in the task. A reference or sample repository, and one that is not on this computer, are shown disabled with the reason ("A reference repository: read it, do not change it." or "Not on this computer. Fetch it in the Project view."). Picking one runs the same use as the agent's command. While it runs the button says "Adding <name>…". The older "Add a worktree" and "Scan for other repos" stay in the task menu.

**Tabs.** A task with a task folder and two or more repositories groups its terminals under a caption per repository. The chip says "2 repos". The view tabs (Changes, Usage, Docs, Brain) sit in their own row part that does not scroll away. Tasks made before this step keep flat tabs.

**`shellie use <repo>` in an agent tab.**
- It finds the repository by the page's name, the folder name or the remote name (case ignored). Not found: "nope is not a repository of this project. Repositories: docsref, shellie, toolbox." Several: it names them with their folders.
- It fetches, makes `tasks/<task>/<repo>` on the task's branch from the repository's default branch, copies what `.shellie.yml` says, clones `node_modules`, opens a tab "setup · <repo>" for the `setup:` commands, and prints the path last. Exit 0.
- Already in the task: it prints the path and does nothing else.
- Refused with one sentence and exit 1: a `reference` or `sample` repository; a repository not in the project; a repository not on this computer; a task that is not ready; a task with no project; a task made before task folders. A blank name or two names prints the usage line and exits 2.
- A task with no repository yet: the first use makes that repository the task's home (repository, branch from the branch template, worktree, base). Later uses add extras.
- A use that stopped half way says what is left and tells the agent to run the command again. Running it again finishes it.
- When the app is closed, or the tab's link has run out, the shim says so and exits 1. When another program holds Shellie's local port the tab says "Shellie cannot take commands from this tab: its local port is used by another program. See Settings."

**The brief.** `tasks/<task>/.shellie/task.md` lists the project's repositories: name, role, the page's line on what it is for, its relations ("Calls api"), where to read it and the commit read, and the worktree for those already in the task. A repository that is not here says "Not on this computer. Fetch it in the Project view." The sentence that told the agent to run `git worktree add` is replaced: read other repositories at their folder, to change one run `shellie use` followed by the repository's name, never edit a clone or another checkout. The brief is written at the start, rewritten after each use and on Reopen. The commit per repository is recorded the first time it appears and kept. A project without pages lists the connection's repositories by name only. The brief's note line reads "This file is written by Shellie. Put notes for the task here." for these tasks; old tasks keep their text.

**Finish.** Per-workspace actions as before. A pull request names the work item and, with two or more in one Finish, a section "Also in this task:" with the other pull requests. After the last one is opened, the earlier ones get their description rewritten to list the later ones. A rewrite that fails is a warning on the Finish screen, not a failure of Finish. A pull request that already existed is not edited.

**Use another folder (on a repository's card).** Points the existing record at another folder (same id, so tasks, chips and the computer check follow) after checking that its address matches the page's. A fork asks: the card shows the folder's address and "Use it anyway", which is remembered. It is refused while an open task has a worktree of that repository ("toolbox is used by open tasks: <names>. Finish them first."). "Add the folder that has the address of <name>", "Use another folder" and "Let Shellie keep it" are outlined buttons now, like the card's others.

**Sign-ins in the computer check.** Shellie now checks the sign-ins it knows by name on the project page: GitHub (`gh auth status`, or a GitHub connection that works), Azure DevOps (a connection of the page's organisation) and Azure or Azure CLI (`az account show`). Any other name stays "Check this yourself". Before the setup check's first run these lines say "Checking…".

## How it works

**Names on disk** (`src/main/projects/projectFolder.ts`). `taskFolderName` (slug of the task, at most 20 characters, no dash at the end, Windows-safe, reserved names such as `con` become `con-1`, unique in the `tasks/` folder in any casing), `taskRepositoryFolderName` (a short slug of the repository's name, unique inside the task folder), `taskFolderPath` (throws on a project slug with `..`). `FetchQueue.projectFolder` returns the same project folder `repos/` uses and makes it for a connection that never fetched; `projectFolderPath` names it without making it (used by the Folder preview).

**The task** (`src/shared/types.ts`). New fields `taskFolder` (null on old tasks) and `repoCommits` (repository id to the commit the brief named). A workspace may have `source: 'use'`. Old stored tasks parse as before.

**Making the task.** In `src/main/ipc/handlers.ts`, `newTaskFolder` takes the name at once (a reservation in `creating`), counting the folders on disk, every stored task's `taskFolder` (done ones too, so a done task's folder is never given to a new task) and creations under way. `tasks:reopen` refuses when another open task has the same folder: "Another task uses this task's folder now. Finish that task first, then reopen this one." The work item's connection wins over the repository's. `SetupRunner` writes task.md in the task folder (`SetupPlan.taskFilePath`) and adds the git exclude only when the file is inside a worktree. `taskFileOf` (`src/main/docs/worktreeFiles.ts`) is the one place that says where a task's task.md is; the Docs tab lists and reads it, and `docs:watch` follows it (the shared `DocsWatcher` adds the extra file also when the Changes view started the watch first).

**What agents may read and edit.**
- For Claude Code the settings file (`--settings`) gets `permissions.additionalDirectories` (the task folder, `repos/`, each own folder, the clones) and Edit deny rules for the project's `repos/` and every repository's own folder (`editDenyRulesFor` in `src/main/secrets/deny.ts`). The task folder stays writable. The per-workspace `--add-dir` is gone for these tasks. The brain stays an `--add-dir`.
- For OpenCode the config gets `external_directory` allow for the same folders and `edit` deny, both relative (how OpenCode 1.19.3 matches) and absolute (`opencodeEditPermission`).
- Secrets: what `shellie use` copies into a new worktree could be read by a tab that started earlier. So at spawn an agent tab of a task-folder task gets Read deny rules for every project repository's `copy:` entries inside the task folder (`taskFolderCopyDenyRules`, `taskFolderCopyTargets`), plus the print-command rules for files (`cat`, `type`, `Get-Content`). An entry that any project repository tracks is skipped (one `git ls-files` per repository per spawn, with a 10 s limit; a failure counts as nothing tracked), so tracked config stays readable. Only `copy:` entries are denied.
- `WorkspaceDetector` also finds worktrees directly inside the task folder, so one the agent makes by itself still joins. An edit in a clone or own folder is still a main-checkout edit.

**`shellie use`.**
- The shims (`src/main/secrets/shim.ts`, sh and ps1) take the verb `use`. The receiver serves `/v1/use` (`UsageReceiver.ts`, in its route list so `usage.receive.ms` records it); during a restart the pty host's spool answers 503 as for `/v1/run`. `RunHub.use(taskId, asked, out, signal?)` runs it and streams lines through the leak filter.
- `src/main/workspaces/useRepository.ts`: `matchRepository`, `useRefusal`, `projectRepositories` (one target per remote identity of the connection's folders, role and default branch from the brain's pages, a target with no folder for a page whose repository is not here; a registered folder that is gone is listed once, with no path, under its page), `useBaseRef`, `rewriteBriefHead` (replaces task.md up to Shellie's note line and keeps what follows), `UseRefused` and `UseFailed` (a failure part way prints its own message to the agent).
- In handlers: `useBy` runs the uses of one task one after another. The claim that keeps Finish away is held only for the steps that need it, so terminals and `shellie run` are not blocked by a long setup. `tasks:useRepository(taskId, repoId)` is the button's route (by id, since names can clash) and shares the make path with the name route. `tasks:addWorkspace` and `tasks:removeWorkspace` refuse while a use is under way.
- `SetupRunner` makes the extra worktree with the same plan steps as the home (`Fetch <repo>`, `Create <repo> worktree`, copy, `Clone node_modules (<repo>)`, `Open setup · <repo>`) through `extraNew`. When the repository already has the branch it uses `worktreeAddExisting`. The log line is the real command (`git fetch origin main`).
- Telemetry: `task.useRepository` (`outcome`: made, already, refused, failed; `via`: agent, button) and `repo.usePath` (`ok`). Never a name or a path. `/v1/use` is in the receiver's route list. `docs/telemetry.md` is in sync.

**The brief** (`src/shared/naming.ts`, `src/main/projects/briefRepositories.ts`, `src/shared/briefRepository.ts`). `renderTaskMd(task, repoPaths, details, repositories?)` renders the list before the note line, so `rewriteBriefHead` replaces it and keeps notes. `briefListOf` reads the list in parallel with the work item and the Start read, stores new commits in `repoCommits` (the first commit wins), and on failure logs and writes the brief without the list. On Reopen the terminals start while the brief is written. The agent's system-prompt line points at the absolute task.md of the task folder and has no backticks (the Windows start command quotes it).

**Finish linking.** `prDescription` (`src/main/services/azureRepos.ts`) takes the other pull requests, capped at 1500 characters and cut with "- and N more". `PullsPart.updateDescription` is Azure DevOps `PATCH {description}` and GitHub `PATCH /pulls/{n} {body}`; GitHub reads the body first and keeps its `Closes owner/repo#n` line. When one pull request of a Finish fails, the thrown message keeps the link warnings. Clean-up removes the task folder only below `<data>/workspaces`, only when nothing but `.shellie` is left, and never throws (`removeTaskFolder` in `worktreeCleanup.ts`); the background retry removes it when it frees the last held worktree.

**Use another folder** (`src/main/projects/repoint.ts`, `RepoRegistry.repoint`, `repos:usePath(repoId, folder, { acceptFork? })`, `UseAnotherFolder.tsx`). The address the repository must have is the confirmed fork, else the old folder's, else the page's own address; none of the three is refused with a sentence. One store update, `managed` false, the old folder untouched, a duplicate path refused.

**Sign-ins** (`src/main/projects/signIns.ts`). A fixed table, names compared with case ignored. The commands are fixed (`gh auth status` 5 s, `az account show --output none` 15 s) and run through the platform's tool runner; no page text reaches a command; no account or subscription name is read. An answer is kept ten minutes like a tool version, and Check again reads again. The agent sign-in probe has a 10 s limit (`AGENT_SIGN_IN_LIMIT_MS`), so a probe that never ends gives "could not be checked" and Check again starts a new one.

**GitHub tasks find their brain.** `taskBrainOf` (`src/main/brain/context.ts`) takes `isGithub(connectionId)`; for a GitHub connection the work item's place (its repository) is ignored and the connection's project is used. Before this, GitHub tasks had no roles, no lines and no brain context, and `shellie use` would not refuse a reference repository. The reading list of a GitHub task uses the connection's project too.

## What was verified

- Unit and component tests for each part. Tests were written first for the folder names, the deny rules, the shims and the receiver, the brief, `shellie use`'s matching and refusals, the New task proposal, the chips and tabs, and Finish linking; every review and walk fix came with a test that fails on the old code. Two parts (`useRepository.ts`, `briefRepositories.ts` and the handlers' use path) were written before their tests; the tests were then run against a mutated or older file to show they can fail.
- Per task, from the reports: folder names and the task fields, 65 tests in the touched files; deny rules and OpenCode config, 234 in six files; `shellie use` in main, 852 in the touched folders; shim and receiver, 509 in the touched folders; the brief, 1884; New task, chips and tabs, 1312 (screens and projects); Finish linking, 768; the three leftovers, 1687.
- Full suite, last full run (after the walk fixes): 11637 tests passed, 41 skipped, 751 files passed, 8 skipped. Typecheck, lint and format clean (lint warnings only in files this change did not touch). The full run after the last task found one real failure (the test helper for tracker parts lacked `updateDescription`), fixed in the final wave. The re-review round after the walk fixes ran the five touched test files only (200 tests passed), not the full suite.
- Every task was reviewed by a second agent and re-reviewed after its fixes. Every Critical and Important finding was fixed. Rounds: task 2 one, task 4 two, task 5 one, task 7 one, task 9 one.
- A whole-branch review followed (one Critical: the missing `updateDescription` in the test helper, so the suite failed; five Important: a done task's folder given to a new task, a use that failed part way showing a generic sentence, secrets copied by a use readable by running tabs, a registered folder that is gone listed twice, and the walk). Its fix wave fixed all twelve items, with a test that fails on the old code for each. One extra round followed for the one new Important it found (the copy denies blocked tracked files that other worktrees hold), which added the tracked-file skip and the print-command rules.
- A task folder name is at most 20 characters (the plan said 30; it was cut to 20 in the fix wave for Windows prefix length).

### The walk (12 steps, dev app at 28fa61a0)

A dev app on its own data folder, with stand-in agents (`claude`, `opencode`, `copilot`), local repositories served by a local git server, the Azure DevOps test project `unreliablewitness/Shellie` and the GitHub twin `UnreliableWitness/shellie-test`, both connected with their on-start options off. Terminal input and output went through the app's own IPC. 960 × 600 and normal size, light and dark. Real pull requests were opened on both trackers and then closed or abandoned, with their branches deleted; the board item that moved was put back.

| # | Step | Result |
|---|------|--------|
| 1 | New task from an Azure DevOps item | Odd: task made in `tasks/14-…/shellie`, task.md in the task folder, `git status` clean, no exclude. Odd: the Folder preview showed the old layout (fixed); the brief still said "excluded from git" (fixed); with two `work` repositories New task chose the first, not the last used (fixed, see rulings). |
| 2 | `shellie use` in the agent tab | Pass: made the worktree, copied `.env`, opened `setup · toolbox`, printed the path last. Again: path only. A reference repository, an unknown name and the usage line gave their sentences and exit codes. Found while walking: the tab's link pointed at another Shellie holding the port (fixed). Small: the log said `git fetch origin/main` (fixed). |
| 3 | Task page | Odd: grouped tabs, "2 repos", "+ Repository" with the reference repository disabled and its reason. Docs showed task.md but did not refresh after a use (fixed). |
| 4 | Claude settings file and real Claude | Pass: `additionalDirectories` and the Edit and Read denies were in the file; see the three real checks below. |
| 5 | Finish an Azure DevOps task with a pull request | Pass: one draft pull request, the task folder and both worktrees and branches removed. The second repository had no commits ("Remove, no changes"). |
| 6 | The GitHub twin | Fail, then fixed: the task found no brain, so no roles, no lines and no `reference` refusal. The rest passed: the issue proposed its own repository, `shellie use` made the worktree, Finish opened a draft pull request with the `Closes` line and removed the folder. |
| 7 | A task with no repository | Odd: started in the bare task folder; `shellie use toolbox` made toolbox the home, the brief was rewritten, Finish removed the folder. "No repository yet" on a picked item switched New task to Blank and dropped the item (fixed). |
| 8 | An old task (repository with no connection) | Pass: worktree beside the repository, task.md inside it with the exclude, one tab, `shellie use` answers that the task has no project, Finish removes the worktree and branch. |
| 9 | Re-point | Pass (main checked over IPC; the folder picker is a native dialog): refused while an open task used it, a fork asked, a clone of the same remote was accepted and the path changed. |
| 10 | Sign-ins in the computer check | Pass after a restart: each line said "Checking…", then its answer; no token or subscription name on any line. Odd: a hung agent sign-in probe kept lines on "Checking…" for ten minutes and Check again did not recover them (fixed with the 10 s limit). |
| 11 | Looks | Odd: at 960 × 600 with two groups the tab row cut a label and the view tabs fell out of sight (fixed); "Let Shellie keep it" was still borderless (fixed). New task read well in both themes. |
| 12 | Processes and secrets | Pass: one minute idle with a two-repository task open, no new process; no token found in 2223 files of data and logs. |

Result: 6 pass, 5 odd, 1 fail, none not run.

What was fixed after the walk (twelve items, four commits, then a re-review round of five, one commit): GitHub tasks find their connection's brain; no run link while the receiver's port is taken; the Folder preview shows the real folder (and writes nothing to disk, and keeps main's last answer while the next is on its way); Docs follows task.md when the Changes view watched first; "No repository yet" keeps the work item; the brief drops "excluded from git"; New task starts on the last used repository; the fetch log line is the real command; the agent sign-in probe has a 10 s limit; the view tabs stay in sight; the card buttons are outlined; `ls-files` at spawn has a time limit; the GitHub reading list is keyed by the connection's project. These were checked by tests only. The layout fixes (tabs at 960 × 600, buttons) were not looked at again in the running app.

**Three real Claude Code checks** (`claude -p --model haiku`, on the owner's subscription, with the settings file the app wrote, `--permission-mode acceptEdits`, in the home worktree): a Read of a file in a sibling worktree worked with no denial; an Edit of a file in a project's own folder was denied and the file did not change; a Read of a copied `.env` inside the task folder was denied ("File is in a directory that is denied by your permission settings"). The CLI reported list-price figures of about $0.004 to $0.005 a run.

## Rulings made without the owner

Each with what it costs if wrong.

1. `writeBrief(taskId)` is defined in the `shellie use` task and extended by the brief task, since the use needs it first. Cost: none.
2. `tasks:useRepository(taskId, repoId)` picks by id, and shares the make path with the name route. Cost: low; names can clash, ids cannot.
3. The sign-ins get their own small fixed command table (`gh auth status`, `az account show`) run through the platform's tool runner, not the table that only reads versions. No page text reaches a command. Cost: low.
4. A task folder task with no repository is not refused by `shellie use`: the first use makes that repository the task's home. The spec lists no refusal and says such a task starts in the bare folder. Cost: if wrong, code that assumes "no repository means scratch" may misbehave after the promotion; the review checked those paths. Running tabs of a promoted task keep their "without a repository" start text until restart.
5. `docs:watch` follows a task-folder task's task.md, so a use shows in Docs. Cost: small.
6. `RunHub.use` takes the task id, not the token; the receiver already resolves the token. Cost: none.
7. Reopen writes task.md fresh, with the repositories section, instead of keeping the old head. Finish removes the task folder with its task.md, so there are no notes to keep. Cost: notes a person put in a kept folder are lost on Reopen.
8. Tab grouping is only for tasks with a task folder, since "only new tasks behave the new way" outranks the looser sentence in the brief. Cost: old tasks with two repositories keep flat tabs.
9. "A fork asks" is built for Use another folder (the refusal carries the fork's identity and "Use it anyway", and the accept is checked again), as the spec says. Cost: a small addition to the card.
10. The final review and its fix wave ran before the walk, so the walk saw the code that ships. Cost: none.
11. Secrets that a use copies are covered by spawn-time Read denies of every project repository's `copy:` entries inside the task folder, so copies still work for the agent's dev server through `shellie run`. Cost: a copy entry outside that pattern stays readable until the tab restarts.
12. One extra narrow round for the one new Important of the re-review (skip entries a project repository tracks, add the print-command rules), the same exception as step 2b's last round. Cost: one more fix and review.
13. "Last used repository" means: the project's default repository (Settings > Project) first, then the repository of the project's newest task, then the first in the list. Nothing tracked the last used repository before. Cost: the owner may mean the last activity instead.
14. The task folder name is at most 20 characters (as built). The spec left the number to the builder with a target of a whole prefix under 100 characters; the plan said 30. Cost: slightly shorter names in the folder.

## Known gaps

Never run for real:
- Two linked pull requests on a real tracker. Each test project has one repository, and none was created. The link step is covered by tests only. A retry after a failed Finish does not edit a pull request made in the earlier attempt.
- OpenCode's relative edit and read deny patterns. No real OpenCode run was made; only Claude Code's three runs were allowed. The OpenCode patterns follow how 1.19.3 matches rules, from the tool's source and the existing plugin.
- The `.ps1` shim's `use` branch on Windows (text-checked only). Windows was not tried beyond CI: path lengths, the start command's quoting and the tool runner on Windows are written from known behaviour.
- The device-flow GitHub sign-in (a token from `gh` was used in the walk).
- The Azure DevOps description PATCH and the GitHub body PATCH were exercised by tests with fakes. The walk opened one pull request on each tracker but with one repository, so no description was rewritten for real.
- The GitHub board item moved to In Progress during the walk's task with both on-start options off. The likely cause is GitHub's own project workflow for a linked pull request ("Closes …"); this was not confirmed. The item was put back.

Left as they are:
- A clean clone's default branch is never moved forward after a fetch. The spec's line "a fetch updates their default branch only when the working copy is clean" is not built. A clone that is behind stays behind until something else updates it, and a task's brief names the commit it read.
- `tasks:finish` over IPC without a workspace list on a two-repository task removes only the home and leaves the extra worktree, its branch and the task folder, with no pending clean-up. The Finish screen always sends a list, so a person does not hit it.
- `openSprintItems` (`src/main/reading/ReadingService.ts`) keys sprint items by `item.project ?? connection.project`. For GitHub board items that may be the repository, so the reading list's sprint items could miss a brain the way tasks did.
- The reattach timeout: a launch whose reattach to the terminal host timed out leaves the host's spool on the port (Shellie's own program). Tabs opened before the receiver takes it back get the "used by another program" text and keep it until restarted.
- Unremovable task folder (for example a locked `.shellie`) only warns. It gets no pending clean-up entry, since that is worktree-shaped; the background retry removes it when it frees the last held worktree.
- An unknown connection id on a repository task is dropped silently.
- A joined worktree outside the task folder but inside an own folder can be edit-denied for Claude.
- A symlinked data folder is not made real in the task folder's access list (OpenCode's side uses real paths), and a symlinked data folder can join one worktree twice on a scan.
- The access list checks the disk once per spawn, on the main thread.
- A use's progress goes to the agent only; the button shows no progress. The signal is checked only before the use starts.
- The use path repeats the fail and limit block of the run path (about 30 lines).
- Running tabs of a promoted task keep their "without a repository" start text until restart.
- The tab list's accessibility roles (a group inside a tablist); the GitHub name fallback on New task is not tested on screen; the setup tab is not focused after a use; a manual repository pick also stops the GitHub issue proposal.
- `folderTaskFile` is duplicated in `docs:watch`, and `DocsWatcher` drops an extra error silently.
- OpenCode's `*` pattern crosses `/` (broader than Claude's); OpenCode's absolute patterns do not cover the home worktree, only worktrees used later. A copy folder that is missing at spawn is denied as a file name only. A copy entry that is not in the pattern stays readable until the tab restarts.
- A GitHub-tracker page counts any Azure DevOps connection as signed in; the re-check's connection lines are not fed to the other-sign-ins read; one duplicated "unknown" line.
- Observations only (not fixed): the older "Settings refuses a token that does not work without saying anything on screen", and the empty `<repo>.worktrees/` folder an old task leaves after Finish.
- Windows was not tried beyond CI.
