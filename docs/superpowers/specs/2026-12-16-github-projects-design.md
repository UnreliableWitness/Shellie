# GitHub projects beside Azure DevOps projects: design

Date: 2026-12-16. Status: approved by the owner on 2026-12-16. Steps 1 and 2 are built.

## Intent

A project in Shellie is one connection to Azure DevOps today. The owner wants
a project to be able to live on GitHub as well: issues in place of work items,
a GitHub Projects board in place of sprints, GitHub pull requests and checks,
labels and the repository wiki. Every feature that works for an Azure DevOps
project should work for a GitHub project ("everything", in the owner's words).

In the same piece of work the time write-back to Azure DevOps goes away. The
owner: "we have never seen use for it".

## Decided by the owner

1. **A project is one or the other.** A connection is either Azure DevOps or
   GitHub. No mixing inside one project (for example work items in Azure
   DevOps with code on GitHub).
2. **Full parity** is the goal, reached in steps.
3. **Remove the time write-back** to Azure DevOps.
4. **A sprint on GitHub is an iteration of a GitHub Projects board** (the
   board's iteration field). The board is picked when connecting.
5. **Approach B**: a neutral tracker made of parts, see Approaches.
6. **The repository is the "project" on a GitHub cost record.** The ledger
   and cost server record formats do not change; a GitHub customer's cost
   groups per repository.
7. **Merging closes the issue.** A pull request Shellie creates carries
   `Closes <owner>/<repo>#<n>`.

## Goals

- Connect a GitHub project, add its repos, and run the whole task loop on it:
  pick an issue, start, see the pull request and its checks, finish.
- Sprint and Home pages work from the board's iterations (Week needed nothing: it never used sprints).
- The bots (Triage, Brain keeper, pull request reviewer, CI fixer, custom
  bots, Wiki keeper) run on a GitHub project.
- AI cost stays attributed per work item, with no change to the cost ledger's
  record format or to the cost server.
- Azure DevOps projects behave exactly as before, apart from the removed
  time write-back.

## Non-goals

- One project using both providers at once.
- GitHub Enterprise Server. Only github.com.
- Milestones as sprints, and classic GitHub Projects.
- Estimates on GitHub. Issues have no hours fields, so a GitHub task has no
  estimate baseline; the estimate columns and the "against estimate" figures
  are hidden for it. Shellie's own measured time works as before.
- Creating GitHub check runs (that needs a GitHub App). Bots mark pull
  requests with commit statuses.
- Fixing CI that is not GitHub Actions. Other checks are shown, not fixed.
- Sharing a brain "through the project" for a GitHub project. The existing
  "own repository by address" way of sharing covers GitHub already.
- Changes to the cost server.

## Anti-goals

- GitHub pretending to be Azure DevOps inside the app (fake state names, fake
  iteration paths, fake policy objects).
- A regression for Azure DevOps projects while the interface is being split.
- Needing the `gh` command line or any other install on a colleague's
  Windows machine.
- A big-bang rewrite of the tracker before anything ships.

## Constraints

- The Tracker interface (`src/main/trackers/Tracker.ts`) has 60 methods, all
  typed as `AdoClient[...]`. `TrackerRegistry.client()` hands out the raw
  `AdoClient`, and `handlers.ts` builds an `AdoClient` directly in two places
  (`:970`, `:5121`).
- A work item id is a numeric string, unique inside a connection. About a
  dozen places rely on that (list under Work item identity).
- The GitHub sign-in that exists (`src/main/brain/share/`) is an OAuth App
  with the device flow, scope `repo`, one account per computer, and has never
  been run to approval on real GitHub.
- GitHub limits use per user: 5,000 REST requests an hour, and a separate
  GraphQL budget counted in points, with secondary limits on bursts. The
  pull request chips poll, so the GitHub side has to batch (one GraphQL
  query for all the tasks of a project), not ask per task, and the batch is
  sized in points.
- Windows is the release target; all git and process work stays behind
  `Platform`.
- No extra AI cost and no paid infrastructure.

## Approaches

**A. GitHub dresses up as Azure DevOps.** A `GitHubTracker` fills the 60
existing methods and returns Azure DevOps shapes. Fastest to a first screen,
nothing else changes. Every mismatch is hidden in a translation layer, and the
bots, which are written against Azure DevOps behaviour (tag revisions, status
numbering, policy types, ETags), would be the worst of it.

**B. A neutral tracker in parts (chosen).** The interface is split into parts
with their own plain types. Each provider implements the parts, and may say it
does not have one. The cost is one extra step first: Azure DevOps moves onto
the new parts with no change in behaviour. Each later step converts only the
part it needs.

**C. Drive GitHub through the `gh` command line.** Dropped: a separate
install and sign-in on every Windows machine, where onboarding has hurt
before.

The owner chose B: with full parity as the goal, the cost of A's pretending
grows with every step.

## The design

### The parts

`Tracker` becomes an object of parts. A part a provider lacks is `null`, and
the screens that need it hide or say so.

| Part | What it does | Methods today |
|---|---|---|
| `items` | list, search, details, types and states, start update, comments | 13 (15 less the two write-back ones) |
| `sprints` | current, one, list | 4 |
| `pulls` | find, create, list, a pull request's linked items, review comments, the pulse | 14 |
| `builds` | failed runs, steps, logs, the CI file | 6 |
| `marks` | marks on items and pull requests, and claims | 13 |
| `wiki` | list, read, save | 4 |
| `repos` | probe, repositories, members | 4 |

The types are Shellie's own, in `src/shared/`, with no Azure DevOps field
names. The points where the two providers really differ are settled here:

- **State.** An item's state is a display name plus a category: `todo`,
  `doing`, `review`, `done` or `removed`. Azure DevOps maps its state
  categories (Proposed, InProgress, Resolved, Completed, Removed). `review`
  counts as in progress but is never a target for "move to In Progress",
  which is how Azure DevOps "Resolved" behaves in Shellie today. GitHub: a closed issue is
  `done` (`removed` when closed as "not planned"); an open issue takes the
  category of its board Status option; an open issue with no board is `todo`.
- **Item details.** Title, description, acceptance criteria and repro steps
  as optional named texts, plus a list of extra label/value pairs. The
  `System.*` and `Microsoft.VSTS.*` names in `src/shared/naming.ts` move into
  the Azure DevOps provider. A GitHub issue gives title, body and labels.
- **Pull request status** is `open`, `merged` or `closed`. Azure DevOps maps
  active, completed, abandoned. The stored `PullRequestRef` and `PrPulse`
  keep reading the old words.
- **My vote** on a pull request is `approved`, `changes-asked`, `waiting` or
  none, replacing the Azure DevOps 10/5/0/-5/-10 scale outside the provider.
- **The pulse.** `PrPulse` (`src/shared/pulse.ts`) is already neutral. Each
  provider computes it. `src/main/pulse/prPulse.ts` moves into the Azure
  DevOps provider. GitHub computes it from check runs and commit statuses
  (CI), the pull request's `reviewDecision` and its approving reviews
  (review; reading branch protection needs admin rights, so `need` is null
  when GitHub does not say), `mergeable` (conflict) and unresolved review
  threads (unanswered). GitHub works `mergeable` out lazily and answers
  "unknown" at first: that keeps the last known value, never "no conflict".
- **Links.** Each provider builds its own web links (item, pull request,
  wiki page). The `_workitems`, `_git` and `_wiki` link building outside
  `AdoClient` moves into the provider.
- **Marks and claims.** See Bots.

`TrackerRegistry.client()` goes; nothing outside a provider holds a provider
client. The two direct `new AdoClient` sites become a provider's `probe`.

### Work item identity

A GitHub issue number is unique only inside its repository. Rather than
change the id, the *place* an item lives in does the work, and it already
exists: `WorkItemRef.project`, and `organization` + `project` on a ledger
record.

| | Azure DevOps | GitHub |
|---|---|---|
| organization | `https://dev.azure.com/acme` | `https://github.com/acme` |
| project (the place) | the Azure DevOps project | the repository name |
| id | work item id | issue number |

So the id stays a whole number, the ledger and the cost server records keep
their shape, and "customer = last part of the organization address" still
holds. What changes: every key that is `connection + id` today asks the
provider whether the place is part of it. Azure DevOps ids are unique in an
organization, so its keys stay exactly as they are; a GitHub key is
`connection + place + id`. Those are the time baseline key
(`timeHandlers.ts:37`), `time:sprint`'s map, the task-to-item matching in
the renderer (`homeView.ts:40`, `SprintScreen.tsx:154`), bot claims
(`BotStore.ts:312`), and `workItems:get`. Stored keys therefore need no data
migration.

Branch names keep `{id}`. Two issues with the same number from two
repositories starting a task in the same repository is possible only when a
task is started in a repository other than the issue's own; the branch name
then gets the usual "already exists" suffix.

### A GitHub connection

- `provider: 'github'`, `organizationUrl: https://github.com/<owner>`,
  `project`: the board's title, or the owner's name when there is no board.
- A `github` block: `owner`, `ownerKind` (organization or user), and an
  optional `board` with its number, node id, title, the iteration field's id
  and the Status field's id.
- The board is optional. Without one the `sprints` part is `null`: the
  Sprint and Week pages say "This project has no board" with a link to pick
  one, and Home lists open issues assigned to you.
- The stored field ids are a cache. The board's id, the Status options and
  the iterations are read live.
- The token is stored on the connection in `connections.json`, encrypted
  with safeStorage, like an Azure DevOps token.
- Several connections may share an owner (two boards of one organization).
  A connection without a board is allowed once per owner. (Since 2026-12-31 a project can be one repository, and then
  once per repository: `2026-12-31-add-project-design.md`.)

**Signing in.** Two ways on the connect screen:

1. *Sign in with GitHub* (first): the device flow of the existing OAuth App,
   asking for `repo`, `project` and `workflow`. The resulting token is saved
   on the connection. `repo` covers issues, pull requests, commit statuses,
   reading checks, Actions logs and the wiki's git repository; `project`
   covers reading the board and setting Status on start; `workflow` lets a
   person's own task push a change to `.github/workflows` (without it GitHub
   rejects the push, a dead end on a computer with no credentials of its
   own). The bots still refuse those files. The device flow has to be
   switched on for the OAuth App.
2. *Paste a token*: for an organization that restricts OAuth apps, which is
   common for company organizations. Same field as the Azure DevOps token,
   with the scopes it needs listed beside it. Classic tokens only:
   fine-grained tokens cannot reach every Projects board, and the probe says
   so when it is given one.

Either way, an organization with single sign-on also wants the token
authorised for it; the probe tells that case apart from "no access" and says
what to do.

The device flow and its store move out of `brain/share` to a shared place.
The shared-brain sign-in keeps working as it does (one account per
computer, scope `repo`); it is not merged with project tokens in this work.

**Git.** `createGitAuth` (`src/main/services/gitAuth.ts`) gets a GitHub
branch: for a repository linked to a GitHub connection, git gets the
connection's token as an `extraHeader` in its environment, the way brain
folders already do, with the computer's own credentials tried first. The
"with your Azure DevOps token" message gets a GitHub wording.

**Linking a repo.** `inspectRepo` links a GitHub remote to the GitHub
connection with the same owner; when several connections share that owner,
Add repo asks which project. The "Shellie links it once GitHub support
lands" line on Add repo goes. The GitHub card in `ProviderPicker` loses
"Soon".

**Onboarding.** Get started offers GitHub beside Azure DevOps (owner,
2026-12-16: "onboarding should also allow for github projects"). Choosing
the GitHub card leads to the GitHub connect step (sign in or paste a token,
pick the owner, pick a board or none), and the later steps (add a repo,
brain) work the same for both. A first run can end with a GitHub project
and no Azure DevOps connection at all. A GitHub remote under an Azure DevOps connection stays what it is
today (no pull request features).

### Items and starting a task

- The item list is the open issues of the project's added repositories;
  with a board, the board's items that are issues. Draft board items and
  pull requests on the board are left out. A board can hold issues of
  another owner's repositories; those are left out too.
- An issue whose repository is not added to Shellie is shown, with "Add its
  repository" in place of Start.
- Start begins in the issue's own repository; the repo picker still allows
  another of the project's repositories.
- Type: the organization's issue type when it has them, else none (shown as
  "Issue"). `branchType`'s `type === 'Bug'` also takes a `bug` label.
  Shellie draws its own icons for GitHub types.
