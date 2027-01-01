# The brain is the project, release A: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On GitHub, whatever a person picks first (a brain's link, or any repository of a project), they end in one project; a new project starts with one or several equal repositories, along the drawn path.

**Architecture:** Sameness moves from `github.repository` to the brain: an id in `origin.json` and in the brain's record, and the repositories its pages list. Main reads those pages from GitHub before anything is saved (`addProject:brains`). Add project becomes a page of steps (start, choose, set up, ready) with a map drawn from real state; joining over an own brain archives that one.

**Tech Stack:** TypeScript, Electron, React, zod, Vitest. Checks: `npx vitest run <file>`, `npm run typecheck`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2027-01-01-the-brain-is-the-project-design.md`; screens: https://claude.ai/artifact/MgZgiXicgRVoTN8MRS6SYA. Releases B (the teammate, Invite) and C (Azure DevOps) get their own plans.

## Global Constraints

- It fails when "a team gets a second brain without being told of the first, anything a repository or a brain brings runs before a yes, or a project that works today changes."
- "One repository, alone, stays as quick as in v1.254.0."
- "Sharing is offered, never done by itself." "Nothing of the own brain is sent to the team."
- "All repositories of one project are of one owner."
- "`github.repository` stays in the files as the repository the project began with, and new projects write it too."
- Every new stored field is optional and absent on older records. No token goes to the window, a log or telemetry.
- Words follow `docs/words.md` ("repository", never "repo", on screen). Comments short. Telemetry has no names.
- Every row of the design's table "Every moment" that is not of release B is built with the words on the canvas, and has a test. A screen has at most one primary button.
- Only tokens of `tokens.css` and the "Syntax" colours of `assets/ART.md`; 960 × 600 and up, light and dark.

## Choices made in this plan

- The brain's id is in `origin.json` and the brain's record, **not** also in the project page: whoever reads that page has `origin.json` beside it, and one place cannot disagree with itself.
- A shared brain from before keeps having no id. Nobody's computer writes one by itself.
- "See how a task goes" is one page of three pictures, drawn with the tiles of Task 7; no sample project.
- The one commands card is built here for Add project. After a join it comes with release B, which rebuilds that page.

## Review Focus

1. GitHub's limit is hit, or one brain of several cannot be read: the page says so, offers Try again, and never claims there is no brain.
2. The app quits between "project added" and "brain made", with three repositories picked: all three come into the brain, with their roles.
3. A join that replaces an own brain fails half way: the own brain is live again, or never stopped being so, and the project keeps its name.
4. One of three downloads fails: the other two are usable, its line has Try again, and Open project works.
5. An owner-wide or board project from before v1.254.0: opens, downloads, joins and links as it does today.

## Files

| File | Responsibility |
| --- | --- |
| `src/main/brain/share/projectMatch.ts` | Sameness by id, by the repositories worked on, else as today |
| `src/main/trackers/github/brainPages.ts` (new) | A shared brain's repositories, read through GitHub's API |
| `src/main/projects/projectRepositories.ts` (new) | Which repositories a project here has (pages, else this computer) |
| `src/main/projects/addProject.ts` | `brains`, adding several, adding to a project |
| `src/main/brain/project/ownPages.ts` | First pages for several repositories |
| `src/main/brain/share/join.ts`, `src/main/projects/connectionFromProject.ts` | Join on the project that has one of its repositories; replace an own brain |
| `src/renderer/components/projectMap/symbols.tsx`, `ProjectMap.tsx` (new) | The flat tiles, the map, the two pictures |
| `src/renderer/components/addProject/StartChoice.tsx`, `ChooseRepositories.tsx`, `TeamHasIt.tsx`, `SetUpProject.tsx`, `ProjectMade.tsx`, `SetUpPage.tsx` (new) | One per screen, and the frame with steps and map |
| `src/renderer/components/addProject/CommandsCard.tsx` | One card, a line per repository |

`AddRepository.tsx` and `AddSteps.tsx` go when their last use does (Task 9).

---

### Task 1: A brain has an id, and sameness looks at the brain

**Files:** Modify `src/shared/brainShare.ts` (`OriginSchema`), `src/shared/brain.ts` (`BrainSchema`), `src/main/brain/brainHandlers.ts` (`brain:create`), `share/share.ts`, `share/folder/shareFolder.ts`, `share/join.ts` (`joinAs` keeps the origin's id), `share/projectMatch.ts`. Create `src/main/projects/projectRepositories.ts`. Tests beside each.

**Produces:**
- `Origin.projectId?: string`, `Brain.projectId?: string` (both `.optional().catch(undefined)`).
- `type ProjectSide = { organizationUrl: string; project: string; github?: GithubConnection; projectId?: string; repositories?: readonly string[] }`
- `matchProject(origin, side: ProjectSide, works?: readonly string[] | null): 'same' | 'maybe' | 'no'`. `works`: identities the shared brain works on; null or absent: not read.
- `repositoriesOf(d: { pages: (connectionId: string) => Promise<ShelliePages | null>; repos: () => Repo[]; remoteUrl: RemoteUrl }, c: Connection): Promise<string[]>`: identities of role-work pages, plus `github.repository`; without a brain, of the repositories linked here.

- [ ] **Test** `projectMatch.test.ts`, GitHub, one owner:

```ts
expect(matchProject({ ...o, projectId: 'a' }, { ...c, projectId: 'a', project: 'Other' })).toBe('same');
expect(matchProject({ ...o, projectId: 'a' }, { ...c, projectId: 'b' }, [WEB])).toBe('no');
// no id on one side: a repository both have decides, whatever github.repository says
expect(matchProject({ ...o, repository: 'api' }, { ...c, github: made('web'), repositories: [WEB] }, [API, WEB])).toBe('same');
expect(matchProject({ ...o, repository: 'api' }, { ...c, github: made('web'), repositories: [WEB] }, [API])).toBe('no');
```
  Every existing case stays green unchanged (no `works`, no ids).
- [ ] **Test**: `brain:create` gives the record an id; sharing writes the same id in `origin.json`; sharing a record without one makes one and keeps it; a join keeps the origin's; an `origin.json` without one joins as before.
- [ ] **Test** `projectRepositories.test.ts`: reference and sample pages are left out; a brain whose pages cannot be read counts as no brain.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 2: What a shared brain works on, before anything is saved

**Files:** Create `src/main/trackers/github/brainPages.ts`. Modify `src/main/github/connectProbe.ts` (`choiceOf`, and a `brains(owner, ownerKind)` beside `repositories`), `src/shared/addProject.ts`, `src/shared/ipc.ts`, `src/main/projects/addProject.ts`, `src/main/brain/share/join.ts` (`discoverOnGithub` uses it in place of `knowsRepository`). Tests beside each.

**Produces:**
- `RepositoryChoice.brain: boolean` (topic `shellie-brain`).
- `type TeamBrain = { repository: string; name: string; project: string; joinLink: string; repositories: { identity: string; name: string; role: RepositoryRole }[] }`
- `readBrain(client, owner, repo): Promise<TeamBrain | null>`: `origin.json`, then `GET /repos/{o}/{r}/git/trees/HEAD:wiki`, then each `shellie-repo-*.md`, three at a time. Null: no brain. Throws when it could not be read for now.
- `'addProject:brains'(auth, owner, ownerKind, fresh?) → { brains: TeamBrain[]; unread: number }`, kept per account and owner for five minutes; an answer with `unread > 0` is not kept.

- [ ] **Test** `brainPages.test.ts` with a fake client: two work pages and one reference give those roles; a page that does not fit its form is left out; no `wiki` folder gives an empty list; a 404 on `origin.json` gives null; a 500, a rate limit and a truncated tree throw.
- [ ] **Test** `addProject.test.ts`: one of two brains fails → `{ brains: [one], unread: 1 }`, and the next ask reads again; with none failed the second ask makes no request.
- [ ] **Test** `join.test.ts`: a project here made from `web` is offered the brain whose `origin.json` says `api` and whose pages work on `web`; not one that only looks `web` up.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 3: A project starts with several repositories

**Files:** Modify `src/shared/types.ts` (`GithubConnection.startsWith?: { name: string; role: RepositoryRole }[]`), `src/main/services/ConnectionStore.ts` (`githubOf` keeps it), `src/shared/ipc.ts`, `src/main/projects/addProject.ts`, `src/main/projects/projectHandlers.ts` (`ownRepository` → `ownRepositories`), `src/main/brain/project/ownPages.ts`, `src/main.ts`. Tests beside each.

**Produces:**
- `'addProject:add'({ auth, owner, title, repositories: { name; role; folder: string | null }[], board, workItemOnStart }) → { connection, repositories: { identity: string; name: string; state: 'downloading' | 'here' }[] }`. The first repository is `github.repository`.
- `ownRepositoryItems(c): FetchItem[]`; `ownPages` `repository(c)` → `repositories(c): Promise<{ name; address; defaultBranch; role }[]>`.

- [ ] **Test** `addProject.test.ts`: three repositories make one connection, one `fetch` call with three items that all have `asksFirst`, `startsWith` as picked; one that is already in a project, a folder of another repository, a second owner, a name another project of that owner has, an empty list and the same one twice are each refused with a sentence and **nothing saved**; a renamed one is saved under its present name; two presses make one project.
- [ ] **Test** `ownPages.test.ts`: three pages in one commit with their roles, all equal; GitHub out of reach writes none and waits, and `retry` then writes all three; a record with only `github.repository` writes that one as `work`, as today.
- [ ] **Test** `projectHandlers.test.ts`: Try again before the brain is made finds each of the three.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 4: A repository goes into a project that is there

**Files:** Modify `src/shared/ipc.ts`, `src/main/projects/addProject.ts`, `src/main/brain/project/ownPages.ts` (its page building is shared). Tests beside each.

**Produces:** `'addProject:into'({ connectionId, auth, repositories: { name; role; folder }[], everyone: boolean }) → { repositories: {identity; name; state}[]; note: string | null }`; `addPages(brain, connection, repositories): Promise<void>` in `ownPages.ts`, which writes only the pages that are missing.

- [ ] **Test**: with `everyone` the page is in the brain before the download ends; an identity that has a page keeps it untouched and is only fetched; without `everyone`, without a brain, or with one that is not `projectReady`, it is fetched and `note` says it is on this computer only; another owner's is refused; one in another project is refused by that project's name; when the page cannot be written nothing is fetched and the reason is given.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 5: A join lands on the project that has the repository, and may replace an own brain

**Files:** Modify `src/shared/brainShare.ts` (`JoinProject`, `JoinProjectChoice`), `src/main/projects/connectionFromProject.ts`, `src/main/brain/share/join.ts`, `src/main/services/ConnectionStore.ts` (`rename(id, project)`), `src/main/brain/brainHandlers.ts` (schema). Tests beside each.

**Produces:**
- `connectionForProject(d, facts, signIn, { dry?, having?: string[] })`: `having`, the connections that have a repository the brain works on, come before `isTrackerOf`; one is `there`, more are `several`.
- `JoinProject.ownBrain: { id: string; name: string; project: string; shared: boolean } | null`; `JoinProjectChoice.replaces?: string` (that id).
- A new connection for a page that names its repository is called `facts.name`.

- [ ] **Test** `join.test.ts`:
  - project `web` without a brain, a brain of `api` and `web`: joined on `web`'s connection, no second one made, its project now called as the page says;
  - the same with an own, unshared brain: the preview names it, a join without `replaces` is refused as today, with it the own brain is archived under the new project name, its files untouched, and no remote added to it;
  - an own brain that is **shared** is refused also with `replaces`: "This project already has a brain that is shared with others.";
  - a failure after the archive, and one before, leave the own brain live and the name as it was;
  - a second own project `api` stays as it is, and the preview names it (`JoinProject.alsoHere: string[]`).
- [ ] **Test** `brainHandlers.test.ts`: restoring the archived brain while another is live is refused: "This project has a brain already. Archive that one first."
- [ ] **Test** `LedgerService.test.ts` and `timeHandlers.test.ts`: a task's cost and hours before and after `rename` are in the same row.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 6: The repository a project began with decides nothing else

**Files:** Modify `src/main/services/azureRepos.ts` (`connectionForRemote`), `src/main/workspaces/WorkspaceDetector.ts`, `src/main/services/repoInspect.ts`, `src/main/projects/repoHandlers.ts`, `src/main/projects/projectTracker.ts`, `src/main/projects/addProject.ts` (`state`). Tests beside each.

**Consumes:** `repositoriesOf` (Task 1). **Produces:** `connectionForRemote(remoteUrl, connections, linkedRepos, worksOn: ReadonlyMap<string, readonly string[]>)`; `'addProject:state'` also answers for a repository that only a brain's page names.

- [ ] **Test** `azureRepos.test.ts`: linked to the one project whose brain works on it; to none when two do; else to the owner's only project that lists no repositories; a project that lists others does not take it. Azure DevOps cases unchanged.
- [ ] **Test**, same files: an owner-wide and a board project from before v1.254.0, without a brain, link, download and join as today.
- [ ] **Test** `projectTracker.test.ts`: Health finds no difference between a page that says `api` and a connection that began with `web`; `isTrackerOf` still tells two projects of one owner apart.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 7: The map and its tiles

**Files:** Create `src/renderer/components/projectMap/symbols.tsx`, `ProjectMap.tsx`, `ProjectMap.test.tsx`; `src/renderer/styles/projectMap.css`. Modify `assets/ART.md`.

**Produces:**
- `<Tile symbol="brain" | "work" | "read" | "person" on={boolean} />`, drawn on `#22262f` with edge `#3d4452`; off: grey with a dashed edge. `brain` is the drawing of `assets/bots/snail.svg`.
- `<ProjectMap name repositories={{ name; note; role; here: boolean }[]} />`; `<JoinPicture />`; `<NewPicture />`.
- Up to six around the brain, evenly; above six the sixth place says "and N more".

