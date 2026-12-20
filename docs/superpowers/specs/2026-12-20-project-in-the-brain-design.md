# The project in the brain: design

Date: 2026-12-20. Status: approved by the owner, 2026-12-20.

## Intent

Today a project in Shellie is a tracker connection (Azure DevOps or GitHub) with, per computer, a list of
repository folders the person picked, one brain and some bots. Nothing shared says which repositories belong to a
project, what each is for, or what a computer needs to work on it. A task starts from one repository, while the
work often needs a change in a second one. Reference and sample repositories are known only to the people who
cloned them.

The owner (2026-12-20) wants to rework this before building a "dark factory" (bots that take items from intake to
merged pull request, also with no laptop on):

- The brain defines the project: its tracker, every repository involved, each one's role and how they relate.
- A new colleague gets started by loading the brain. Shellie fetches what is needed and runs a preflight check
  that says what is missing.
- Projects get a folder of their own under Shellie's data folder. A task can change several repositories.
- A factory worker starts the same way a colleague does: one address, then preflight.

## Decided by the owner (2026-12-20)

- **Clones:** Shellie owns every clone by default, in the project's folder; a person can point a repository at
  their own folder (option C).
- **A folder per project** under Shellie's data folder: `workspaces/<project>/`.
- **Repositories are always there, worktrees as needed.** The project keeps one clone of every repository. A task
  reads them and gets a worktree only for a repository it changes. Nothing is copied or linked per task ("so that
  you don't have to glob everything for each task").
- **The brain defines the whole project**, tracker included: "the ontology should contain these properties".
- **Nothing about Shellie goes into a repository**: "we don't want Shellie knowledge to leak into the repos".
  Requirements and setup live in the brain. `.shellie.yml` is moved into the brain once and then ignored.
- **Commands from the brain need a person**: agents only propose changes to project and repository pages, each
  computer asks once when commands change, and a factory runs only approved commands.
- **Approach A**: brain first, then folders, in four steps, each released on its own and for every project.

## Goals

- A managed ontology module describes a project and its repositories. Shellie acts on those pages.
- Joining a brain sets up the connection, the clones and the bots; the person only signs in.
- Preflight checks a computer against the project and offers a fix per line.
- A task is a folder with a worktree per repository it changes, and reads the others from the project's clones.
- An agent can ask for a repository without a person (`shellie use <repo>`).
- Existing users need no migration.

## Non-goals

- The factory itself (a headless worker, a builder bot, merge rules). This design is what it will stand on.
- Installing tools for the person. Preflight says what is missing and how to get it.
- Changing how brains are shared or synced.
- Secrets in the brain, in any form.
- Reading another running task's branch from a task. A task reads other repositories at their default branch.

## Anti-goals

- A Shellie file, folder or setting written into a repository.
- Two project models living side by side.
- A page that breaks the fixed form failing silently: it shows in Health and in preflight.
- A customer's domain word in Shellie's code. "Project" and "repository" are Shellie's own subject; see
  Constraints.

## Constraints found in the code

- A project holds one brain (`Brain.connectionId`, `src/shared/brain.ts`). Joining needs the project connected
  first; a link to an unconnected project has to be pasted again after connecting.
- A repository is a local record (`Repo` in `src/shared/types.ts`): path, base branch, connection, overrides.
  Worktrees live beside the repository folder (`worktreeRoot` in `src/main/paths.ts`).
- A task has a home repository and extra workspaces (`Workspace`, source `detected` or `manual`). The agent starts
  in the home worktree and gets the others through `--add-dir`.
- `.shellie.yml` (`src/shared/shellieYml.ts`) holds `base`, `branch`, `copy`, `copyAgentConfig`, `setup`, `run`,
  `apm` and `review.collapse`. Each computer can overrule any of them (`RepoOverrides`). It names no tools or
  versions.
- Ontology modules are YAML in the brain's `ontology/` folder; `core.yaml` ships with Shellie as a managed
  template. Page types are file-name prefixes. Pages have front matter. The ontology design's anti-goal says no
  domain word in Shellie's code: this design adds a second managed module whose kinds Shellie's code does know.
  The owner agreed on 2026-12-20 that the ontology holds these properties.
- A setup check exists for the computer (git, agents): `src/renderer/components/setup/`.
- Windows is the release target. Paths under app data get long.
- Git signs in to Azure DevOps and GitHub remotes with the project's token through the environment
  (`createGitAuth`).

## Approaches

1. **A. Brain first, then folders (chosen).** Four steps for every project: the project in the brain; join and
   preflight; task folders; `.shellie.yml` into the brain. An existing repository counts as "pointed at my own
   folder", so nobody migrates. Cost: the second-repository pain is only fixed in step 3.
2. **B. Folders first.** Fixes the second-repository pain soonest, but roles and relations do not exist yet, so
   part of the task work is redone later.
3. **C. A new kind of project beside the old.** Fastest to something a factory could run on, but two project
   models for a long time.

## The design

### The project in the brain

A managed module `ontology/shellie-project.yaml` ships with Shellie beside `core.yaml`. It declares two page types and
their relations. Facts Shellie acts on are fields in the page's front matter; the text below is for people and
agents.

**The project page** (`project.md`, one per brain):

- `name`
- `tracker`: `azure-devops` or `github`, with its address (organization and project; or owner and board).
- `signIns`: which sign-ins a computer needs, by name (the tracker's; a package feed's). Never a token.
- `bots`: which of the brain's bots the project expects to run. (Bot pages already live in the brain.)

**A repository page** (`repo-<name>.md`, one per repository):

- `address`: the git remote.
- `role`: `work` (tasks change it), `reference` (read only) or `sample` (read only, shows how to use something).
- `defaultBranch`
- `needs`: tools and versions (`node >= 22`, `dotnet 9`), as checks Shellie can run.
- The eight `.shellie.yml` settings, from step 4 on: `base`, `branch`, `copy`, `copyAgentConfig`, `setup`,
  `run`, `apm`, `reviewCollapse`.
- Relations to other repositories: `calls`, `usesAsReference`, `showsHowToUse`, `dependsOn`. The module
  fixes this short list; a brain's own module can add more.

**Knowledge pages** may carry a relation `livesIn` to repository pages. Agents and the prepared list of related
pages (`related.ts`) use it to find where a change belongs.

**Who writes the pages.** For an existing project Shellie proposes them from what the computer knows: the
connection, the added repositories and their remotes, their `.shellie.yml`. A person accepts, like any ontology
proposal. Relations and roles Shellie cannot know are proposed by an agent pass reading the repositories, and the
person corrects them. Later changes come from people, from the Brain keeper (a merged pull request that changes
what a repository needs) and from a "share this with the team" offer when someone overrules a setting locally.

**The fixed form.** The validator checks the fields. A project or repository page that does not fit shows in
Health, and preflight refuses to act on it and says which page and why.

### The project folder

```
<data>/workspaces/<project>/
  repos/<repo>/                 Shellie's clone
  tasks/<task>/
    task.md
    <repo>/                     a worktree, made when the task first changes that repository
```

- `<data>` is Shellie's data folder. Folder names are short slugs; git gets its long-paths setting on Windows.
- Shellie clones every repository of the project into `repos/` and keeps them fetched.
- A repository a person points at their own folder has no clone in `repos/`; Shellie reads and fetches that
  folder. Its task worktrees still go under `tasks/`.
- A repository an existing user already added is such an own folder. Nothing moves.
- Agents may not write in `repos/` or in a person's own folder: the agents' permission rules deny it.

### Joining and preflight

Joining a brain (a link or an address, as today) reads the project page and:

1. creates the tracker connection and asks only for the sign-in;
2. clones the repositories that are missing;
3. offers the bots the project expects.

**Preflight** runs after a join, from Settings, before a task starts and before a bot run. One line per check,
each with a fix button or a plain instruction:

- the project and repository pages fit the form;
- each sign-in the project names is present and works;
- each repository can be reached and is cloned (or its own folder is there and has that remote);
- each repository's `needs` hold on this computer;
- each local file a repository's `copy` asks for is chosen on this computer (see below);
- an agent is installed and signed in;
- the expected bots can run here.

Before a task or a bot run only the checks for the repositories involved run, and only cheap ones; a failing
setup or tool check flags the repository's page as well as the computer.

**`copy` without a checkout.** `copy` takes files git does not carry (`.env`) from the person's checkout. A
Shellie-owned clone has none. Each computer therefore keeps, outside the brain, the files a repository's `copy`
names; preflight asks for a missing one ("api needs a `.env`: choose the file") and Shellie stores it in the
project folder, never in the brain.

### Tasks

- A new task starts from a work item, not from a repository. Its folder is `tasks/<task>/`, and the agent starts
  there.
- The task begins with a worktree for the repository the work item clearly belongs to, when there is one (a
  GitHub issue's own repository; an Azure DevOps item whose project has one `work` repository). Otherwise with
  none.
- The agent's brief lists the project's repositories with role, a line on what each is for, their relations, and
  where to read them (`repos/<repo>` at the default branch).
- **`shellie use <repo>`** makes a worktree and branch for that repository in the task folder, runs its setup,
  and prints the path. A `reference` or `sample` repository is refused with a sentence. In the app a person can
  do the same with a button. The detection of edits in other repositories stays as a safety net.
- The task records, per repository, the commit it read.
- Terminals and dev servers (`run`) are listed per repository in the task.
- Finish handles each changed repository: one pull request per repository, each naming the others and the work
  item.
- Tasks that exist when this ships finish the old way.

### `.shellie.yml` into the brain

- For each repository with a `.shellie.yml`, Shellie proposes its settings for the repository's page. After the
  accept, Shellie no longer reads the file and says it can be deleted from the repository.
- Settings › repository edits the page (shared) and, as today, a local overrule that wins on this computer.
- A project without a brain has only each computer's own settings.

### Settled after the builder check (Claude's calls unless marked)

- **How the form is checked.** `ontology/shellie-project.yaml` is an ordinary managed module, for display, the
  sentence view and the agents. The fixed form itself (tracker, sign-ins, needs, addresses) is checked by Shellie's
  own schema, not by new field types in the ontology language. Names are camelCase so the sentence view can read
  them.
- **`needs` is a declaration, never a command**: a tool name and a version range, checked by Shellie's own code
  for the tools it knows; an unknown tool is shown as "check this yourself".
- **Names.** (Changed as built: see "Names as built".) The module file is `shellie-project.yaml` and its kinds are `project` and `repository`. A brain's own
  module that already uses one of those names, or a relation name of the module, gets a Health finding naming the
  clash; Shellie's module wins and nothing of the brain's is renamed by itself.
- **Components stay.** (Changed as built: the relation is `livesInRepository`.) Core's `component` pages describe parts of the system; a repository page describes a git
  repository. They sit beside each other, and `livesIn` links a component (or any page) to its repositories.
- **Identity.** (Changed as built: the page's name comes from the whole path of the identity, not from the remote's last part.) A local repository is matched to its page by its remote address, with https, ssh and Azure DevOps
  `_git` forms treated as one. The page's name comes from the remote. The same repository may be in two projects
  (a clone each). An own folder whose remote differs (a fork) is flagged in preflight and the person confirms.
- **Who proposes.** Any member's computer proposes pages for what the brain lacks (a repository it has and the
  brain has no page for). Proposals are per page. Two computers proposing the same repository merge like any
  shared-brain clash on a page. Anyone may accept, as with ontology proposals today.
- **The tracker field** is written from the connection and is not edited by hand in step 1. A brain record and a
  project page that disagree give a Health finding.
- **Joining a brain kept in an Azure DevOps repository** needs that sign-in before the page can be read. Step 2's
  flow is then: sign in first (the join link names the organization), then read the page. The field is needed
  either way.
- **`livesIn` in step 1.** (Changed as built: the relation is `livesInRepository`.) The relation exists and `related.ts` uses it when present. No tagging pass adds it to
  existing pages; new captures and the Brain keeper do.
- **Settings in step 1.** (Changed as built: role, line, needs and relations are edited in the Project view of the brain, which Settings opens.) Settings shows the project and its repositories read-only, with "Open the page". Role, the line
  on what a repository is for, and relations are edited on the page or in the accept screen.
- **Roles in the first proposal.** A repository the person added is proposed as `work`; one Shellie discovered is
  proposed without a role and the accept screen asks. No agent runs by itself in step 1. "Work out how these
  repositories relate" is a button that starts an agent pass on request, with what it reads and costs.
- **Archived brains** are ignored.
- **Who may change what runs on everyone's computer (owner, 2026-12-20: "Accept suggestion").**
  - Agents never change a project or repository page directly: they propose, and a person accepts. The brain
    template's deny rules cover these pages as they cover `ontology/core.yaml`. (As built: by path and by a check
    after every run, which looks at the page's `type:`; dreams' and bots' proposals refuse them too.)
  - Each computer asks once when a repository's commands (`setup`, `run`) change, showing the old and the new;
    until the person says yes, the old ones are used.
  - A factory worker runs only commands a named person approved.
  - Step 1 fixes the page form and the deny rules for this; the asking itself comes with the step that first
    runs commands from the brain (step 4), and the factory rule with the factory.

## Steps

Each is its own plan and pull request, released on its own.

1. **The project in the brain.** The module, the two page types, the validator, the proposal from an existing
   project, the pages shown in the brain and in Settings. Nothing moves on disk; nothing acts on the pages yet
   except display and Health.
2. **Join and preflight.** Join sets up the connection, clones and bots. The project folder with `repos/`. The
   preflight screen and its checks, `needs` included.
3. **Task folders.** Tasks from a work item, `tasks/<task>/`, `shellie use`, the brief, per-repository
   terminals, Finish per repository.
4. **`.shellie.yml` into the brain.** The move, the shared settings, the local `copy` files.

Steps 2 to 4 each get a short design of their own when their turn comes, because the earlier step will teach
details.

## Checking it

- Unit tests per part; the module's round trip through the sentence view.
- Step 1 in the app on a brain of a real project with three repositories (one reference).
- Step 2 on a fresh data folder: join by link, sign in, watch the clones and preflight; on Windows too.
- Step 3 with a stand-in agent that calls `shellie use` for a second repository, and a Finish with two pull
  requests, on Azure DevOps and on the GitHub twin.

## Left to the builder

- Field names and the YAML shape of `shellie-project.yaml`; how `needs` checks are written and run.
- The folder slugs and how name clashes are solved.
- How `shellie use` reaches the running app from a task's terminal, and what it does when the app is closed.
- Wording, following the app's plain style.

## Claude's calls (not the owner's)

- Facts as front matter fields, text below.
- Roles `work`, `reference`, `sample`; the four built-in relations.
- A task starts with the work item's own repository when that is clear, else with none.
- Local `copy` files kept per computer in the project folder.
- A project without a brain keeps working with per-computer settings only.
- Before a task or bot run only cheap checks run.
- Existing tasks finish the old way.

## Names as built

Step 1 changed these names after the design was approved. The code and the pages use the new ones.

| In the design | As built | Why |
|---|---|---|
| Kinds `project`, `repository` | `shellieProject`, `shellieRepository` | A brain may have its own `project` kind. Shellie's pages say `type: shellieProject` or `type: shellieRepository`. The screens say Project and Repository. |
| Relations `calls`, `dependsOn`, `usesAsReference`, `showsHowToUse`, `livesIn` | `callsRepository`, `dependsOnRepository`, `usesRepositoryAsReference`, `showsHowToUseRepository`, `livesInRepository` | Existing pages and own modules use the short names. |
| Pages `project.md`, `repo-<name>.md` | `wiki/shellie-project.md`, `wiki/shellie-repo-<owner>-<name>.md` | A brain's own `project.md` and `repo-*.md` stay editable. The name is the slug of the identity's whole path, so two repositories of one name never share a page. |
| Module `ontology/shellie-project.yaml` | Same file and module name, `shellie-project` | An own module of the brain already at that path is moved to `ontology/brain.yaml`. |

The kinds are known by `type:` only, never by file name. Relations in a page are stored as page paths.

## What step 1 left for step 2

From the reviews and reports of step 1. Nothing here blocks step 2.

- Nothing acts on the pages. Step 2 is the first that reads the tracker, sign-ins, bots and `needs`. It must handle a page that does not fit its form by showing which page and why, as Health does. **Step 2a did: the join reads the tracker and repositories from the page, shows a page that does not fit with its problems, and fetches. Sign-ins, bots and `needs` are not acted on yet (2b).**
- The relations pass has never run with a real agent. Before step 2 builds on its output, run it once on a brain of a real project with Claude Code and with OpenCode, on macOS and on Windows. Check that the edit denial on the repositories holds, and OpenCode's glob with Windows paths. **Not done in 2a.**
- The after-run check covers jobs only. The brain terminal has none. Step 2 starts clones and runs commands, so decide whether an agent in the brain terminal may touch these pages. **Not done in 2a.**
- An older Shellie on a version 20 brain counts the new kinds as the brain's own and may start a back-fill. Step 2 should say what version a computer needs before it joins. **Step 2a did part: a brain with skills older than version 20 joins as before and the screen says why. The version a computer needs is not stated yet.**
- Opening a brain reads every remote, and Settings reads again. Step 2 reads the same remotes for clones and preflight, so keep these reads in one cache keyed by folder, before Windows runs it on every open. **Not done in 2a. The fetch queue reads the remotes again at every ask.**
- An Azure DevOps token in the old 52-character form is not recognised in an address. Preflight must not echo an address that it did not clean. **Step 2a did: a fetch refuses an address with a token, a password or a user name, and never puts the sign-in in the address.**
- "Leave out" lives on one computer. Decide whether join should ask a new colleague about the repositories the others left out. **Step 2a did: the join shows every repository ticked and lets the person untick; the list moved to main and is shared with the Project view. What other colleagues left out is not shown.**
- The project card is read only, so sign-ins and bots are edited on the page. Join needs them to be right: decide where they are edited. **Not done in 2a (2b).**
- An unsaved edit is lost when the person leaves the brain screen. Preflight fixes that send a person to the Project view make this more likely. **Not done in 2a.**
- The view at 960 × 600 was never looked at. **Not done in 2a: the join screen and fetch cards were not looked at either.**
- The `.shellie.yml` settings (`base`, `branch`, `copy`, `copyAgentConfig`, `setup`, `run`, `apm`, `reviewCollapse`) are not in the repository facts yet. The page writer keeps keys it does not know, so step 4 can add them. **Not done in 2a (step 4). The removal question reads the `copy:` sources of `.shellie.yml` to name ignored files.**
- Roles in the first proposal need the accept screen to ask for a repository Shellie found. Step 2's clones are such repositories. **Not done in 2a. A repository found by Shellie keeps no role, as before.**

## What step 2a left for 2b and step 3

From the reviews and reports of step 2a (change note `docs/changes/2026-12-21-project-join.md`).

- Step 2b: the per-project computer check, tool versions and ranges, the check before a task, and editing sign-ins and bots in the Project view. A fetch that used the remote's default branch because the page's was missing should be flagged there. **Step 2b did all of it except the default-branch flag.**
- Step 3 (task folders): a task's worktree sits beside a fetched repository (`repos/<repo>.worktrees/`). Decide where task folders go, and keep agents out of the clones.
- After a keep, the old folder can come back as a second record when an agent works in it. Step 3 should settle which folder a task uses.
- A finished task's pending worktree clean-up still points at the old folder after a keep.
- Reading remotes: each fetch request reads every remote of the project first. The cache keyed by folder that step 1 asked for is still not built.
- Shellie's no-prompt ssh setting overrides the person's own ssh command during a fetch. Decide whether a fetch may use the person's agent on Windows.
- A closed window or a quit leaves a waiting clone until the next start. A quit between saving the connection and recording the brain leaves the connection.
- A connection made through the GitHub sign-in is labelled as made with a token.
- The Teams-folder join still needs the project connected first.
- Nothing was tried on Windows beyond CI: long paths, removing a folder in use, ssh agents.
- The join screen and the fetch cards were not looked at at 960 × 600, light and dark.
- `join.ts` is about 960 lines. Its project part can move to `share/joinProject.ts`.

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
