# Add a project, release A: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From "Add project" to the project's Home by picking one GitHub repository and pressing one button; Settings › Projects as a plain list with Fix sign-in and a token guide.

**Architecture:** A GitHub connection gets an optional `repository`. Main lists repositories for every stored sign-in, saves the project and queues the download; the brain's repository page is written as soon as the brain exists, so progress, Try again, Home and Needs you work as after a join. A repository added this way carries `asksFirst`, which makes the one command gate (`commandsFor`) run nothing before a yes.

**Tech Stack:** TypeScript, Electron, React, zod, Vitest. Checks: `npx vitest run <file>`, `npm run typecheck`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-12-31-add-project-design.md`. Release B (Azure DevOps on the page, Get started) gets its own plan.

## Global Constraints

- "Existing projects keep working": every new field is optional and absent on records made before.
- "No token is sent to the window." A token is never shown back, logged or put in an error or telemetry.
- "Nothing a repository brings runs before a person said yes, `npm ci` included", for repositories added on this page.
- "A sign-in that works is never replaced."
- Words follow `docs/words.md`: "repository", never "repo", on screen. Telemetry has no repository or owner names.
- Works at 960 × 600, light and dark. Comments short. One change note in `docs/changes/`.

## Review Focus

1. Add project pressed twice, or two windows of the same ask: one project, one download.
2. One of several accounts is slow or rejected: the other accounts' repositories show at once.
3. A renamed or transferred repository behind a pasted link: GitHub's own answer (its present owner and name) is what is saved.
4. The app quits between "project added" and "brain made": the project is there, and Home offers the brain; the page written then still names the repository.
5. A person with hundreds of repositories: the search narrows by name and owner, and the list says when it is cut short.

## Files

| File | Responsibility |
| --- | --- |
| `src/shared/types.ts` | `github.repository`, `Repo.asksFirst` |
| `src/shared/addProject.ts` (new) | Types of the page's calls; `parseProjectLink` |
| `src/main/projects/addProject.ts` (new) | Lists choices, adds the project, puts its repository in the brain |
| `src/main/github/connectProbe.ts` | `repositories()`, `repository(owner, name)` |
| `src/main/trackers/fixSignIn.ts` (new) | One new sign-in for the rejected projects of an account |
| `src/main/trackers/tokenCheck.ts` (new) | What a token can do, line by line |
| `src/main/services/commandsFor.ts` | `asksFirst` in the gate |
| `src/renderer/screens/AddProjectScreen.tsx` (new) | The page |
| `src/renderer/components/connect/TokenGuide.tsx` (new) | The guide and its Check |
| `src/renderer/components/ConnectionsSection.tsx` | The list, with Fix sign-in |

---

### Task 1: A project remembers its repository

**Files:** Modify `src/shared/types.ts`, `src/main/services/ConnectionStore.ts`, `src/main/trackers/connectionHandlers.ts` (`github:connect:save`), `src/main/services/repoInspect.ts`, `src/main/services/azureRepos.ts:80-95`, `src/main/services/gitAuth.ts:141`, `src/main/telemetry/helpers.ts:319`; tests beside each.

**Produces:** `GithubConnection.repository?: string`; `sameGithubProject(a: GithubConnection, b: GithubConnection): boolean` in `src/shared/trackers.ts`.

- [ ] **Test** in `src/shared/trackers.test.ts`: two of one owner are the same project when both name the same repository (any casing), or neither names one and the board number is equal; one with and one without a repository are never the same.
- [ ] **Test** in `ConnectionStore.test.ts`: `kwito` and `droog` of one owner both save, named after their repository; a second `kwito` is refused with "This project is already connected."; two *existing* records that look the same can each still be saved by id (a token update).
- [ ] **Test** in `repoInspect.test.ts`: with projects `kwito` and `droog` of one owner, a remote `owner/kwito` gives `connectionId` of `kwito` and no candidates; a remote `owner/other` gives both as candidates.
- [ ] Run them: they fail. Implement. The project's name is `input.project` when a repository is named, else board title, else owner as now. `github:connect:save` keeps the stored `repository` when a board or token changes. Telemetry's scrub list gets the repository name.
- [ ] Run the tests, typecheck, commit.

### Task 2: Brains and joins keep two projects of one owner apart

**Files:** Modify `src/shared/projectPages.ts`, `src/shared/brainShare.ts` (`OriginSchema`), `src/main/projects/projectTracker.ts`, `src/main/projects/connectionFromProject.ts`, `src/main/brain/project/{propose,accept}.ts`, `src/main/brain/share/{projectMatch,join,share}.ts`, `src/main/brain/share/folder/{layout,teams,joinFromFolder}.ts`; tests beside each.

**Consumes:** `GithubConnection.repository`.
**Produces:** GitHub `ProjectFacts['tracker']` gets `repository?: string`; `Origin.repository?: string`; the folder marker gets `repository?: string`.

- [ ] **Test** page round trip: `tracker.repository: kwito` reads and writes; a page without it reads as before and writes no such key.
- [ ] **Test** `isTrackerOf`: page `kwito` fits only connection `kwito`; a page without a repository fits any of its owner, as today; `trackerSentence` gives `owner/kwito on GitHub`.
- [ ] **Test** `matchProject`: both name one: `same` or `no`; origin without, connection with: `maybe`, also when the names are equal; neither: as today.
- [ ] **Test** `discoverCustomerBrains`: for connection `kwito`, a `maybe` brain is offered only when one of its `brain/pages/repository-*.md` pages has the address `github.com/owner/kwito`; one that cannot be read is not offered.
- [ ] **Test** `connectionForProject`: a page naming `kwito` makes a connection with `repository: 'kwito'` when none fits; several fitting an old page gives `several`.
- [ ] **Test** `connectionNamed`: a marker with a repository finds that connection; without one and two that fit, null (the join then asks).
- [ ] Run: fail. Implement; run; commit.

### Task 3: List a sign-in's repositories and read a pasted link

**Files:** Create `src/shared/addProject.ts` + test; modify `src/main/github/connectProbe.ts` + test.

**Produces:**
```ts
export type RepositoryChoice = {
  owner: string; ownerKind: 'organization' | 'user'; name: string;
  private: boolean; address: string; defaultBranch: string; empty: boolean; issues: boolean;
  pushedAt: string | null;
};
export type ProjectLink =
  | { kind: 'github'; owner: string; name: string }
  | { kind: 'azure-devops'; organizationUrl: string; project: string | null; repository: string | null };