- [ ] **Test**: the `aria-label` says it in words ("Orders, with orders-api and orders-app. orders-app is not on this computer yet."); one, two, three, six and nine repositories each give the right tiles; no two tiles' boxes overlap; a name over 18 characters is cut with its full text in `<title>`.
- [ ] Run: fail. Implement, with the sizes of the canvas. Run, typecheck, commit.

### Task 8: Start, choose, and "your team has it"

**Files:** Create `SetUpPage.tsx` (steps at the top, content left, map right; the map goes below 860 px of room), `StartChoice.tsx`, `ChooseRepositories.tsx`, `TeamHasIt.tsx`, `FindTeam.tsx`, `Blocked.tsx`, `HowATaskGoes.tsx` with tests. Modify `src/main/github/connectProbe.ts` (it tells `appRestricted` and `sso` apart, with the check of `githubSignIn.ts`), `GithubSignInStep.tsx`. Modify `AddProjectScreen.tsx`, `RepositoryList.tsx`, `useAccounts.ts`, `src/renderer/store.ts` (`{ kind: 'add-project'; step?: 'choose' | 'find'; into?: string; from?: 'get-started'; returnTo? }`), `screens.css`.

**Consumes:** `addProject:brains`, `:add`, `:into`, `:state`; `ProjectMap`. **Produces:** `<StartChoice from? />`, used by Get started in Task 10.

