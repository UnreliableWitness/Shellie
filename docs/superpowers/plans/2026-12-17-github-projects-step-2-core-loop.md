# GitHub projects, step 2: the core loop. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can connect a GitHub project (in Settings and in Get started), add its repositories, pick an issue, start a task, create a pull request that closes the issue, see its chips, finish, and have the AI cost recorded per repository.

**Architecture:** A `GitHubTracker` implements the three neutral parts (`items`, `pulls`, `repos`) over a small `GitHubClient` (REST and GraphQL over `fetch`). `sprints` is `null` for GitHub; `builds`, `marks`, `wiki` and the bot methods throw a plain "not yet" error, and the screens that need them say so. A connection gains a `github` block. Tokens come from the device flow (kept in main, never sent to the renderer) or a pasted classic token.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-github-projects-design.md` (sections "A GitHub connection", "Items and starting a task", "Pull requests", "Around the edges", "What step 1 left for step 2").

## Global Constraints

- Nothing changes for an Azure DevOps project. Tasks 1 to 3 are a refactor with no change in behaviour.
- github.com only. Classic tokens and OAuth tokens; a fine-grained token (`github_pat_` prefix) is refused by the probe with a sentence saying why.
- Device flow scopes, exactly: `repo project workflow`. The shared-brain sign-in keeps scope `repo` and its own store.
- A token never reaches the renderer except the one a person typed there. Never log a token.
- Identity: `organizationUrl` is `https://github.com/<owner>`; an item's place is its repository's name; `WorkItemRef.project` holds it; the id is the issue number.
- A pull request Shellie creates for an issue ends its description with `Closes <owner>/<repo>#<n>`.
- No `gh` command line at run time. All git and process work stays behind `Platform`.
- Errors a screen classifies are `TrackerError` (Task 1). A GitHub 401, and a 403 that carries the `x-github-sso` header, are `unauthorized`.
- GitHub limits: the pulse asks one GraphQL query for all tasks of a connection in a refresh, never one per task. Lists page at 100.
- Messages in the app's plain style: short sentences, no em-dashes, say what to do next.
- Formatter is oxfmt. Checks: `npm run typecheck`, `npm run lint`, focused `npx vitest run <paths>`. The change note goes in `docs/changes/`, never in `CLAUDE.md`.
- Real GitHub facts already checked (2026-12-17): the device flow is switched on for the OAuth App (`GITHUB_CLIENT_ID` in `src/shared/githubApp.ts`); `POST /repos/{o}/{r}/git/refs` creates `refs/shellie/...` and a second create answers 422. Test twin: `UnreliableWitness/shellie-test`, board number 3 (Status options Todo, In Progress, Done; iteration field Sprint).

## Review Focus

1. An organization with single sign-on: the token works for the user but a 403 with `x-github-sso` comes back for the organization. Expected: "Authorise this token for <owner>" with the link from the header, not "no access" and not "network". (Task 4, Task 9)
2. A board that holds draft items, pull requests, and issues of another owner: expected to be left out without an error. An issue of a repository not added to Shellie is listed and cannot be started. (Task 5)
3. An issue not on the board when a task starts with "move to In Progress": expected to be added to the board first, then moved. A board without a Status field: no move, no error. (Task 5)
4. Two GitHub connections with one owner (two boards): a repository links to the one the person picks, git gets that connection's token, and item keys do not collide. (Task 7, Task 8)
5. `mergeable` is `UNKNOWN` on the first read of a pull request: the chip keeps its last known conflict value and never says "no conflict" from an unknown. (Task 6)

---

## Pull request 1: the interface is ready for a second provider (Tasks 1 to 3)

### Task 1: `TrackerError`

**Files:**
- Create: `src/main/trackers/TrackerError.ts`, `src/main/trackers/TrackerError.test.ts`
- Modify: `src/main/services/AdoClient.ts` (`AdoError`), `src/main/ipc/handlers.ts` (`withConnection`), `src/main/pulse/TaskPulseService.ts` (`kindOf`), `src/main/setup/SetupCheck.ts` (`adoLine`), `src/main/trackers/azure/pulls.ts` (the not-found test)

**Interfaces:**
- Produces:
  ```ts
  export type TrackerErrorKind = 'unauthorized' | 'not-found' | 'unreachable' | 'conflict' | 'http';
  export class TrackerError extends Error {
    constructor(readonly kind: TrackerErrorKind, message: string, readonly status?: number);
  }
  ```
  `AdoError extends TrackerError` and keeps its own constructor `(kind, path, message, status?)` and `path`.

