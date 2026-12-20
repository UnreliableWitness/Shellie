# The project in the brain, step 2a: join

Step 2a of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-21-project-step-2-join-and-preflight-design.md`, section 2a; plan `docs/superpowers/plans/2026-12-21-project-step-2a-join.md`; parent design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`). A new colleague pastes a link, signs in once and has the project: the tracker connection, the brain and the repositories on disk. Step 2b, the computer check, is not built.

## The spec it followed

- Get started offers "Join your team's project" beside "Start a new project". The join is one screen: the link, the sign-in, the project read from the brain's project page, the connection, the repositories, Set up.
- A repository that is on this computer is used where it is. One that is not is fetched, three at a time, each with a percentage and a Cancel. A fetch that fails leaves no half folder.
- The project page is the definition. A link names no tracker.
- Nothing changes for people who do not join or fetch.

## How it works

Fetching a repository (`src/main/projects/fetchRepository.ts`, `projectFolder.ts`):

- A repository goes into `<data>/workspaces/<project>/repos/<name>`. The project part is a short slug of the project name. The name is the slug of the repository's own name. On a clash it is `<owner>-<name>`, then `<name>-<6 hex>`. A name that could look like a temporary folder or a worktrees folder is changed.
- The clone goes into `<name>.fetching-<8 hex>` and is renamed when it is complete. Git's long-paths setting is on. A failed or cancelled fetch removes the temporary folder. Leftovers are cleaned only when they match the exact pattern of this folder and are not a registered repository.
- Progress is read from git and never goes back. A fetch that worked ends at 100. A stall timer ends a fetch with no output for five minutes. There is no fixed time limit.
- Only https or ssh addresses are fetched. Local paths, `file://`, `git://`, `ext::`, a leading dash, a host that starts with a dash (ssh would read it as an option), a space and an address with a password are refused before git runs.
- A folder that took the chosen name before the fetch started is left alone: the queue adopts it when it is this repository's clone, else picks another name. Only when no name can be chosen does the row say "Shellie could not find a free folder name for this repository. Try again." No sentence asks the person to act inside Shellie's data folder, and no message names a data-folder path.
- The sign-in reaches git through the environment (a header scoped to the address, or ssh with no prompt), never through the address. A token is scrubbed from every message.
- Failures are named in plain words: not signed in, not found, unreachable, no room, and for ssh a refused key or an unknown host key.
- When the page's default branch is not in the repository, Shellie clones the remote's own default branch and says so. An empty repository fails.
- A fetched repository is a normal record with `managed: true`. Shellie writes no file into it.

The fetch queue (`src/main/projects/FetchQueue.ts`, `projectHandlers.ts`):

- Three fetches run at once and one per repository. The list is kept in `project-fetches.json`, so a fetch survives a restart: a waiting one waits again, a half one starts again, and one that finished but was not registered is registered.
- The window sends identities only. Main reads the addresses and default branches from the brain's pages.
- A repository already on this computer by its remote, under any connection or none, is not cloned again. It answers "It is already on this computer".
- The queue stops a connection's fetches when the connection is removed or its last brain is deleted. A fetch that finishes after that is not registered, and its clone is removed (the project's folder name went with the connection, so nothing would find it again).
- At start, before any fetch runs, every `<name>.fetching-<8 hex>` folder in any project's `repos` that no record has is removed: a temporary folder whose removal did not finish before a quit does not stay.
- A clone registered under a connection that was removed keeps its record (without a project). When the connection is added again its project gets a new folder name, and the clone in the old folder is found by its git address and used where it is ("It is already on this computer").
- No dream starts in a repository while a keep of it waits or runs (`FetchQueue.keeping`, checked by the dream scheduler).
- Events carry the connection id only. The window sees identities, never folders.

A connection made from the project page (`src/main/projects/connectionFromProject.ts`):

- Azure DevOps: the organization and project from the page. GitHub: the owner's kind and the board are read once signed in.
- A preview is dry. It says there, needs a sign-in, would be made, several match, or refused. Only the join makes anything.
- It never makes a duplicate. It looks again just before saving, with the values that would be saved. Two matching connections give `several` and nothing is made. A GitHub page without a board matches any connection of that owner.
- An organization or owner that is not a plain name is refused. A GitHub board the sign-in cannot see (a missing scope, single sign-on) is refused with a sentence that names what is missing. A board-less connection is made only when the board list came back and the number is not in it.
- A stored token is tried only against its own connection's address.