export function parseProjectLink(text: string): ProjectLink | 'other' | null; // null: not a link, a search
// ConnectProbe:
repositories(): Promise<{ repositories: RepositoryChoice[]; more: boolean }>;
repository(owner: string, name: string): Promise<RepositoryChoice>;
```

- [ ] **Test** `parseProjectLink`: `https://github.com/o/r`, with `.git`, `/issues/3`, `git@github.com:o/r.git`, `github.com/o/r`; `https://dev.azure.com/org/Web%20shop/_git/api`, `https://org.visualstudio.com/P`; gitlab gives `'other'`; `kwito` gives null; a link with a user or token in it never returns that part.
- [ ] **Test** `repositories()`: asks `/user/repos?affiliation=owner,collaborator,organization_member&sort=pushed`, leaves out archived ones, stops at 1000 with `more: true`; `size === 0` is `empty`; `has_issues: false` is `issues: false`.
- [ ] **Test** `repository()`: a moved repository gives GitHub's present owner and name; a 404 says "GitHub has no repository o/r, or this sign-in cannot see it."; an SSO refusal keeps its address.
- [ ] Run: fail. Implement; run; commit.

### Task 4: Nothing runs before a yes

**Files:** Modify `src/shared/types.ts` (`RepoObjectSchema`), `src/main/services/RepoRegistry.ts` (`addManaged(folder, connectionId, o?: { asksFirst?: boolean })`), `src/main/services/commandsFor.ts`, `src/main/projects/commandsReview.ts`, `src/shared/commandsReview.ts`, `src/renderer/home/useCommandNeeds.ts`; tests beside each.

**Produces:** `Repo.asksFirst?: true`; `CommandsForDeps.proposed?: (repo: Repo) => Promise<PageCommands>`, what Add repository would propose for the folder.

- [ ] **Test** `commandsFor` for a repository with `asksFirst` and nothing accepted: a lock file and no page: `setup` is `[]`, `run` `{}`, `apm` `false`, gate `never` with `next.setup` `['npm ci']`; a `.shellie.yml` with a command: the same with its command in `next`, and no accept is stored; a page whose commands equal the file: the same.
- [ ] **Test**: after accepting exactly that, those commands run; when the proposal later differs, the accepted ones run and the gate is `waiting`; the person's own override runs without a yes; a repository with no commands at all has no gate.
- [ ] **Test**: a repository without `asksFirst` gives what it gave before, in all of the file's existing tests.
- [ ] **Test** `acceptReviewed` without a page: accepts `gate.next` when it is what was shown.
- [ ] **Test** `useCommandNeeds`: such a repository is listed when its project has no brain too.
- [ ] Check with `grep -rn "\.setup\b" src/main` that no reader runs setup or run commands around `commandsFor`; one that does gets a test and goes through it.
- [ ] Run; commit.