- [ ] Test first: `new AdoError('unauthorized', '/x', 'm', 401) instanceof TrackerError`; `kindOf(new TrackerError('unauthorized','m'))` is `'auth'`, `'not-found'` is `'not-found'`, anything else `'network'`; `withConnection` sets status `unauthorized` for a plain `TrackerError('unauthorized')` and `unreachable` for `TrackerError('unreachable')`; `SetupCheck` reads `refused` for it.
- [ ] Run, see them fail.
- [ ] Implement. The four classifying sites test `instanceof TrackerError`. Every other `instanceof AdoError` stays.
- [ ] Run the focused tests of `src/main/trackers`, `src/main/pulse`, `src/main/setup`, and the handlers tests that cover `withConnection`. Typecheck.
- [ ] Commit: `Tracker: a neutral error the screens classify`.

### Task 2: the pull request methods a task uses take neutral arguments

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/trackers/azure/pulls.ts` (+test), `src/main/trackers/AzureDevOpsTracker.ts` (+test), `src/main/ipc/handlers.ts` (dream pull request about `:1351`, task pull request about `:3502`, `tasks:prStatus` about `:5259`), `src/main/test-helpers/trackerParts.ts`, fakes in tests that name these methods

**Interfaces:**
- Produces, on `PullsPart`:
  ```ts
  create(repo: RepoRef, input: { source: string; target: string; title: string; description: string; item: ItemKey | null; isDraft?: boolean }): Promise<PullInfo>;
  /** Where a known pull request stands now. */
  state(repo: RepoRef, pull: { id: number; repositoryId: string }): Promise<{ status: PullRequestRef['status']; isDraft: boolean }>;
  ```
  `get` stays for the bots. On `Tracker`: `sprints: SprintsPart | null`.
- The Azure DevOps `create` links `input.item?.id`. `state` calls the client's `pullRequest(repo.place, pull.repositoryId, pull.id)`.

- [ ] Test first, in `azure/pulls.test.ts`: `create` with `item: { place: 'P', id: 7 }` passes `workItemId: 7` to the client, `item: null` passes `null`; `state` calls `pullRequest('P', 'rid', 4)` and returns only `status` and `isDraft`.
- [ ] Implement. `tasks:prStatus` calls `pulls.state({ place: pr.project, name: pr.repo }, pr)`. The task pull request passes `item: linksWorkItem ? itemKeyOf(task, project) : null`.
- [ ] The four handlers that use `sprints` (`workItems:currentIteration`, sprint-scope `workItems:search`, `workItems:sprint`, `workItems:iterations`) answer as "no sprint" when the part is `null`: `null`, an empty list, `{ iteration: null, items: [] }` in the shape each already uses for a project with no current sprint, and `[]`. Add a handler test for each with a tracker whose `sprints` is `null`.
- [ ] `trackerParts.ts`: the parts' layout becomes a literal table in the helper (part name to method names), checked against `AzureDevOpsTracker` by one test, so a second provider can use the helper.
- [ ] Focused tests, typecheck, lint. Commit: `Tracker: pull request create and state by item and repository`.

### Task 3: one item key, and the provider is never guessed

**Files:**
- Modify: `src/shared/itemKey.ts` (+test), `src/main/ipc/handlers.ts` (`itemKeyOf`, `providerOfConnection`), `src/main/home/homeStats.ts`, `src/renderer/homeView.ts`, `src/shared/sprintTime.ts`, `src/renderer/components/project/ProjectFacts.tsx`, their tests

**Interfaces:**
- Produces in `src/shared/itemKey.ts`:
  ```ts
  /** The string key of an `ItemKey`. */
  export function keyOf(provider: TrackerProvider, key: { place: string | null; id: number | string }): string;
  ```
  `itemKey(provider, place, id)` stays as a one-line call of it.
- `itemKeyOf(task, connection)` in `handlers.ts` takes the connection: for `github` it throws `TrackerError('http', 'This task\'s issue has no repository. Pick the issue again.')` when `task.workItem.project` is null; for Azure DevOps the fallback to `connection.project` stays.
- The optional `provider` / `providerOf` parameters named in the spec's "What step 1 left for step 2" become required. `providerOfConnection` throws for an unknown connection id where it used to answer `azure-devops`; check each caller can meet that (a removed connection must not break a page: such callers skip the entry).

- [ ] Tests first: `keyOf('github', { place: 'web', id: 4 })` is `'web#4'`, `keyOf('azure-devops', …)` is `'4'`; `itemKeyOf` for a GitHub connection and a work item with no project throws.
- [ ] Implement, fix call sites and tests. Typecheck is the guide for the required parameters.
- [ ] Full `npm test` once for this pull request (it touches shared code), typecheck, lint.
- [ ] Commit: `Item keys: one derivation, the provider always given`. Push, open pull request 1 ("Tracker: ready for a second provider"), with the checks run in its body.

---

## Pull request 2: the GitHub provider, not yet reachable from the screens (Tasks 4 to 8)

### Task 4: `GitHubClient`

**Files:**
- Create: `src/main/trackers/github/GitHubClient.ts`, `GitHubClient.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export class GitHubClient {
    constructor(token: () => Promise<string>, fetchImpl?: typeof fetch);
    rest<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;   // path from api.github.com, e.g. '/user'
    restAll<T>(path: string, max?: number): Promise<T[]>;      // follows Link rel="next", per_page=100, default max 1000
    graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
    /** Scopes of the token, from the last answer's `x-oauth-scopes`; null when GitHub sent none. */
    scopes(): string[] | null;
  }
  ```
- Errors, all `TrackerError`: network failure or timeout (15 s) `unreachable`; 401 `unauthorized` "GitHub rejected the token. Sign in again."; 403 with `x-github-sso` `unauthorized` with message `Authorise this token for the organization: <url from the header>`; 403 or 429 with `x-ratelimit-remaining: 0` or a `retry-after` header `http` "GitHub's request limit is reached. Try again at <local time>."; other 403 `http` with GitHub's message; 404 `not-found`; 409 and 422 `conflict` with GitHub's message; GraphQL `errors` with type `NOT_FOUND` `not-found`, `FORBIDDEN` `unauthorized` when it mentions SAML else `http`, otherwise `http` with the first message.
- Headers: `Authorization: Bearer`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: Shellie`.