The join (`src/main/brain/share/join.ts`, `joinWaiting.ts`):

- Each join screen has its own waiting clone of the brain, kept under a key. The clone is read for the preview and handed to the join, which moves it into `brains/` or removes it. A screen that closes abandons its clone. A start removes every clone left by an earlier run.
- The join acts only on what was shown. The preview gives a token (`seen`) built from the clone's commit and the tracker, project name and every repository's identity, address, branch, role and problem count. A join with another token fails with "The project changed since you looked. Look again." and the screen looks again.
- Two joins of one link in two windows do not take each other's clone. A screen that comes back during a join follows it and makes no second clone.
- A connection the join made is removed again only when the join failed and nothing uses it (no repository, task, brain, bot setting or fetch). Otherwise it stays and the sentence says so.
- The brain is recorded under the page's connection and project. When `origin.json` names another project, the preview says so and the page wins.
- The left-out list moved from the window's local storage to main, so the join and the Project view share it.
- A brain with old skills or no project page joins as before: the project must be connected first, and the screen says why. The Teams-folder join is unchanged.

The join screen (`src/renderer/components/brain/join/JoinProject.tsx`):

- It shows the project, the tracker in words ("GitHub: acme, board 3"), the connection ("Will be added" or "Here"), one row per repository (role, here or will be fetched, a problem), an untick to leave one out on this computer, and the bots as a line. Nothing is switched on.
- A sign-in for the tracker is asked in the screen: a token field for Azure DevOps, the GitHub sign-in or a pasted token for GitHub. A connection made with the GitHub sign-in in Shellie is saved as made with a sign-in, a pasted token as a token (the window cannot claim it; main sets it).
- A page that does not fit its form shows its problems and no Set up.
- After Set up the screen stays and shows each fetch with its state, Cancel and Try again. Fetching goes on when the person leaves. Each row is the Project view's own fetch part (`RepositoryFetch`, `useProjectFetches`), so both screens use the same words, and a refused request shows in plain words, never Electron's "Error invoking remote method".

Get started (`GetStartedScreen.tsx`, `onboardingState.ts`):

- Two ways side by side while nothing is started: "Join your team's project" and "Start a new project". A person who has started sees the flat steps.
- The repository step ticks when fetches run and reads todo for a cancelled one.

The Project view (`RepositoryFetch.tsx`, `repoRemoval.ts`):

- A repository card that is not on this computer has Fetch, then its state and percentage with Cancel, or the reason and Try again. A quiet line above the cards says "Fetching 2 repositories".
- "Let Shellie keep it" on a repository in the person's own folder fetches a clone and switches the record to it. The record keeps its id, so settings, tasks, cost and brain links follow. The old folder is left alone and named.
- Removing a managed repository asks in place and deletes Shellie's copy. An own folder is only forgotten, as before.
- Every loss is named before the question, including a worktree of the clone in another folder (it stops working; its uncommitted files are counted): uncommitted files (every untracked file counted), an uncommitted `.shellie.yml`, commits on no remote, commits on a detached HEAD, stashes, ignored files that look like settings (`.env`, `.env.*`, the `copy:` sources, names only), and finished tasks' worktrees with changes. A read that fails says so and is not shown as "nothing". A removal that stopped half way says that part is already deleted.
- The check runs again at delete time against what was shown (`seen`). More than was shown refuses with a sentence. Less is fine.
- Dreams and bots are respected. A running dream, or one with a result or an opened branch in the folder, refuses a removal or keep ("Finish or discard the dream first"). A running dream is stopped first and the removal waits for it. Open tasks, unfinished tasks, terminals in the folder and a bot's run refuse as before. An open task counts also when the repository is one of its second workspaces (`usesRepo`, through `activeWorkspaces`), and a second workspace's worktree in the folder holds it: for a removal, for "Let Shellie keep it", in `RepoRegistry.remove` and in `switchToManaged`.
- Every git read uses `--no-optional-locks`.

Telemetry (`docs/telemetry.md`, checked against the code on 2026-12-21): `project.fetch` (`outcome`, `duration`), `repo.removed.deletedCopy`, and the `brain.screen.action` values `project-fetch`, `project-fetch-again`, `project-fetch-cancel`, `project-keep` and `project-keep-confirm`. The join itself still reports through `brain.join`. `brain:previewJoin` and `brain:join` are in the private-error list. Never a project, repository, folder, address or sign-in name.

