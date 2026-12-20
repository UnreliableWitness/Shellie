# The project in the brain, step 2: join and preflight (short design)

Date: 2026-12-21. Status: approved by the owner, 2026-12-21. Parent design:
`2026-12-20-project-in-the-brain-design.md` (sections "The project folder", "Joining and preflight", "Names as
built", "What step 1 left for step 2"). It said steps 2 to 4 each get a short design of their own.

## Intent

A new colleague gets a link, signs in once, and has the project: the tracker connection, the repositories on disk
and a list of what this computer still lacks. Today they connect the project, pick every repository folder by hand
and only then join the brain; a link to a project that is not connected sends them away to paste it again.

## Decided by the owner (2026-12-21)

- The flow: Get started offers "Join your team's project" beside "Start a new project"; paste the link, sign in,
  see the project and its repositories, set up, then a computer check.
- Two releases: **2a** join sets up the project and fetches the repositories; **2b** the per-project computer check
  with tools and versions.

## What the code taught

- Joining needs three things before it clones a brain: a token for the link's organization, a connection for the
  brain's project (else "Add the X project in Shellie first") and no brain for it yet (`share/join.ts`).
- A join link carries an Azure DevOps organization, project and repository id, or a git address. It names no
  tracker; the tracker is on the project page, which can be read only after the brain is cloned.
- A GitHub connection needs more than the page holds: the owner's kind and the whole board record. Both can be read
  once signed in, from the owner and the board number.
- Shellie has never cloned a code repository. Brain clones show no progress, set no long-paths option and time out
  after ten minutes.
- A repository is a record with a folder path. Nothing says whether Shellie owns the folder, and removing a
  repository only forgets it.
- The computer check (`src/main/setup/`) is a closed list of global lines (git, agents, one per connection) with
  fixes that install or sign in. A tool's version is read by running it with `--version`.
- Bots can only be switched on by the person: a tick per bot and a tested model.

## Approaches

1. **Join first, as one guided flow (chosen).** The join screen clones the brain, reads the project page, creates
   the connection from it, shows the repositories and fetches them. The per-project check is its own report beside
   the computer's, sharing its states and its fix panel.
2. Keep "connect first" and add a "Fetch the repositories" button to the Project view. Smaller, but a new colleague
   still does three things in the right order by hand, which is what the owner wants gone.
3. Put the tracker in the link. Rejected: the page is the definition; a link that repeats it can disagree with it.

## The design

### 2a: join sets up the project

**The flow** (one screen, steps shown as a list that fills in):

1. **The link.** As today: a `shellie://join` link or an address. Get started's first card becomes "Join your
   team's project"; "Start a new project" leads to today's steps.
2. **Sign in for the brain.** As today (a token for the Azure DevOps organization; for a git address the
   computer's own sign-in, a token, or Sign in with GitHub).
3. **Read the project.** Shellie clones the brain to a waiting place and reads the project and repository pages.
   - Skills older than version 20, or no project page: the join goes on as today (the project must be connected
     first) and says why.
   - A project page that does not fit its form: stop, with the page's problems.
4. **The connection.** No connection for that tracker on this computer: Shellie creates it from the page.
   - Azure DevOps: the organization and project from the page, with the token already given when it is for that
     organization, else one more sign-in.
   - GitHub: sign in (in Shellie or a pasted token); Shellie reads the owner's kind and finds the board by its
     number. A board that is gone: the connection is made without a board and the screen says so.
   - A connection that is already there is used as it is.
5. **The repositories.** One row per repository page: name, role, and what will happen.
   - On this computer already (matched by git address): "Here already", used where it is.
   - Not here: "Will be fetched", ticked by default; unticking leaves it out on this computer (the same "Leave
     out" as the Project view).
   - A repository whose address Shellie cannot reach with the sign-ins it has: shown after the try, with the
     reason, and the rest go on.
6. **Set up.** The brain is registered, then the repositories are fetched, three at a time, each with its
   percentage, each cancellable. A fetch that fails leaves no half folder and can be tried again from the Project
   view. The join is done when the brain is in; fetching goes on in the background if the person leaves the
   screen.
7. **Bots.** A line "N bots are set up for this project" with "Look at them" (the existing bot setup). Nothing is
   switched on.

**The project folder.** `<data>/workspaces/<project>/repos/<repo>/`, where `<project>` is a short slug of the
project's name and `<repo>` the repository's own name (owner added on a clash). A clone is made into a temporary
name and renamed when complete. Git's long-paths setting is on for it. Its remote is the page's clean address; the
sign-in reaches git through the environment, never the address.

**A fetched repository** is a normal repository record with `managed: true`. Shellie writes no file into it.
Until step 4 its own `.shellie.yml`, when it has one, is read as today. Until step 3 a task's worktree sits beside
it (`repos/<repo>.worktrees/`). Removing a managed repository asks first and deletes the folder; an own folder is
only forgotten, as today.

**In the Project view** a repository that is not on this computer gets "Fetch" (the same fetch), and an own-folder
repository gets "Let Shellie keep it" (fetch a clone and switch to it; the old folder is left alone and named so
the person can delete it).

**Existing users** see nothing change until they press Fetch or join another project.

### 2b: the per-project computer check

A report per project, shown after a join, in the Project view ("This computer") and under Settings › project.
Each line has the computer check's states and, where there is one, a fix:

- the project and repository pages fit their form (fix: open the Project view);
- the sign-in for the tracker works (fix: sign in), using the existing per-connection line;
- each repository is here (fix: Fetch), and an own folder still has the page's address (fix: choose the folder, or
  confirm a fork);
- each repository's needs hold: a tool from a fixed list (Node, .NET, Python, Java, Go, Docker, Git, Azure CLI)
  with its version compared to the page's range; a tool outside the list reads "Check this yourself: <tool>
  <range>". Shellie runs only the listed tools, each with its own known flag, never a name from the page;
- an agent is installed and signed in (the computer check's line);
- the project's bots: which are set up on this computer (fix: Look at them).

Tool versions are read at most once every ten minutes and when the person asks again. Before a task starts, the
lines for that task's repository are read from the last report: a problem shows as one quiet line on the New task
screen with "See what is missing"; it never blocks the start.

Sign-ins and bots on the project page become editable in the Project view (step 1 left them read-only): a person
adds or removes a sign-in's name, and ticks which of the brain's bots the project expects.

## Non-goals

- Task folders, `shellie use`, agents kept out of the clones (step 3).
- Moving `.shellie.yml` into the brain, and the local `copy` files (step 4).
- Installing tools for the person: a fix opens the tool's own install page, or runs the existing install ways for
  the tools the computer check already installs (Git, Node, Azure CLI).
- Finding a team's brain for a GitHub project by itself: a link or an address is needed, as today.

## Checking it

Unit tests per part. 2a: a walk on a fresh data folder: join the Azure DevOps test project's brain by link and the
GitHub twin's by address, sign in, fetch, cancel one fetch, a repository that cannot be reached, a restart during a
fetch; and one on an existing user's data, where nothing changes. Windows through CI, and the long-path case with
a deep repository in a test. 2b: a walk with a need that holds, one that fails and one outside the list.

## Left to the builder

- The waiting place for a brain that is being joined, and what is cleaned up when the person stops half way.
- How fetches are queued, shown and resumed after a restart.
- The slugs, and the table of tools (flag, how the version is read, how ranges compare).
- Wording, in the app's plain style.

## Claude's calls (not the owner's)

- Repositories already here are used where they are; nothing is cloned twice.
- The fixed list of tools; nothing outside it is run.
- Bots are shown, never switched on by the join.
- The check before a task warns and never blocks.
- A fetched repository's worktrees sit beside it until step 3.
- Removing a fetched repository deletes its folder after asking.
- A brain with older skills, or without a project page, joins as today.
- A GitHub board that is gone gives a connection without a board.

## What step 2b left for step 3

From the reviews and reports of step 2b (change note `docs/changes/2026-12-21-project-computer-check.md`).

- Step 3 (task folders): the New task line reads the report's lines for the repository a task starts in. When tasks get their own folders, check that `repoIds` still names the right folder, and that a fork's folder is settled (see the next point).
- Pointing an existing repository record at another folder is not possible. "Add the folder that has <name>'s address" makes a second record, and the fork's own record stays as a proposal. Step 3 should settle which folder a task uses and may add the re-point.
- A fork is matched to its page by name. A fork renamed on the fork's side reads "not on this computer".
- Child processes of a tool read that was cut off keep running, because the runner gives no process id. Add a tree kill with the pid if the Azure CLI's Python shows up as a leftover.
- A tested bot model that OpenCode no longer offers still reads as set up.
- Sign-ins on the project page are typed names. Step 3 or 4 should decide whether they get kinds.
- A fetch that used the remote's default branch because the page's was missing is not flagged yet.
- The computer check was not tried on Windows beyond CI, and the screens were not looked at in the app at 960 × 600, light and dark, until the walk named in the change note.
- Minors for the final review are listed in the change note, under Known gaps.
