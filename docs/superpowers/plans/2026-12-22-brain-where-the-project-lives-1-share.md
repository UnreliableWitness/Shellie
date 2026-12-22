# Share a brain where the project lives (release 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Name a brain, press Share, and Shellie makes a private repo in the project's own Azure DevOps or GitHub; teammates then find the brain by themselves.

**Architecture:** One new file, `src/main/trackers/github/brainRepo.ts`, holds every new GitHub call. `shareBrain`, `join.ts` and `discover` get a GitHub branch beside the Azure DevOps one, with the home recorded as `customer`. The Share guide gets a new default and, for GitHub, an access step after the share.

**Tech Stack:** Electron, React, TypeScript, zod, Vitest, git through `GitClient`, GitHub REST through `GitHubClient`.

**Spec:** `docs/superpowers/specs/2026-12-22-brain-where-the-project-lives-design.md`, "Release 1" and "Both releases". Release 2 (moving) is out of scope.

## Global Constraints

- GitHub repos are always private; a refusal is an error, never a retry as public or internal.
- Nobody gets access without a press. No forced push.
- Tokens stay in main: never in the renderer, a command line, a log or telemetry.
- No "remote", "branch" or "commit" on screen. Everything works on Windows; no new dependencies.
- The topic is exactly `shellie-brain`; it never holds a name.
- Plain words on screen; comments say why, in the style of the file. Change notes go in `docs/changes/`, never in CLAUDE.md.
- Older Shellies must still read `origin.json` (`format: 1`) and open the join link.
- Teams sharing (`folder` home) and hand-made repos (`repo` home) behave as today.

## Review Focus

- The connection drops just after GitHub made the repo: say it may exist; the same name never makes a second (Task 1).
- Single sign-on or an expired token: that message, not "you can't create repos" (Task 1).
- An owner with hundreds of repos: every page is read, only repos with the topic are opened (Task 3).
- The project has no repos in Shellie yet: say so instead of an empty list (Task 4).
- An older Shellie rewrites `origin.json` without the board number: the brain is still found (Task 3).

---

### Task 1: Create the repo on GitHub

**Files:**
- Create: `src/main/trackers/github/brainRepo.ts`, `src/main/trackers/github/brainRepo.test.ts`
- Create: `src/shared/githubRepoName.ts`, `src/shared/githubRepoName.test.ts` (the window shows the cleaned name too)
- Modify: `src/main/trackers/TrackerRegistry.ts` and its test

**Interfaces:**
- Produces:
```ts
// shared/githubRepoName.ts
export function githubRepoName(text: string): string; // '' when nothing usable is left
// brainRepo.ts
export const BRAIN_TOPIC = 'shellie-brain';
export type CannotCreate = 'notAllowed' | 'otherOwner' | 'privateRefused';
export class CannotCreateRepo extends Error { readonly reason: CannotCreate }
export type GitHubOwner = Pick<GitHubScope, 'owner' | 'ownerKind'>;
export function createBrainRepo(client: Pick<GitHubClient,'rest'>, scope: GitHubOwner, name: string): Promise<{ name: string; remoteUrl: string }>;
// TrackerRegistry
github(connectionId: string): { client: GitHubClient; scope: GitHubScope }; // throws for an Azure DevOps connection
```
`TrackerRegistry.github` and `tracker` use one cached client per connection; `invalidate` drops it.