## What was verified

- Unit and component tests for each part, written first for the fetch, the queue, the connection, the join and the removal; most review fixes came with tests that fail on the old code. A real git server is used for the join tests and a fake git for the queue.
- A fetch of a repository with a file deeper than 260 characters (made only in git, so the source needs no long paths) checks it out with long paths on; it runs on macOS and on Windows CI.
- The final review's fixes came each with a test: second workspaces refusing a removal and a keep, a worktree elsewhere named, the dream held during a keep, the temporary folders swept at start, a gone connection's clone removed, a folder in the way renamed, a host with a dash, the sign-in's `way`, and the join row's plain error.
- The last full suite run, after the removal fixes: 11181 tests passed. Typecheck and lint were clean in the parts touched.
- App walk: see the pull request.
- Each task was reviewed by a second agent, and Task 4 was reviewed again. Every Critical and Important finding was fixed.
- Not verified: Windows beyond CI (long paths, in-use folders, ssh agents); a real fetch of a large repository; the 960 × 600 view and light and dark of the join screen and the Project view's fetch cards.

## What the app walk found, and what was fixed

The tester walked the app on 7377d416. Each fix came with a test:

- The join did not notice a project that changed between the preview and Set up. It took the waiting clone without fetching, so `seen` always matched. Now Set up fetches the waiting clone first, with the clone's sign-in and a 30-second limit. A fetch that fails goes on with what was shown and says nothing. Only the pages part of `seen` is compared, so a member's unrelated commit does not refuse the join. Pages that differ refuse with "The project changed since you looked. Look again.", and the screen shows a Look again button beside it.
- Sharing a brain to an Azure DevOps project failed with 400 ("project ID in the URI does not match"). `AdoClient.createRepository` sent the project name as `project.id`. It now looks up the project's id first and uses it in the address and the body.
- A repository left out at the join showed in the Project view as "Not on this computer" with Fetch. Now a page in the brain that is not on this computer has "Leave out on this computer" beside Fetch. A left-out one reads "Left out on this computer" with "Fetch after all", which also takes it off the list. One list in main serves proposed and existing pages.
- "Let Shellie keep it" counted an untracked `.env` without naming it. It now names untracked settings-like files. The kept record also keeps the repository's name (a managed record keeps the name it was given).
- Wording:
  - The join screen's title for a brain with a project page is "Join your team's project".
  - The GitHub sign-in line says GitHub once.
  - The lines shown after sharing no longer ask to add the project first.
  - A refused token at the join names Code (Read) and Work Items (Read).
  - A reopened join screen of the brain joined there shows no unfinished "has a brain already" step.
  - Get started's repository card says Shellie is fetching while it fetches, instead of proposing a `.shellie.yml`.
- From the re-walk on c9051791:
  - The line after sharing names "Join your team's project" for every kind of share.
  - A token refused at the join's first sign-in names Code (Read) and Work Items (Read). The connect screen keeps its own sentence.
  - A failed fetch offers "Leave out on this computer" beside Try again.
  - A repository with an open task says "Finish its open task first, then Shellie can keep it." instead of hiding the keep.
- From the re-review: `fetchableAddress` also refuses a user part that starts with `-`. Try again on a failed keep whose card can no longer be kept shows a plain sentence and asks main nothing.
- An empty `<name>.worktrees` beside Shellie's copy is removed when the last task worktree in it goes (Finish and Discard, through `removeWorkspace`).

## Rulings made without the owner

Each with what it costs if wrong.