- On start: "assign to me" adds the signed-in user as assignee. "Move to In
  Progress" sets the board's Status to the chosen option; the default is the
  option named "In Progress" (any casing), and the state override picker
  lists the board's Status options. Without a board there is nothing to
  move and the row is hidden. An issue that is not on the board yet is
  added to it first.
- Which Status options count as in progress: the one chosen for on-start
  and any option whose name contains "progress" are `doing`; an option
  whose name contains "review" is `review`. Others are `todo`, except an
  option named "Done", which is `done`.

### Pull requests

- Create: title, description, draft, and `Closes <owner>/<repo>#<n>` added
  to the description to link the issue (Azure DevOps links by work item
  id). GitHub closes the issue when the pull request merges into the
  default branch.
- A pull request's linked items: Shellie reads the issue references in the
  description itself, since GitHub's own "closing issues" list is empty for
  a pull request that does not target the default branch.
- Review comments are placed on a file, line and commit; the Azure DevOps
  "version" becomes a neutral "revision" (an iteration id there, the head
  commit here).

### Sprints

- An iteration of the board's iteration field: id, title, start date and
  length. `timeframe` is worked out from the dates. Past iterations come
  from the field's completed list.
- No team and no area path. `iterationPath` becomes the neutral sprint id
  plus name.