- [ ] Tests first, with a fake `fetch`, one per error line above, plus `restAll` following two pages and stopping at `max`, and `scopes()`.
- [ ] Implement. Commit: `GitHub: a small client over fetch`.

### Task 5: the connection's `github` block, and `items` and `repos` for GitHub

**Files:**
- Modify: `src/shared/types.ts` (`ConnectionSchema`, `ConnectionInput`, `WorkItemSummary` comment), `src/main/services/ConnectionStore.ts` (+test), `src/main/trackers/Tracker.ts` (search scope), `src/main/trackers/azure/items.ts`
- Create: `src/main/trackers/github/{board.ts,items.ts,repos.ts,states.ts,notYet.ts}` with tests

**Interfaces:**
- Produces in `src/shared/types.ts`:
  ```ts
  export const GithubBoardSchema = z.object({
    number: z.number().int(), id: z.string(), title: z.string(),
    statusFieldId: z.string().nullable(), iterationFieldId: z.string().nullable(),
  });
  export const GithubConnectionSchema = z.object({
    owner: z.string().min(1), ownerKind: z.enum(['organization', 'user']),
    board: GithubBoardSchema.nullable(),
  });
  // ConnectionSchema gains: github: GithubConnectionSchema.optional()
  // ConnectionInput gains: github?: GithubConnection
  ```
- `ConnectionStore`: for `provider: 'github'` the address is normalized to `https://github.com/<owner>` (owner as GitHub spells it) and the Azure DevOps address rule is skipped; `assertCanSave` refuses a second connection with the same owner and board number, and a second board-less one for an owner, with "This project is already connected."; `project` is the board's title, or the owner when there is no board.
- `ItemsPart.search` scope becomes `'sprint' | 'mine' | 'open'`. The Azure DevOps provider answers `'open'` like `'mine'` (it is never asked).
- Produces:
  ```ts
  export type GitHubScope = { owner: string; ownerKind: 'organization' | 'user'; board: GithubBoard | null; repos: () => string[] };  // repos: names of the repositories added to Shellie for this connection
  export function githubItems(client: GitHubClient, scope: GitHubScope, me: () => Promise<string>): ItemsPart;
  export function githubRepos(client: GitHubClient, scope: GitHubScope): ReposPart;
  export function statusCategory(option: string): StateCategory;   // github/states.ts
  export function notYet<T extends object>(what: string): T;       // a Proxy: every method rejects with TrackerError('http', `${what} for GitHub projects come in a later release.`)
  ```

What each method does for GitHub (the `place` argument of the connection-wide methods is ignored; the provider knows its owner, board and repositories):

- `search`:
  - With a board: one paged GraphQL read of the board's items (`projectV2(number).items(first: 100)`, content `Issue` only, the issue's repository owner equal to `scope.owner`, state OPEN), with number, title, url, repository name, assignees, labels, `issueType { name }` and the Status value. Keep the read for 30 seconds per provider instance.
  - Without a board: `GET /repos/{owner}/{repo}/issues?state=open` for each repository in `scope.repos()`, pull requests dropped (`pull_request` key).
  - `'mine'` keeps issues assigned to `me()`. `'open'` keeps all. `'sprint'` answers `[]`. `text` filters on title and number, any casing.
  - Each becomes a `WorkItemSummary`: `id` the number, `project` the repository name, `state` the Status option's name or `Open`, `type` the issue type's name, else `Bug` when it has a `bug` label (any casing), else `Issue`; `areaPath` `''`, `iterationPath` `''`, `tags` the labels, `assignedTo` the first assignee's login or null.