- [ ] **Test** the moments of Choose: no primary button before a link is pasted, and Join is it after; the list says GitHub is slow after ten seconds and keeps what was typed; an account whose organization restricts apps (`appRestricted`) and one that needs single sign-on each get their own page with Check again, which reads the list anew; the team check's failure stands above the list; the line above Add project counts what will be downloaded (none for a folder that is there).
- [ ] **Test** `GithubSignInStep.test.tsx`: waiting shows only after the press; the page's address is there; a code that ran out offers a new one on the same page.
- [ ] **Test** `FindTeam.test.tsx`: the projects found, one of them primary when it is the only one; none found shows the message, Copy, and a link box that joins.
- [ ] **Test** `StartChoice.test.tsx`: a `shellie://join` link opens the join; a repository's address opens Choose with it looked up; anything else says "Paste the link a colleague sent you, or a repository's address."; "Sign in to find your team's projects" lists only brains, by project name.
- [ ] **Test** `ChooseRepositories.test.tsx`: one click and Add project make a project (the two presses of v1.254.0); ticking a second adds it to the map and the name stays; after one is ticked, other owners' rows are off with "A project's repositories are of one owner"; an off row in a project here says which, with Open; "Is this part of a project you have?" shows only projects of that owner and calls `into`; board, folder and on-start stay under More choices.
- [ ] **Test** recognition: a brain's row and a brain's link go to the join; `web` shows "In Webshop" and See, and ticking or pasting it shows `TeamHasIt` with Join first; two brains are both named; "Start a separate project anyway" goes on and is not asked again; one that only looks it up is named under the form and stops nothing; `unread > 0` says "Shellie could not look for a brain your team has" with Try again, and Add project still works; the answer coming after Add project was pressed adds nothing twice.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 9: Set up and ready