- Sprint items are the board's issue items whose iteration is the sprint.
  GitHub has no server-side filter the provider can rely on, so it pages
  through the board (100 items a page) and keeps the result for a short
  time; Sprint, Week and Home share that one read.

### Bots

- **Marks on items** are labels on GitHub and tags on Azure DevOps. A label
  that does not exist yet is created on first use. `parseTags`' `;`
  splitting moves into the Azure DevOps provider.
- **Claims.** Azure DevOps claims an item by writing a tag against the
  item's revision, and a pull request by status numbering. GitHub has
  neither. Creating a git ref is atomic on both, and the CI fixer and Wiki
  keeper already use `refs/shellie/bots/<id>/...` as locks. The `marks` part
  therefore offers `claim(key)`, `release(key)` and `staleClaims()`; the
  GitHub provider implements all three with refs, and adds the label after a
  won claim so people can see it. A bare ref has no age and no author, which
  stale claims and the bots' week view need, so a claim ref points at a tag
  object whose tagger and date carry them. This means a computer that runs
  bots needs write access to the repository, also for Triage. The Azure DevOps provider keeps its
  current tag and status mechanics behind the same three calls.
- **Marks on pull requests** are commit statuses with a `shellie-bot/<id>`
  context on GitHub.
- **Builds** are GitHub Actions workflow runs: failed runs, their jobs and
  steps, job logs, and the workflow file as the "pipeline file". The
  protected-file rules already refuse `.github/workflows`, so the token
  needs no `workflow` scope.