- [ ] **Step 1: Failing tests for `githubRepoName`:** `'Harbor Goods brain'` → `'Harbor-Goods-brain'`; `'Café & Co.'` → `'Cafe-Co.'` (accents dropped by NFKD, each run of other characters one `-`, `-` trimmed at both ends); `'  '`, `'.'` and `'..'` → `''`; 120 letters → 100; a trailing `.git` is removed.
- [ ] **Step 2: Failing tests for `createBrainRepo`** with a fake `rest`:
  - organization: `POST /orgs/Acme/repos` with body `{ name, private: true, auto_init: false }`, then `PUT /repos/Acme/<name>/topics` with `{ names: ['shellie-brain'] }`; gives `{ name, remoteUrl: clone_url }`.
  - own account (`ownerKind: 'user'`, `GET /user` login equal in any casing): `POST /user/repos`, same body.
  - another person's account: `CannotCreateRepo` `otherOwner`, and no POST.
  - `TrackerError('conflict')` whose message says the name already exists: an Error `A repo named <name> already exists in <owner>. Choose another name.`
  - `conflict` naming private or visibility: `privateRefused`; exactly one POST was made.
  - `http` 403 and `not-found` on the POST: `notAllowed`, message `Your account can't create repos in <owner>. Ask an owner, or use a repo someone made for you.`
  - `unauthorized` (with and without the `sso` hint) and `TrackerRateLimited` pass through unchanged.
  - `unreachable` on the POST: Error `GitHub did not answer, and may have made <owner>/<name>. Look there before you share again.`; one POST.
  - an answer with `private: false`: throws, and the message names the repo to delete; no topic is set.
  - a failed topic call still resolves.
- [ ] **Step 3: Run** `npx vitest run src/main/trackers/github/brainRepo.test.ts src/shared/githubRepoName.test.ts`; expected: FAIL, modules missing.
- [ ] **Step 4: Implement**, with `github()` on the registry and a test that it gives the same client as before `invalidate` and a new one after, and throws for Azure DevOps.
- [ ] **Step 5: Run** the same plus the registry test, `npm run typecheck`, `npm run lint`; expected: PASS.
- [ ] **Step 6: Commit** `Brains: Shellie can make a private GitHub repo for one`.

### Task 2: Share to it

**Files:**
- Modify: `src/main/brain/share/share.ts`, `src/shared/brainShare.ts`, `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, and where `brainHandlers`' deps are built in main
- Test: `share.test.ts`, `brainShare.test.ts`, `brainHandlers.test.ts`, `src/main/services/gitAuth.test.ts`

**Interfaces:**
- Consumes: `createBrainRepo`, `CannotCreateRepo`, `githubRepoName`, `TrackerRegistry.github`.
- Produces:
```ts
// OriginSchema gains
board: z.number().int().positive().optional().catch(undefined)
// ShareDeps gains; absent: a GitHub project cannot be shared to (a plain Error)
github?: (connectionId: string) => { create(name: string): Promise<{ name: string; remoteUrl: string }>; board: number | null };
// ShareResult and 'brain:share' result gain
| { status: 'cannotCreate'; message: string }
// brainShare.ts
export function linkOf(sharing: BrainSharing): string | null; // the join link of any home; null for a folder
export const sharedOnGithub: (s: BrainSharing) => boolean; // home 'customer' and a github.com address
```
Brain handler deps gain `githubProject?: (connectionId: string) => { client: GitHubClient; scope: GitHubScope }`, from the registry; `shareDeps.github` is built from it.

The record of such a home: `home: 'customer'`, `remoteUrl` the clone address, `repositoryId: ''`, `homeOrganizationUrl: https://github.com/<owner>`, `homeProject: <repo name>`, no `signIn`. The join link is `repoJoinLink(remoteUrl)`.