### Task 5: Add the project

**Files:** Create `src/main/projects/addProject.ts` + test; modify `src/shared/ipc.ts`, the wiring of handlers (where `createConnectionHandlers` and `FetchQueue` are made), `src/main/projects/{FetchQueue,fetchRepository,projectHandlers}.ts`, `src/main/brain/brainHandlers.ts` (`brain:create`).

**Produces (ipc):**
```ts
'addProject:sources': { args: []; result: { connectionId: string; login: string | null; host: 'github' }[] };
'addProject:repositories': { args: [auth: GithubAuth]; result: { login: string; missingScopes: string[]; repositories: RepositoryChoice[]; more: boolean } };
'addProject:find': { args: [auth: GithubAuth, owner: string, name: string]; result: RepositoryChoice };
'addProject:state': { args: [owner: string, name: string]; result: { projectId: string | null; here: { repoId: string; folder: string } | null } };
'addProject:add': { args: [input: { auth: GithubAuth; owner: string; name: string; title: string; board: GithubBoard | null; folder: string | null; workItemOnStart: StartSettings }]; result: { connection: Connection; repository: 'downloading' | 'here' | 'empty' } };
```
`FetchItem.asksFirst?: boolean`, kept in the queue's file. `ownRepositoryItem(c: Connection): FetchItem | null`.