- **Team members** (the fixer's "team only" rule) are the repository's
  collaborators, compared by login. Listing them needs push access; when
  GitHub refuses, the fixer treats nobody as team and says why.
- `adoProject` in the bots becomes the neutral place. The two reads of
  `fields['System.Title']` use the neutral details.

### Bots: the Wiki keeper

- A GitHub wiki is a git repository (`<repo>.wiki.git`) with no API. The
  provider keeps a clone under Shellie's data folder, reads pages from it,
  and saves by commit and push.
- The neutral save takes the version it read and answers `saved` or
  `conflict`. Azure DevOps compares ETags; GitHub gets a rejected push.
- The wiki is the one of the merged pull request's repository. GitHub only
  creates the wiki repository once a first page exists; until then the bot
  reports "This repository's wiki has no pages yet" and does nothing. A
  missing wiki looks like a failed clone, so the provider asks the API
  whether the repository has its wiki switched on before it blames the
  sign-in.

### Removing the time write-back

- Gone: `Connection.writeTimeToAdo`, the switch in Settings › Project ›
  Time, `time:sync`, `writtenHours` and `syncError`, `planTimeWrite`,
  `syncTime` and `writeTimeFor` in `handlers.ts`, `updateItemFields` and
  `workItemTypeFields`, and the written/sync lines on the done task page.
- Stays: `itemEstimate`, because the estimate baseline recorded at task
  creation uses it (Finish screen, Week, Work items export).
  `closestMeasure` stays for `bookTime` and moves out of `timeWriteBack.ts`.
- Stored data: the field is dropped on read. The old boot migration that
  moved `writeTimeToAdo` from settings to connections now only removes the
  legacy setting.
- Moving an item to In Progress and assigning it on start is not write-back
  in this sense and stays.

### Around the edges

- The external-link allow-list takes `github.com`.
- Telemetry: the scrubber learns GitHub owner and repository names; new
  events (a GitHub connection made, sign-in way) go in `docs/telemetry.md`.
- "No tracker" is unchanged.

## Steps

Each is its own plan and pull request, releasable alone.

1. **Groundwork.** Remove the time write-back. Split `Tracker` into the
   parts with neutral types for `items`, `pulls` and `repos`, Azure DevOps
   only, no change in behaviour. Add the place to the item keys.
2. **GitHub project, core loop.** The connection (both sign-in ways), in
   Settings and in onboarding, git auth, repo linking, items, start, pull request create and chips, finish,
   cost attribution. The board is picked here but only Status is used.
3. **Sprints.** Neutral `sprints`; Sprint and Home from the board. Week needed nothing, as it never used sprints.
4. **Bots.** Neutral `marks`, `builds` and `wiki`; Triage, Brain keeper,
   custom bots, pull request reviewer, CI fixer, Wiki keeper, the bots' week
   view. The Wiki keeper is built last and as its own pull request: it is a
   bot like the others, but on GitHub it is the only one that works through
   a git clone, not the API.

Steps 3 and 4 each get a short design of their own when their turn comes,
because what step 2 teaches on real GitHub will change details.

## What step 1 left for step 2

Step 1 is built (pull requests #539, #540 and the tracker in parts). Its
whole-branch review named these as things the GitHub provider will need,
none of them a problem for Azure DevOps:

- `place` means two things today. On an `ItemKey` it is the item's own home
  (the repository on GitHub). The connection-wide methods (`items.search`,
  `types`, `typeStates`, `list`, `repos.probe`, `memberIds`) receive the
  connection's project (the board on GitHub). `itemKeyOf` in `handlers.ts`
  falls back to the connection's project, which would name a board as a
  repository: for GitHub the item's own repository must be required.
- `pulls.create` takes `workItemId: number | null`. `Closes
  <owner>/<repo>#<n>` needs the item's place: make it an `ItemKey | null`.
- `pulls.get` is filed with the bot reads but the task's pull request
  refresh uses it with a stored repository id: it needs a neutral form.
- Errors are still classed by `AdoError` (`kindOf` in `TaskPulseService`,
  `withConnection`, `SetupCheck`). A GitHub sign-in failure would read as
  "network" and never ask for a new token: a neutral tracker error first.
- Two notions of an item key: `ItemKey` (`{ place, id: number }`) and
  `itemKey()` (a string). One should derive from the other.
- Optional `provider` parameters that default to Azure DevOps (`homeStats`,
  `homeView`, `ProjectFacts`, `providerOfConnection`) become required.
- `verify` in setup reads "unreachable" for a GitHub connection.
- The test helper `trackerParts.ts` learns the parts' layout from the Azure
  DevOps class.

## What step 2 left for step 3

Step 2 is built (#544 and the connect pull request). The items above are done
except the test helper's layout (now a table, still checked against the Azure
DevOps class). Left for later, from its reviews and walks:

- `WorkspaceDetector` links an extra workspace only through Azure Repos remotes. (Done in step 3.)
- Home leaves GitHub projects out; its cost per project does not match GitHub
  records (project = repository). Step 3 brings Home from the board. (Done in step 3, except Home's pull requests.)
- The board read stops at 2,000 items; the pulse reads at most 50 review
  threads, 50 checks and 20 reviews per pull request.
- The Settings tree, the palette and the Project page still say "Sprint" and
  "Work items on start" for a GitHub project. (Done in step 3.)
- After "Add its repository" the person lands in the repository's Settings,
  not back at the issue. (Done in step 3, but the issue picked in the picker is not carried back.)
- Never seen for real: the device flow approved to the end, an organization
  owner, single sign-on, a missing `read:org`, unanswered review comments by
  someone else.

## What step 3 left for step 4

Step 3 is built (`docs/changes/2026-12-17-github-projects-sprints.md`). Left for later:

- Closed issues count toward the 2,000-item board read.
- Home's pull request lists (reviews, team reviews, my pull requests) are empty for GitHub projects. Done in step 4.
- After Add repo, the issue picked in the picker is not carried back to the New task screen.
- With several connections of one owner, a workspace is matched by the Shellie repository name.
- Week is unchanged. It never used sprints.

## What step 4 left

Step 4 is complete: the bots (`docs/changes/2026-12-17-github-projects-bots.md`) and, in its own pull request, the Wiki keeper (`docs/changes/2026-12-19-github-wiki-keeper.md`). Left for later:

- The Wiki keeper has not run on Windows.
- Pull requests from forks are left out of the bots.
- Each claim on GitHub takes 3 seconds more (the settle before the read-back).
- A summary may say "version 1003" (force pushes times 1000 plus position).
- A look in the seconds before GitHub records a force push may mark a rebased head as checked.
- `/user/teams` with fine-grained tokens is unknown.

## Checking it

- Step 1 is checked by the existing tests and one pass through an Azure
  DevOps project in the dev app (the test project `unreliablewitness/Shellie`).
- From step 2 on, a real GitHub project is needed: a repository with a
  Projects board that has an iteration field and a Status field. The first
  thing step 2 does is complete a real sign-in to approval, since that has
  never been done.
- Also checked on real GitHub at the start of step 2, because later steps
  rest on them: that the API creates a ref under `refs/shellie/...` and
  refuses a second create of the same ref; and whether listing an
  organization's boards and issue types needs `read:org` on top of
  `project`.

## Left to the builder

- The GitHub client's shape (REST and GraphQL over `fetch`, no new
  dependency unless one clearly earns its place).
- File layout under `src/main/trackers/` and the names of the neutral types.
- How the pulse batches its GraphQL query, and caching.
- Wording of new messages, following the app's plain style.

## Claude's calls (not the owner's)

- Both sign-in ways; classic tokens only; the `workflow` scope; token stored
  per connection; shared-brain sign-in left alone.
- Several connections per owner, and Add repo asking when they clash; board
  items of another owner left out.
- The board is optional.
- github.com only; no estimates on GitHub; Actions only for the fixer.
- Claims through git refs on GitHub, pointing at a tag object, and so write
  access for a computer that runs bots.
- The rule for which Status options count as in progress.
- Start defaults to the issue's own repository.
- Four steps, with short designs for steps 3 and 4 later.