- `list(place, ids)`: the same summaries for those numbers in `place` when `place` is one of the repositories, as `SprintItem` with the three estimate fields `null`.
- `types`: the names seen (`Issue`, `Bug`, and the organization's issue types from `organization.issueTypes` when the query is allowed; a refusal is not an error), each with `color: null`, `iconUrl: null`, and `states` the board's Status options with `statusCategory` (no board: `Open` as `todo`, `Closed` as `done`). `icon` answers `null`.
- `statusCategory`: name equal to "done" or containing "done", "closed" or "complete" is `done`; containing "review" is `review`; containing "progress" or "doing" is `doing`; else `todo`. Any casing.
- `typeStates(place, type)`: the Status options with their categories; `[]` without a board.
- `forStart(key)`: `{ type, state, assignedTo }` of the issue; `state` is its Status option on the board, else `Open`.
- `update(key, { state?, assignedTo? })`: `assignedTo` adds that login as assignee (`POST /issues/{n}/assignees`). `state`, only with a board that has a Status field: find the issue's board item, add it with `addProjectV2ItemById` when it is not on the board, then `updateProjectV2ItemFieldValue` with the option whose name is `state`; an unknown option name is a `TrackerError('conflict', 'The board has no status "<state>".')`.
- `details(key)`: `title`; `place` the repository; `headline` Title, Type, State, Assigned to, Labels and Milestone (the last three only when set); `texts` one entry `Description` with the body as written (markdown, no conversion) when not empty; `other` `[]`; `url`; `links` `[]`; `comments` from `GET /issues/{n}/comments` (author login, date, body, `html: false`).
- `estimate`: `{ type, originalEstimate: null, remainingWork: null, completedWork: null }`.
- `comments`, `addComment`: the issue's comments, and `POST` one.
- `link(key)`: `https://github.com/<owner>/<place>/issues/<id>`.
- `forBot`, `recent`, `pullRequests`: from `notYet('Bots')`.
- `repos.whoAmI` and `probe`: `GET /user` gives `{ user: name ?? login, uniqueName: login }`; `probe` also reads the owner (`GET /users/{owner}`) and, with a board, the board, so a lost board reads as `not-found`. `list`: the owner's repositories as `{ id: name, name, remoteUrl: clone_url, defaultBranch }`. `memberIds`: `[]`.

- [ ] Tests first for the store (address, duplicates, project name), for `statusCategory` (the table above), and for each `items` and `repos` method against a fake client: the board read leaves out a draft item, a pull request and another owner's issue; `'mine'` and `'open'`; type from issue type, from a `bug` label, default; `update` adds to the board before moving; `update` with no Status field makes no GraphQL call; `details` for an issue with an empty body has no `texts`.
- [ ] Implement. Commit: `GitHub: connection shape, issues and repositories`.

### Task 6: `pulls` for GitHub, with one query for all chips

**Files:**
- Create: `src/main/trackers/github/{pulls.ts,pulse.ts}` with tests, `src/main/trackers/GitHubTracker.ts` (+test)
- Modify: `src/main/trackers/TrackerRegistry.ts` (+test)

**Interfaces:**
- Produces:
  ```ts
  export function githubPulls(client: GitHubClient, scope: GitHubScope, me: () => Promise<string>): PullsPart;
  export function toPulse(pr: GraphPull, me: string, previous: { conflict: boolean } | null, now: Date): Omit<PrPulse, 'workspaceId'>;   // pure, github/pulse.ts
  export class GitHubTracker implements Tracker { constructor(client: GitHubClient, scope: GitHubScope) }
  ```
- `TrackerRegistry` takes a third constructor argument `reposOf: (connectionId: string) => string[]` and builds a `GitHubTracker` for a GitHub connection (cached and invalidated like the Azure DevOps one). A GitHub connection without a `github` block throws `TrackerError('http', 'This GitHub project needs to be connected again.')`. `adoClient()` throws for a GitHub connection.

What each method does:

- `findOpen(repo, branch)`: `GET /repos/{owner}/{repo.name}/pulls?head={owner}:{branch}&state=open`, the first one.
- `create`: `POST /pulls` with `draft`; when `input.item` is set and the description does not already hold it, the description ends with a blank line and `Closes <owner>/<item.place>#<item.id>`. A 422 that says a pull request already exists is answered by `findOpen`'s result.
- `PullInfo`: `id` the number, `url` the `html_url`, `repositoryId` the repository's name, `status` `active` when open, `completed` when merged, `abandoned` when closed without merge.
- `state(repo, pull)`: `GET /pulls/{id}` mapped the same way.
- `link(repo, id)`: `https://github.com/<owner>/<repo.name>/pull/<id>`.
- `pulse(repo, branch, openedAt, now)`: calls made within 50 ms on one provider are gathered and asked as one GraphQL query with an alias per (repository, branch): the newest pull request with that head (`pullRequests(headRefName:, first: 1, orderBy: {field: CREATED_AT, direction: DESC})`) with state, draft, dates, `mergeable`, `reviewDecision`, latest reviews (author, state), review threads (`isResolved`, the last comment's author), and the head commit's `statusCheckRollup` with its contexts (name, conclusion or state). At most 20 aliases a query; more go in further queries. One failed query rejects only its own callers.
- `toPulse`:
  - `ci`: `failing` when any context failed (`FAILURE`, `ERROR`, `TIMED_OUT`, `CANCELLED`, `ACTION_REQUIRED`), with `ciFailedName` the first such name; else `running` when any is pending or in progress; else `passing` when there is at least one; else `none`.
  - `review`: `changes-asked` for `CHANGES_REQUESTED`; `approved` for `APPROVED`; else `waiting` when the pull request is open and not a draft; else `none`. `approvals`: `have` the count of latest reviews in state `APPROVED`, `need: null`.
  - `conflict`: `true` for `CONFLICTING`, `false` for `MERGEABLE`, and for `UNKNOWN` the previous value (false when there is none). The provider keeps the last conflict value per pull request.
  - `unanswered`: unresolved threads whose last comment is not by `me`.
  - No pull request for the branch: the same empty pulse the Azure DevOps provider gives (read `azure/pulls.ts` and match it field for field, including how `openedAt` is used).
- The bot methods (`get`, `open`, `closed`, `forBot`, `createForBot`, `versions`, `workItems`, `threadTexts`, `addThread`) come from `notYet('Bots')`. `GitHubTracker` has `sprints: null`, and `builds`, `marks`, `wiki` from `notYet('Bots')`.

- [ ] Tests first: `toPulse` for each line above including `UNKNOWN` with and without a previous value; three `pulse` calls in one tick make one request with three aliases and each caller gets its own; 25 calls make two requests; `create` appends the `Closes` line once and not twice; `create` on "already exists" returns the open one; the registry builds one tracker per GitHub connection and drops it on `invalidate`.
- [ ] Implement. Commit: `GitHub: pull requests and the chips in one query`.

### Task 7: git sign-in and linking a repository

**Files:**
- Modify: `src/main/services/gitAuth.ts` (+test), `src/main.ts` (the `createGitAuth` wiring and the `TrackerRegistry` construction), `src/main/services/repoInspect.ts` (+test), `src/shared/repoInspection.ts`, `src/shared/gitAuth.ts` (+test), `src/renderer/components/TaskNav.tsx` (`PULSE_AUTH_NOTE`)
- Create: `src/main/trackers/github/remote.ts` (+test)

**Interfaces:**
- Produces:
  ```ts
  export function parseGithubRemote(url: string): { owner: string; name: string } | null;   // https, ssh:// and scp forms, with or without .git
  ```
- `createGitAuth`'s `connections` dependency also gives `provider`. For a github.com remote: candidates are the GitHub connections whose owner equals the remote's (any casing); the connection of the cwd's own repository wins when it is a candidate, else the first. The environment is `extraHeaderEnv('https://github.com/<owner>/', token, base, 'x-access-token')`. Read how `repoBrainEnv` in `src/main/brain/share/repoSignIn.ts` orders the computer's own credentials and the token, and keep that order; an ssh remote gets no header.
- `RepoInspection.remote` for GitHub gains `connectionId: string | null` (set when exactly one connection has that owner) and `candidates: string[]` (the connection ids, when several). `inspectRepo`'s signature is unchanged.
- `gitAuthAdvice` and `PULSE_AUTH_NOTE` take the provider and say "your GitHub sign-in" for a GitHub repository; the Azure DevOps wording is unchanged, character for character.
- `reposOf` for the registry: names from `parseGithubRemote` of each added repository linked to that connection.

- [ ] Tests first: the three remote forms; auth picks the cwd's connection among two with one owner; no GitHub connection gives no header; an Azure DevOps remote behaves as before (existing tests untouched); inspection with zero, one and two matching connections.
- [ ] Implement. Commit: `GitHub: git uses the project's sign-in, repositories link by owner`.

### Task 8: cost, estimates, and the pages that are not built yet

**Files:**
- Modify: `src/main/ledger/attribute.ts` (+test), `src/main/ledger/workItemTasks.ts` (+test), `src/main/ipc/handlers.ts` (`recordBaseline`, `allowedExternal`), `src/main/home/HomeService.ts` (+test), `src/main/telemetry/helpers.ts` (+test), `src/shared/naming.ts` (`branchType` untouched: the provider already answers `Bug`)
- Read first, then modify where a GitHub connection would fail: the bots' scheduler and handlers (`src/main/bots/`), the brain's wiki import and "share through the project" (`src/main/brain/`), dreams' pull request (`handlers.ts` about `:1348`)

**Interfaces:**
- Produces in `src/main/ledger/`: `costProject(conn, workItem, repoName): string`: for Azure DevOps `conn.project`; for GitHub the work item's `project`, else `repoName`, else `conn.project`. Used at every site that writes `project` on a record or a work item row.

- [ ] Tests first: a GitHub task on issue `web#4` records organization `https://github.com/acme` and project `web`; a GitHub task with no work item records its first workspace's repository name; Azure DevOps records are unchanged (existing tests).
- [ ] `recordBaseline` does nothing for a GitHub connection.
- [ ] `allowedExternal` allows any `https://github.com/...` address (no credentials, no port). Test: an issue link, a pull request link and `https://github.com/login/device` pass; `http://github.com` and `https://github.com.evil.example` do not.
- [ ] `HomeService` leaves GitHub connections out of its read (no status, no error, no card). Test it.
- [ ] `sensitiveValues` adds a GitHub connection's owner and board title.
- [ ] The sweep. For a GitHub connection each of these must say so in words and never throw into a log or show a raw error: the bots' scheduler skips its bots and the Bots page for that project shows "Bots for GitHub projects come in a later release."; the brain's Azure DevOps wiki import and "share through the project" are not offered; the dream pull request works through `pulls.create` with `item: null`. Report every other place you find that reaches an Azure-only path for a connection (grep `adoClient(`, `\.marks\.`, `\.builds\.`, `\.wiki\.`, `\.sprints\.`) with what you did for it.
- [ ] Full `npm test`, typecheck, lint. Commit: `GitHub: cost per repository, and the later pages say so`. Push, open pull request 2 ("GitHub provider: issues, pull requests, chips, git sign-in").

---

## Pull request 3: connecting a GitHub project (Tasks 9 to 13)

### Task 9: sign-in and the connect channels

**Files:**
- Move: `src/main/brain/share/githubDeviceFlow.ts` (+test) to `src/main/github/deviceFlow.ts`; `GithubDeviceFlow.start` takes `scope: string` (the brain sign-in passes `'repo'`)
- Create: `src/main/github/connectSignIn.ts` (+test), `src/main/github/connectProbe.ts` (+test)
- Modify: `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `src/main.ts`, `docs/telemetry.md`

**Interfaces:**
- Produces in `src/shared/ipc.ts`:
  ```ts
  type GithubAuth = { signIn: true } | { pat: string } | { connectionId: string };
  'github:connect:start': () => { userCode: string; verificationUri: string };   // device flow, scopes 'repo project workflow'; opens nothing by itself
  'github:connect:cancel': () => void;
  'github:connect:openPage': () => void;                                            // opens https://github.com/login/device
  'github:connect:probe': (auth: GithubAuth) => { login: string; owners: { login: string; kind: 'organization' | 'user' }[]; missingScopes: string[] };
  'github:connect:boards': (auth: GithubAuth, owner: string) => { boards: { number: number; id: string; title: string; statusFieldId: string | null; iterationFieldId: string | null }[]; note: string | null };
  'github:connect:save': (input: { auth: GithubAuth; owner: string; ownerKind: 'organization' | 'user'; board: GithubBoard | null; workItemOnStart: StartSettings }) => Connection;
  // event
  'github:connect:state': { state: 'idle' | 'waiting' | 'signed-in' | 'expired' | 'denied' | 'failed'; login: string | null; message: string | null };
  ```
- The device flow's token stays in main, in memory, until `save` or `cancel` or the app quits. `{ signIn: true }` means that token.
- `probe`: a token starting with `github_pat_` is refused: "This is a fine-grained token. Shellie needs a classic token, because fine-grained tokens cannot reach every Projects board." `owners` is the user first, then `GET /user/orgs` (paged). `missingScopes` compares `client.scopes()` with `repo`, `project` (and `read:org` only when listing organizations was refused); null scopes means nothing is missing.
- `boards`: open Projects of the owner through GraphQL (`organization` or `user` by kind, `projectsV2(first: 50)`), each with the id of its single-select field named `Status` and of its first iteration field. A refusal that carries single sign-on gives an empty list and `note` "Authorise this token for <owner>, then try again: <url>". Another refusal gives `note` with GitHub's message.
- `save`: the token is checked with `repos.probe` through a throwaway client, the connection is saved with `provider: 'github'` and the `github` block, the tracker invalidated, status set `ok` with the login, `connections:changed` sent, telemetry `connection.saved` with `provider: 'github'` and `way: 'sign-in' | 'token'`, `onboarding.tracker` reset from `'none'` as `saveConnection` does. With `{ connectionId }` the stored token is reused (changing the board) or, with `{ pat }` or `{ signIn: true }` and an existing connection of the same owner and board, replaced (Update token).
- `connections:verify` for a GitHub connection works through `repos.probe`; `SetupCheck`'s line reads "GitHub" in place of "Azure DevOps" for it.

- [ ] Tests first for `connectSignIn` (start, approval broadcasts `signed-in` with the login, cancel drops the token, the token is never in a broadcast), `connectProbe` (fine-grained refusal, owners, missing scopes, boards with and without Status, the single sign-on note) and the `save` handler (stores the block, sets status, reuses a stored token).
- [ ] Implement. The brain sign-in's tests pass unchanged apart from the import path and the scope argument.
- [ ] Commit: `GitHub: sign-in and probe for connecting a project`.

- [ ] From the review of Tasks 1-8: `save` calls both `trackers.invalidate(id)` and `dropTypes(id)` (the types cache holds the board's Status options). `connections:probe`, `saveMany`, `verifyConnection` and `normalizeUrl` must not build an `AdoClient` for a GitHub connection: route GitHub through the GitHub probe, and pass the provider to `normalizeUrl`.

### Task 10: the connect screen, in Settings and in Get started

**Files:**
- Modify: `src/renderer/screens/ConnectScreen.tsx`, `src/renderer/components/ProviderPicker.tsx`, `src/renderer/components/ConnectionsSection.tsx`, `src/renderer/screens/settings/project/ConnectionCategory.tsx`, `src/renderer/screens/GetStartedScreen.tsx`, `src/renderer/onboardingState.ts` (only if a title or step text names Azure DevOps), their tests
- Create: `src/renderer/components/connect/GithubConnect.tsx` (+test)

What the person sees:

- `ProviderPicker`: the GitHub card loses "Soon" and is selectable. Its line: "Issues, a Projects board and pull requests".
- Choosing GitHub shows `GithubConnect` in place of the Azure DevOps fields:
  1. **Sign in.** A primary button "Sign in with GitHub" and, under it, "or paste a token" which opens a token field with the needed scopes beside it ("classic token with `repo` and `project`; `workflow` if tasks change workflow files") and a link to `https://github.com/settings/tokens/new?scopes=repo,project,workflow&description=Shellie`. Signing in shows the code in large type, a "Copy code and open GitHub" button (copies, then `github:connect:openPage`), "Waiting for GitHub…", and Cancel. Reuse the look of `src/renderer/components/brain/GithubSignIn.tsx`; do not change that component's behaviour.
  2. **Owner.** After a good probe: "Signed in as <login>", and a select of the owners (the user and their organizations). Missing scopes show as a warning line naming them.
  3. **Board.** A select: "No board" first, then the owner's boards by title. A board without a Status field shows the note "This board has no Status field, so Shellie will not move issues on start." The `note` from `boards` shows as a notice with its link.
  4. **Connect.** Calls `github:connect:save`, then leaves the way the Azure DevOps path does (`leave()`): to the next Get started step during onboarding, else to Settings.
- Get started: the connect step's title is "Connect your project" and its text names both. A first run can finish with only a GitHub project.
- Settings › Projects lists a GitHub project with its owner and board; "Update token" for it opens the sign-in step and saves through `github:connect:save`; the project's Connection page shows owner, board and "Change board" (the board step with `{ connectionId }`).
- Every state has words: probing, a refused token ("GitHub rejected the token."), no boards ("<owner> has no Projects boards. You can connect without one."), offline.

- [ ] Component tests first (the repo's renderer test style: read a neighbouring `*.test.tsx`): the card is enabled; the code shows and Cancel calls cancel; the owner list after `signed-in`; choosing a board and Connect sends the full `save` input; the token path sends `{ pat }`; a `note` renders with its link; onboarding leaves to the next step.
- [ ] Implement. Check at 960 by 600 that nothing is clipped (the app's smallest window).
- [ ] Commit: `Connect a GitHub project, in Settings and in Get started`.

- [ ] From the review of Tasks 1-8: bring back the two things held out of the first pull request. `allowedExternal` allows `https://github.com/...` addresses (hostname exactly `github.com` from the URL parser, https, no credentials, no port; tests for an issue, a pull request, `/login/device`, `/settings/tokens/new`, and the look-alike refusals). `prAvailability` for a GitHub repository with no connection says "This repository has no GitHub project connected." Also: a 403 single sign-on answer and `INSUFFICIENT_SCOPES` must not read as a rejected token in Settings and the setup check: show "Authorise this token for <owner>" with its link, or "The token is missing these scopes: …", and do not mark the connection `unauthorized` for them (give `TrackerError` an optional `hint: 'sso' | 'scopes'` that `withConnection` and the screens read).

### Task 11: issues in the picker, the Sprint page, Add repo and start

**Files:**
- Modify: `src/renderer/components/WorkItemPicker.tsx`, `src/renderer/screens/SprintScreen.tsx`, `src/renderer/screens/AddRepoScreen.tsx`, `src/renderer/components/settings/StartSettingsRows.tsx`, `src/main/services/workItemStart.ts` (+test), `src/main/ipc/handlers.ts` (the start update, `repos:add`), the work item type icon component (find where `WorkItemTypeMeta.icon` renders), their tests

What changes, for a GitHub project only:

- Picker: the two scopes read "Open issues" (`'open'`, the default) and "Assigned to me". No "no sprint" hint. Each row shows `repo#number`. An issue whose repository is not added shows "Add its repository" in place of being selectable, which goes to Add repo.
- Sprint page: its title is "Issues", it lists scope `'open'`, the "Remaining work" and "Spent / est." columns and the sprint switcher are not shown, and a line says "Sprints from the board come in a later release." Start on a row begins in the issue's own repository when it is added; the repo picker still allows another.
- A type with no icon gets Shellie's own: a circle-dot for `Issue` and other types, a bug for `Bug`, in the app's icon style.
- Start: `planStartUpdate` gains `provider`. For GitHub the move happens when the item's category is `todo`; the target is the override when it names an existing option that is not `done`, else the option named "In Progress" (any casing), else the first `doing` option, else no move. The Settings picker for GitHub lists every option that is not `done`, and is hidden when the board has no Status field or there is no board. "Assign to me" uses the connection's `userUniqueName` (the login). The setup summary's words stay as they are.
- Add repo: the "once GitHub support lands" line goes. A GitHub remote with one matching project shows "Linked to project <name>"; with several, a select "Which project is this repository for?"; with none, "Not linked. Connect its GitHub project in Settings to get issues and pull requests." `repos:add` stores the chosen connection id.
- A GitHub remote under an Azure DevOps-only setup stays as today (no tracker features).

- [ ] Tests first: `planStartUpdate` for GitHub (override that is `todo`-named, "In Progress" default, `done` override ignored, already `doing` no move) and unchanged for Azure DevOps (existing tests); picker scopes and the not-added row; Sprint page without the estimate columns; the three Add repo cases.
- [ ] Implement. Commit: `GitHub: pick an issue, start it, link its repository`.

- [ ] From the review of Tasks 1-8: `costProject`'s fallback for a GitHub record without an issue (tasks without an issue, dreams, repository-level records) is the repository's name on GitHub from its remote (the `reposOf` reader already reads remotes; give the ledger a sync lookup filled from it), not Shellie's folder name. "Assigned to me" in `items.search` matches any assignee, not only the first. `prFailedProps` in `handlers.ts` (about :660) classifies a `TrackerError` by its kind, not as `git`. Typed mode in the New task screen is hidden for a GitHub project (an issue must be picked, so it has its repository). The board's Status option for an issue not on the board reads `Open`; `planStartUpdate` for GitHub treats `Open` as `todo`.

### Task 12: the real app on real GitHub, beside Azure DevOps

Not a code task for an implementer: the controller runs it with user-test agents on a second checkout, and fixes go back through the owning task's implementer.

- [ ] Reseed the twin so both test projects hold the same items (`tools/github/seed-test-project.mjs`; extend it to the 13 items the Azure DevOps project has now).
- [ ] Walk A, GitHub, token way (the token read from `gh auth token` inside the script, never printed): connect from Get started on fresh data with board 3; add a clone of `shellie-test`; the picker lists the issues; start one in Todo (it moves to In Progress on the board and is assigned); `task.md` holds the issue; push; Finish creates a draft pull request whose description ends with the `Closes` line; the chips follow draft, published, a review, a conflict; finish; the ledger record has organization `https://github.com/UnreliableWitness` and project `shellie-test`; restart reads it all back. A stand-in `claude` on PATH from the start, and the default Claude Code tab off.
- [ ] Walk B, the same steps on the Azure DevOps test project, in the same run: nothing differs from `main`.
- [ ] Walk C, the edges: no board; a board with no Status field (a throwaway board, deleted after); a wrong token; a fine-grained token (a made-up `github_pat_` string is enough); offline; two projects of one owner and Add repo asking; Settings › Update token; Change board; the Sprint page and Bots page for the GitHub project; dark and light; 960 by 600.
- [ ] Walk D, the device flow as far as it goes without the owner: the code shows, the page opens (intercepted, no browser), Cancel, expiry. Approval itself needs the owner at a browser: ask them once, at the end, and say plainly if it was not done.
- [ ] Clean up GitHub: close test pull requests, delete branches, put issues and their Status back.

### Task 13: the change note and the release

- [ ] `docs/changes/2026-12-17-github-projects-core-loop.md`: the spec, how connecting, issues, start, pull requests, chips, git sign-in and cost work for GitHub, what is deliberately not there yet (sprints, Home, bots, estimates), what was verified and on what, known gaps (what was never seen for real).
- [ ] `docs/telemetry.md`: `connection.saved` gains `provider` and `way`.
- [ ] `CLAUDE.md`: the bullet about the GitHub test project loses "GitHub projects are not in the app yet" and says what is.
- [ ] In the spec, strike the lines of "What step 1 left for step 2" that are done, and add "What step 2 left for step 3" from the reviews' parked points.
- [ ] Push, open pull request 3 ("Connect a GitHub project: issues, start, pull requests"), post the user test results, merge when every check passes, Release now, confirm the version.

## Deliberately left for later steps

- Sprints, Week and Home from the board; estimates stay hidden (step 3).
- Bots, marks, builds, the wiki (step 4).
- A pull request's linked items read from its description (the bots need it, step 4).
- GitHub issue type icons from GitHub; closing an issue as "not planned" shown as `removed` on a list (lists show open issues only in this step).