1. A missing default branch falls back to the remote's own, with a note. A stale page must not block a join. Cost: a clone on another branch than the page says, until 2b flags it.
2. A joined brain is recorded under the page's connection and project, and the page wins over `origin.json`. Cost: a brain made for one project joins under another when someone rewrote its project page.
3. A preview is dry: it reports and makes nothing. Only the join makes a connection.
4. A GitHub page without a board matches any board of that owner, as Health does. Several matches make nothing. Cost: a person must pick, or remove a connection, when they have two boards of one owner.
5. A GitHub board that is gone, with the board list read, gives a connection without a board. A board the sign-in cannot see is refused. Cost: a token without a scope blocks the join until it is signed in again.
6. The waiting clones of an earlier run are all removed at start. Nothing can ask for them.
7. A repository already on this computer by its remote is used where it is, under any connection or none, and not relinked. Cost: a repository under another project is shown as here and not moved.
8. The page decides the Azure DevOps organization form. A name that is not plain is refused.
9. A connection the join made stays when something uses it, and the join fails with a sentence. Cost: a connection with its token is left after a failed join.
10. "Let Shellie keep it" keeps the old record's id, not a new record. Cost: none known; it keeps everything that is keyed by id.
11. A managed repository can be removed only with a confirmed delete (`deleteFolder`). A caller that did not ask cannot delete a folder.
12. "Unpushed" means a commit on no remote-tracking ref, so a branch with no upstream counts.
13. The join screen stays after Set up when the brain has a page, so the fetches can be followed. From Get started it also offers Continue.
14. Old skills and no project page are not told apart. One quiet line covers both.
15. The GitHub board is shown by its number, because the page holds no title.
16. A cancelled fetch offers Try again as well.
17. A person who started Get started sees no join card. Cost: a joiner with a connection already set up sees the flat steps.
18. The queue keeps one folder name per identity and decides it again at every ask. A name taken by a repository that arrived meanwhile is not reused.

## Known gaps

- The join's fetch of the waiting clone resets it to its upstream. A waiting clone has no local work, so nothing is lost, but a fetch that takes more than 30 seconds is cut and the join goes on with what was shown.
- Sharing to Azure DevOps makes one more request (the project's id) before it creates the repository.
- The empty worktrees folder is removed only on the paths that go through `removeWorkspace` (Finish and Discard). A background retry of a held folder, cancelling a setup and a dream's worktrees leave it.
- The Get started text for a fetched repository shows only while a fetch waits or runs.
- An empty `<name>.worktrees` folder stays beside a folder of the person's own after a discard (older behaviour; only Shellie's copy is tidied).
- The join screen's title reads "Join a brain" until the project page is read, then "Join your team's project".

- Closing the window or quitting leaves a waiting clone of the brain until the next start, which removes it.
- A quit between saving the connection and recording the brain leaves the connection, with its token, saved.
- A flicker of the repository step in Get started after a restart, until the queue has read the remotes. The hook also runs for people who dismissed Get started. A failed hand-off to the queue after the join is only logged, so a row can read "Waiting".
- Each fetch request first reads every repository's remote of the project (eight at a time, ten seconds each) while holding the queue's lock. A dead network drive can make an ask take about ten seconds.
- Shellie's no-prompt ssh setting overrides the person's own `core.sshCommand` during a fetch. On Windows this can bypass an ssh agent, so a clone that works in a terminal can fail here.
- The stall timer does not cover the sign-in step or one very large file. Cancel during the registration step does nothing.
- A clone that completed but was not registered (the app quit between the two) while its connection was removed stays under the old project folder: the next start drops the fetch, and a later connection of the same project picks a new folder name and does not look in the old one.
- Every removal question mentions the ignored files after `npm ci`, and a build writing ignored files between the question and the confirm makes the confirm refuse ("holds more work than Shellie showed"). Safe, but it may irritate.
- Repository and project pages of an untrusted brain clone are read through symlinks. Nothing is sent anywhere.
- Get started puts the join card after the agents card, not first as the spec says.
- The old folder can come back as a second record after a keep, when an agent works in it and the workspace detector finds it. The Project view then shows two records of one repository.
- A keep asked while a plain fetch of the same repository waits or runs is joined to that fetch. The card shows that fetch's result and does not switch.
- After a restart the keep's note that names the old folder is gone. A finished task's pending worktree clean-up still points at the old folder.
- The check for unpushed work runs one `git rev-list` per local branch, slow in a repository with hundreds. The question opens after that read.
- The Teams-folder join still needs the project connected first.
- `join.ts` is about 960 lines. Its project part could move to its own file.
- Nothing was tried on Windows beyond CI: long paths, in-use folders when removing, ssh agents, and the progress lines.
- The relations pass of step 1 and the brain terminal's access to the pages are still as step 1 left them.
- Step 2b, the computer check (needs, tool versions, the check before a task, editing sign-ins and bots in the Project view), is not built.