- [ ] **Test** `sources`: one per GitHub login (`userUniqueName`), a connection with status `ok` first; only a stored id leaves main.
- [ ] **Test** `add`: reads the repository from GitHub, saves the connection with `repository` and the title, queues one download with `asksFirst`; two calls at once save one project and the second is refused with "This project is already connected."
- [ ] **Test** `add`: a repository on this computer in no project is linked, not downloaded; in another project it is refused with that project's name; `folder` whose `origin` is another repository is refused with both addresses; an empty one is not queued.
- [ ] **Test** `project:fetch`: the project's own repository is fetched without a brain; any other identity is refused as now.
- [ ] **Test** `fetchRepository`: a clone without a commit ends `reason: 'empty'`, "<name> is empty. Push a first commit, then try again.", and leaves no folder.
- [ ] **Test** `brain:create` for a project with a repository: the brain has its project page and one repository page (role `work`, GitHub's default branch, no settings) in one commit; when GitHub cannot be reached the brain is still made and the page is written on the next start of the app or download, whichever is first; a joined brain gets nothing written.
- [ ] Run: fail. Implement; run; commit.

### Task 6: What a token can do, and Fix sign-in

**Files:** Create `src/main/trackers/{tokenCheck,fixSignIn}.ts` + tests; modify `src/shared/ipc.ts`, `connectionHandlers.ts`.

**Produces (ipc):**
```ts
type TokenLine = { permission: string; state: 'ok' | 'read-only-checked' | 'missing' | 'unknown'; say: string };
'token:check': { args: [input: { host: 'azure-devops'; organizationUrl: string; pat: string; project?: string } | { host: 'github'; pat: string; owner?: string }]; result: { user: string | null; lines: TokenLine[]; problem: string | null; ok: boolean } };
'connections:fixSignIn': { args: [connectionId: string, auth: GithubAuth, o?: { otherAccount?: boolean }]; result: { fixed: string[]; skipped: { name: string; why: string }[] } | { otherAccount: { was: string; now: string } } };
```

- [ ] **Test** `tokenCheck` for Azure DevOps: a read each of work items, code, projects and wiki; 401/403 on one gives `missing` with "Project and Team: Read is missing. Edit the token, tick it, save, then Check again."; Work Items and Code that read give "can read; writing is not checked"; Wiki missing does not make `ok` false; no network gives `unknown`, never `missing`.
- [ ] **Test** its `problem`: a web address or text with spaces is refused without a request; a 401 on the sign-in says "Azure DevOps does not accept this token. It may have expired or belong to another organization. An expired token cannot be renewed: make a new one."; `github_pat_` asks for a classic token.
- [ ] **Test** `fixSignIn`: repairs the asked project and the other `unauthorized` ones of the same organization or login; an `ok` one keeps its token; one the token cannot reach is in `skipped` and the others are still saved; another login answers `otherAccount` and saves nothing until told to, and then repairs only the asked project.
- [ ] Run: fail. Implement; run; commit.

### Task 7: The guide

**Files:** Create `src/renderer/components/connect/TokenGuide.tsx` + test + styles; use it in place of `AdoTokenField` (connect page, `JoinGit`, `JoinTeams` and `ProjectComputerFix` where they ask one) and under "or use a token" in `GithubSignInStep`.

**Produces:** `<TokenGuide host organizationUrl? owner? onToken={(pat) => void} first />`, which calls `onToken` only after a Check with `ok`, or by "Use it anyway" when lines are `unknown`.

- [ ] **Test**: Azure DevOps shows the spec's four steps, its table word for word, `Shellie` with Copy, and opens `<organization>/_usersSettings/tokens`; without an organization it asks for that first and the button is off.
- [ ] **Test**: GitHub shows the four scopes with what each is for, opens the prefilled page, and names "Generate token".
- [ ] **Test**: Check shows a line per permission; changing the text clears the lines; the field is `type="password"` and an error never holds the token; folded unless `first`.
- [ ] Run: fail. Implement; run; commit.

### Task 8: The page

**Files:** Create `src/renderer/screens/AddProjectScreen.tsx`, `src/renderer/components/addProject/{RepositoryList,AddSteps}.tsx` + tests + styles; modify `src/renderer/store.ts` (`{ kind: 'add-project'; returnTo?: Screen }`), the screen switch, telemetry's screen list, and the callers from Settings and Bots of `kind: 'connect'`.

**Consumes:** Tasks 3, 5, 7; `useTeamBrainSearch`, `CreateBrainForm`'s choice of agent (taken out as `defaultBrainAgent`), `project:fetchChanged`.

- [ ] **Test** list: each account's repositories show as they arrive; a failing account has its own line with Fix sign-in or Try again; search narrows by name and owner; "already a project" with Open; `more` says "Showing the 1000 last used. Paste a link for another."
- [ ] **Test** link: a pasted link picks at once; `'other'` says "Shellie works with GitHub and Azure DevOps."; an Azure DevOps link goes on to the connect page with its organization filled in; a repository no sign-in reaches asks for a sign-in there.
- [ ] **Test** add: one click picks, Name is the repository's; Add project shows *Project added*, *Brain made*, *Downloading kwito… 40%*; "Open project" works after the first two; it goes to Home when all is done; a second click does nothing.
- [ ] **Test** ends: a team's brain is asked about before one is made; a failed brain has Try again and Open project; a failed download has Try again; an empty repository and one that is here say so; issues switched off says "Issues are off for this repository on GitHub, so there are no work items yet."
- [ ] **Test** commands: when the download is in and commands wait, the card shows them with "Use this" (accepts, and writes them to the brain with `addToProject`) and "Change…" (the repository's settings).
- [ ] Run: fail. Implement; run; commit.

### Task 9: Settings › Projects

**Files:** Modify `ConnectionsSection.tsx`, `src/renderer/commands/settings.ts`, `ConnectionCategory.tsx`, `src/renderer/connectionStatus.ts`; delete what nothing uses any more (`UpdateTokenForm`; `ProviderPicker` stays for the connect page until release B).

- [ ] **Test**: no tracker cards; one row per project with name, account and state; "Sign-in rejected" with Fix sign-in and "Cannot be reached" with Try again; after a fix the row says "3 projects fixed" and names what was skipped; another account asks first.
- [ ] **Test**: no projects gives "No projects yet" and Add project; "You work without a project. Tasks start blank on a branch." when that was chosen, still with Add project.
- [ ] **Test**: Settings opened at a project's token (from a git sign-in failure) opens that row's Fix sign-in.
- [ ] Run: fail. Implement; run; commit.

### Task 10: See it work, and ship

- [ ] All checks: `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] Walk the app on a separate data folder with the GitHub test account, at 960 × 600 and larger, light and dark: every case of the spec's "How it is checked". Compare the guide's labels with both sites. Fix what is found, each with a test.
- [ ] Existing data: a copy of a `connections.json` without the new fields opens and saves unchanged.
- [ ] `docs/changes/2026-12-31-add-project.md` with what was not checked; `docs/words.md` ("project": one tracker project, or one GitHub repository); `docs/telemetry.md`; the old GitHub design's "once per owner" line points here.
- [ ] A fresh reviewer on the whole branch; fix what is real. Then the pull request, CI green, squash merge, and the release confirmed.