- [ ] **Step 1: Failing tests** (the bare-repo helpers of `share.test.ts`; `create` returns the bare repo's path):
  - a GitHub project shares: that record, the address link, one commit on the server, `origin.json` with `board: 3`; without a board the key is absent.
  - `create` is not called when a sync is needed or a possible secret is found.
  - `CannotCreateRepo` gives `{ status: 'cannotCreate', message }`, and the brain, its files and git remotes are as before.
  - a failed push leaves the brain local, and the message says the empty repo `<name>` can be deleted `on GitHub`; an Azure DevOps share still says `in Azure DevOps`.
  - a name with nothing usable is refused with `Enter a repo name` and `create` is not called; for GitHub `create` gets `githubRepoName(repoName)`.
  - `OriginSchema` parses with `board`, without, and with `board: 'x'` (then absent).
  - `linkOf` for `customer` on Azure DevOps, `customer` on GitHub, `company`, `repo` and `folder`; `brain:joinLink` uses it.
  - `createGitAuth` for a `customer` brain with a github.com address uses that owner's connection, and nothing when the only GitHub connection has another owner.
  - telemetry `brain.share` gets outcome `cannotCreate`.
- [ ] **Step 2: Run** those test files; expected: the new tests FAIL. The old test "refuses to share through a GitHub project" is replaced: it now holds only without `d.github`.
- [ ] **Step 3: Implement.** Search `src` for every reader of `home === 'customer'`, `repositoryId` and `homeProject`, and correct each that takes `customer` for Azure DevOps (Stop sharing's words included). List them in the report.
- [ ] **Step 4: Run** the four test files, typecheck and lint; expected: PASS.
- [ ] **Step 5: Commit** `Brains: a GitHub project's brain is shared with the project`.

### Task 3: Find and join it

**Files:**
- Create: `src/main/brain/share/projectMatch.ts`, `projectMatch.test.ts`
- Modify: `src/main/brain/share/join.ts`, `src/main/trackers/github/brainRepo.ts`, `src/main/brain/brainHandlers.ts`, `src/renderer/hooks/useTeamBrains.ts` only if its order needs it
- Test: `join.test.ts`, `brainRepo.test.ts`, `useTeamBrains` tests

**Interfaces:**
- Consumes: `BRAIN_TOPIC`, `Origin.board`, `repoJoinLink`.
- Produces:
```ts
// brainRepo.ts
export function brainRepos(client, scope: GitHubOwner): Promise<{ name: string; remoteUrl: string }[]>; // those with the topic
export function repoText(client, owner: string, repo: string, path: string): Promise<string | null>; // null: no such file
// projectMatch.ts
export type Match = 'same' | 'maybe' | 'no'; // 'maybe': the same GitHub owner, and a side without a board number
export function matchProject(origin: Pick<Origin,'organizationUrl'|'project'|'board'>, c: { organizationUrl: string; project: string; github?: GithubConnection }): Match;
// JoinDeps gains
githubProject?: (connectionId: string) => { client: Pick<GitHubClient,'rest'|'restAll'>; scope: GitHubOwner };
```
Rules: Azure DevOps: `same` when organization and project match as now, else `no`. GitHub: another owner `no`; both numbers: equal `same`, different `no`; a side without one: `same` when the project names are equal too, else `maybe`. `connectionFor` takes the first `same`, else the only `maybe`; several `maybe`: null, as today when nothing matches.

- [ ] **Step 1: Failing tests, `matchProject`:** Azure DevOps same and other project; owner casing; renamed board with equal numbers `same`; equal names with different numbers `no`; origin without number and another name `maybe`; connection without a board `maybe`.
- [ ] **Step 2: Failing tests, `brainRepos` and `repoText`:** the topic filter; paths `/orgs/<o>/repos?type=all`, `/user/repos?affiliation=owner` for one's own account and `/users/<o>/repos` for another's; more than 1000 repos are all read (pass `max` to `restAll`: 10000); `repoText` decodes base64 with line breaks and gives null for `not-found`. Move the choice of the list path out of `repos.ts` into one helper used by both.
- [ ] **Step 3: Failing tests, discovery and join** (replacing "finds none in a GitHub project"):
  - it gives `{ repositoryId: '', name, joinLink: repoJoinLink(clone_url) }`; `same` brains come before `maybe` ones; `no` is left out.
  - only repos with the topic are opened; one that cannot be read, or whose `origin.json` is broken, hides no other; without `githubProject` it gives `[]`.
  - `origin.json` without `board` (an older Shellie rewrote it) is still found.
  - joining an address under a GitHub connection's owner: git gets the connection's token first, and the home is `customer` with no `signIn`.
  - when that token does not open it, today's search runs, and the home is `repo` as today.
  - a brain of an Azure DevOps project in a GitHub repo stays `repo`, also when a GitHub connection of that owner exists.
  - a brain already there for the connection still refuses, also with a renamed board.
  - a typed token is used alone, as today.
- [ ] **Step 4: Run** the test files; expected: the new tests FAIL.
- [ ] **Step 5: Implement.** The connection's token goes to git through `tokenEnv`. `customer` only when the origin's project is on GitHub, that owner's connection opened the repo, and `matchProject` is not `no`. Where a join records `project`, a GitHub brain is recorded under the connection's project name, so that a renamed board still finds it.
- [ ] **Step 6: Run** the test files, typecheck, lint; expected: PASS.
- [ ] **Step 7: Commit** `Brains: teammates find and join the brain of a GitHub project`.

### Task 4: Who can read it, and giving access (main)

**Files:**
- Create: `src/main/trackers/github/brainAccess.ts`, `brainAccess.test.ts`
- Modify: `src/shared/brainShare.ts` (types), `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`
- Test: `brainHandlers.test.ts`

**Interfaces:**
- Consumes: `githubProject` (Task 2), `sharedOnGithub`, `isKeeper`, `readOrigin`.
- Produces:
```ts
// shared/brainShare.ts
export type BrainReaders = { everyone: string } | { unknown: string } | { invited: true };
export type AccessRow = {
  id: string;                    // 'team:<org>/<slug>' or 'user:<login>'
  kind: 'team' | 'person';
  name: string;
  writes: string[]; reads: string[]; // repo names
  has: 'write' | 'read' | 'invited' | null; // on the brain's repo now
};
export type AccessList =
  | { status: 'ok'; rows: AccessRow[]; pageUrl: string }
  | { status: 'noRepos'; pageUrl: string }
  | { status: 'cannotList'; pageUrl: string };
export type AccessGiven = { id: string; ok: true; invited: boolean } | { id: string; ok: false; message: string };
// ipc
'brain:readers': { args: [connectionId: string]; result: BrainReaders };
'brain:access': { args: [brainId: string]; result: AccessList };
'brain:giveAccess': { args: [brainId: string, ids: string[]]; result: AccessGiven[] };
```
- `readers`: an Azure DevOps project gives `{ everyone: '<org>/<project>' }`. A GitHub person's account gives `{ invited: true }`. An organization reads `default_repository_permission` of `GET /orgs/<o>`: `none` → invited, another value → everyone, absent or a failed call → unknown (the owner's name).
- `access`: per project repo `GET /repos/<o>/<r>/collaborators?affiliation=direct` and `/teams`; the brain's repo itself is not one of them. Yourself is left out. `has` comes from the same two calls and `/invitations` on the brain's repo. `write` is the `push` permission or higher. `pageUrl` is `https://github.com/<o>/<repo>/settings/access`.
- Give: `PUT /orgs/<o>/teams/<slug>/repos/<o>/<repo>` or `PUT /repos/<o>/<repo>/collaborators/<login>`, with `{ permission: 'push' }`; a collaborator answer with a body means invited. Someone who has write or more is not sent again, so a higher right is never lowered.

- [ ] **Step 1: Failing tests, `brainAccess`:** a team and a person on two repos are one row each with both repo names; no repos gives `noRepos` and no call; 403 or not-found on every repo gives `cannotList`; one refused repo leaves the others' rows; `unauthorized` and unreachable throw; the four `readers` cases; one failure among three gives three results in the order asked; an outside person gives `invited: true`; someone with admin gets no PUT.
- [ ] **Step 2: Failing tests, handlers:** `brain:access` and `brain:giveAccess` refuse a brain that is not `sharedOnGithub`, and anyone but the keeper; an id that is not in a list read anew is `ok: false`, `Not one of this project's people any more`, with no call for it; ids are deduplicated.
- [ ] **Step 3: Run**; expected: FAIL. **Step 4: Implement. Step 5: Run** both files, typecheck, lint; expected: PASS.
- [ ] **Step 6: Commit** `Brains: who can read a GitHub brain, and giving the project's people access`.

### Task 5: The guide on screen

**Files:**
- Create: `src/renderer/components/brain/share/ShareAccess.tsx`, `ShareAccess.test.tsx`, `ShareWhere.tsx` (the "Where it lives" step, out of `ShareGit.tsx`)
- Modify: `ShareGit.tsx`, `shareWait.ts`, `SharingControls.tsx`, `ShareDialog.test.tsx`, `ShareGit.test.tsx`, `src/renderer/test-helpers/fakeApi.ts`, the stylesheet that holds `.brain-share-where`

**Interfaces:**
- Consumes: Task 4's channels, `cannotCreate`, `githubRepoName`, `sharedOnGithub`.
- Produces: `ShareAccess({ brainId, onDone }: { brainId: string; onDone: () => void })`.

Copy, exactly:
- Radios: `With the project` (beside it `<org>/<project>`, or `github.com/<owner>`; and `Shellie makes a private repo` for GitHub, `Shellie makes a repo` for Azure DevOps), `Somewhere else`, and under that `Company brain home (<org>)` when set up, and `A repo I made (GitHub or another git host)`.
- Readers: `Everyone with access to <org>/<project> in Azure DevOps can read it.`; `Everyone in <owner> can read it.`; `People you give access can read it, and anyone <owner> lets read all its repos.`; `People you give access can read it.` While it loads, or when it fails: the "unknown" line.
- GitHub name that changes when cleaned: `It will be called <name>.` under the field; Continue is disabled when nothing is left.
- `cannotCreate`: the message as an alert, and the button `Use a repo someone made`, which goes to the address field and keeps the typed name.
- Access: heading `Who can use this brain`, `From the repositories of this project`, per row `can write to <a>, <b>` or `can only read <a>`, `has access`, `invited`; a note `They can also change the brain. People outside the organization get an invitation from GitHub.`; buttons `Give access to <n>` and `Not now`; after a try each row shows `Access given`, `Invitation sent` or its message, and the button is `Try again for <n>`.
- `noRepos`: `This project has no repositories in Shellie yet. Give people access on GitHub.`; `cannotList`: `GitHub does not let your account list these people. Give them access on GitHub.`; both with a link `Open on GitHub`.
- Keeper's sharing line: button `Give people access`, only when `sharedOnGithub` and the keeper is me.

- [ ] **Step 1: Failing tests, guide:** `With the project` is checked for Azure DevOps, for GitHub, and with a company home set up; `Somewhere else` shows its choices and picks the company home when there is one; the readers line for each case; the cleaned name; `cannotCreate` and its button; sharing calls `brain:share` with `home: 'customer'`; a card closed and opened again during a share, and after `cannotCreate`, shows the same; focus goes to the step that opens.
- [ ] **Step 2: Failing tests, access:** writers ticked, readers and those who have write not; the count on the button, disabled at 0; one failure of two, then a second press sends only that one; no call to `brain:giveAccess` before a press; `noRepos`, `cannotList` and a rejected `brain:access` with `Try again`; it shows after a GitHub share and never after an Azure DevOps one; the keeper's button opens it.
- [ ] **Step 3: Run**; expected: FAIL. **Step 4: Implement**, checkboxes and radios with labels, results in an `aria-live="polite"` region. **Step 5: Run** the renderer tests for `components/brain`, typecheck, lint; expected: PASS.
- [ ] **Step 6: Commit** `Brains: Share starts with where the project lives`.

### Task 6: Telemetry and the change note

**Files:**
- Modify: `src/main/brain/brainHandlers.ts`, `src/main/brain/share/BrainSync.ts`, `src/shared/brainShare.ts`, `docs/telemetry.md`, their tests
- Create: `docs/changes/2026-12-22-brain-where-the-project-lives.md`

**Interfaces:**
- Produces: `hostKind(remoteUrl: string): 'azure' | 'github' | 'other'` in `shared/brainShare.ts`.

- [ ] **Step 1: Failing tests:** `hostKind` for dev.azure.com, visualstudio.com, github.com over https and ssh, and gitlab; `brain.share` and a git home's `brain.sync` carry `host` (a share that ended before an address is known takes it from the chosen home); `brain.access` is `{ given: <n>, invited: <n>, failed: <n> }`, once per press; no event holds a name, address or login.
- [ ] **Step 2: Run**; expected: FAIL. **Step 3: Implement**, and update `docs/telemetry.md` for `host`, `cannotCreate` and `brain.access`.
- [ ] **Step 4:** Write the change note in the form of the others: the spec, how it works, verified (tests only for now), known gaps (organization teams, invitations and "no access" unseen; hand-made repos are not found by themselves).
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npm run lint`; expected: all PASS.
- [ ] **Step 6: Commit** `Brains: count where a brain is shared; change note`.

### After the tasks (the controller, not an agent)

In the dev app, two data folders, on `unreliablewitness/Shellie` and under `UnreliableWitness`: share, find and join; light and dark; 960 × 600 and full screen. Write what was seen in the change note.