**Files:** Create `SetUpProject.tsx`, `ProjectMade.tsx` with tests. Modify `CommandsCard.tsx`. Delete `AddRepository.tsx`, `AddSteps.tsx` and move their still valid tests.

**Produces:** `<CommandsCard repositories={{ repoId; connectionId }[]} brainId onSettled />`.

- [ ] **Test** `CommandsCard.test.tsx`: two repositories, two lines, one "Yes, use these" that accepts exactly what was shown for each; one whose commands changed meanwhile is refused and shown anew while the other is accepted; a repository that arrives later adds its line and was **not** accepted by an earlier press; packages and run commands are shown as before; Change opens that repository's settings.
- [ ] **Test** `SetUpProject.test.tsx`: a line per download with its percentage and Try again; Open project works as soon as the brain is there or failed; the commands card comes first; the team's brain is not offered after "anyway"; leaving and coming back finds the real state.
- [ ] **Test** "Go to your first task" is there, and primary, once one repository is here and its questions are answered or put off with Not now; before that the page has Look around first. `fetchRepository.test.ts`: git's progress line gives the megabytes received (`FetchState` gets `megabytes?: number`).
- [ ] **Test** reopening the app before Ready opens Set up with the real state (`settings.onboarding.settingUp?: string`, the connection's id, gone at Ready or Look around first).
- [ ] **Test** `ProjectMade.test.tsx`: three open issues, the first one primary, those with a size or a "good first issue" label first; the sentence says what Start does and names the agent and the board move only when they apply; no issues gives the own task with the repository chosen there; issues that could not be read say so with Try again, and the own task is there too; "Share with your team" opens the Share guide and nothing is shared before it; reference-only projects do not offer a task.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 10: A new install begins with the question

**Files:** Modify `GetStartedScreen.tsx`, `src/renderer/onboardingState.ts`, `SetUpProject.tsx`, `ComputerScreen.tsx` (its `agentsCheckedPatch` save moves to a shared helper); create `src/renderer/components/addProject/ComputerLines.tsx`, `AgentLines.tsx`; modify `setup/IdentityForm.tsx`; tests beside each.

**Produces:** `<ComputerLines onBlocked={(git: boolean) => void} />`: only what `summarize(report)` says must be fixed, with the existing fix button of each (`SetupList`'s rows); nothing when all is there, and one calm line while it still checks.

- [ ] **Test** `GetStartedScreen.test.tsx`: with nothing connected the page shows the welcome line and `StartChoice`, and no "This computer" card; the setup check starts when the page opens; "No, it's new" opens Choose with `from: 'get-started'`; someone half way in today's steps (a connection, a repository or a brain) still sees them; Skip for now stays.
- [ ] **Test** `ComputerLines.test.tsx`: nothing missing shows no row; missing Git is the first row and holds the downloads back with its reason; a missing agent does not hold them back; after a fix the row goes and the downloads start without another press; a check that failed says so with Check again.
- [ ] **Test** `AgentLines.test.tsx`: none chosen unless one is found, and Install is off until then; installing, sign-in, failed and done each show; Decide later leaves the row; an install refused by the system shows the message for IT with Check again.
- [ ] **Test** `IdentityForm.test.tsx`: name and email are filled in from the GitHub account (`<id>+<login>@users.noreply.github.com` when it shows no email), nothing is overwritten once typed, and an account that cannot be read leaves them empty.
- [ ] **Test** without Git no brain is made and no download starts; both start by themselves when Git is there.
- [ ] **Test** `onboardingState.test.ts`: the step "agents" counts as done once Set up was left, and the default tabs are ticked as the Computer page does; after Ready the next step is the first task; Azure DevOps from Choose goes to today's steps.
- [ ] Run: fail. Implement; the picture box that loads `get-started.jpg` goes. Run, typecheck, commit.

### Task 11: "Use your team's brain?"

**Files:** Create `src/renderer/components/brain/join/OwnBrain.tsx` with a test. Modify `JoinGit.tsx`, `JoinProject.tsx`.

- [ ] **Test**: shown before the join when `ownBrain` is there and not shared, with Stays, Changes and Put away in the words of the canvas; "Use the team's brain" sends `replaces`; "Keep my own" leaves everything; a second own project in `alsoHere` is named with what happens to it (nothing); a shared own brain shows the sentence of Task 5 and no button to replace.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 12: Add a repository from the list

**Files:** Modify `AddProjectScreen.tsx` (`into`), and the openers: `ReposBand.tsx`, `BrainProject.tsx`, `SprintScreen.tsx`, `WorkItemPicker.tsx`, `FirstTaskScreen.tsx`, `ProjectComputerFix.tsx`; tests beside each.

- [ ] **Test**: for a GitHub project "Add repository" opens the list of its owner with the title "Add to Webshop"; "Use a folder I already have" opens today's page; "Only on this computer" is under More choices; an Azure DevOps project, and Settings › Repositories without a project, open today's page.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 13: One clear place to add a project

**Files:** Modify `TaskNav.tsx` (`ProjectTile`), `commands/global.ts`, `HomeScreen.tsx`, `ProjectScreen.tsx`, `BotsLoading.tsx`; tests beside each. `track('project.addOpened', { from })` with `switcher | nav | palette | settings | home | bots`, in `docs/telemetry.md`.

- [ ] **Test** `TaskNav.test.tsx`: one project shows the tile with its menu; the menu ends in "Add project" after a separator, reached with the arrow keys and End, and it is no radio item; no project shows "Add your first project"; the rail shows a + with that name; the next-project key still does nothing with one project.
- [ ] **Test** `global.test.ts`: "Add project" is in Go to or run, with and without a project, and is found by "repository" and "connect".
- [ ] **Test** `HomeScreen.test.tsx`, `ProjectScreen.test.tsx`: without a project each shows `StartChoice`; My work still shows its tasks (someone who works without a project); with one it is gone.
- [ ] Run: fail. Implement. Run, typecheck, commit.

### Task 14: The real thing, and the notes

**Files:** Create `docs/changes/2027-01-01-the-brain-is-the-project.md`. Modify `docs/words.md` (project: "one tracker project, or one or several GitHub repositories of one owner, with its brain and bots"), `docs/telemetry.md`.

- [ ] Whole suite, typecheck, lint.
- [ ] Two copies of the app with their own data folders on the GitHub test account, with new private test repositories: one makes a project of two and shares it, the other starts from the **second** repository and ends in the same project. A brain's link pasted. A project made by v1.254.0 opened, shared and joined. An own project with a task, hours and cost joins, keeps them, and its old brain is restored after the other is archived. One download broken on purpose.
- [ ] A fresh data folder from the first start to the first task, with the clicks counted; once more with Git hidden from the PATH, once without an agent, and once on a slowed line. A fresh reader then walks the real app as the three people of the design.
- [ ] Every screen at 960 × 600 and 1440 × 900, light and dark, beside the canvas.
- [ ] The change note: what it does, what was verified, known gaps (not run on Windows by hand; release B and C).
- [ ] Commit. Whole-branch review by a fresh reviewer, one fix pass, pull request, merge when CI is green, confirm the release.
