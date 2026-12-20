# The project in the brain: a clean-up

A quality clean-up of the code that shipped in steps 1 and 2a (`2026-12-20-project-in-the-brain.md`, `2026-12-21-project-join.md`). Four reviewers read the code for reuse, simplification, speed and where things live; their findings were merged into one list and applied in four commits. Nothing a person sees changes, and no test's assertion about behaviour changed. Only speed did.

## One definition each

- Shellie's pages are defined once, in `src/shared/shelliePages.ts`, a module with no imports: the two paths, the two types, `isShelliePagePath`, `isShelliePageType`, `isShelliePage` and the words for each kind. `brain.ts` and `projectPages.ts` re-export from it. The second copy of the types in `brain.ts`, and the test that kept the two copies equal, are gone. Health, the tidy, the ontology pass, the guard and the project check use `isShelliePage` instead of their own filters.
- A repository's identity: `checkAddress` now returns the identity with the clean address, and `identityParts` gives the owner, the name and the path. The page name, the folder name, the display name and the window's names use it. The save's second refusal "is not a git remote address" could never happen and is gone. `fetchableAddress` reads the scheme, user and host from `remoteParts` instead of its own three patterns. It refuses a user part with any `@`-separated piece that starts with `-`, so an address whose host starts with `-` after a second `@` (`ssh://x@-y@host/p`) is refused too.
- The Project view gives each repository its `identity`. The window no longer works it out again in five places, and the relate pass uses it too.
- Reading Shellie's pages moved from `propose.ts` to `src/main/brain/project/pages.ts`. Reading remotes moved to `src/main/projects/remotes.ts`, with one `remotesOf` for the Project view, the fetch queue and the join. The Project view builds its map of what is here once and takes the proposals from it.
- The tracker comparison moved out of Health's check into `src/main/projects/projectTracker.ts`. It stays in main, not in `src/shared`, because it needs `organizationOf` from main. The project check was renamed to `src/main/brain/project/health.ts`.
- `src/shared/repoRemoval.ts` was renamed to `src/shared/workAtRisk.ts`. `workAtRisk`, `ShownWork` and `seenRefusal` moved to `src/main/projects/workAtRisk.ts`. `seenRefusal` takes `moreThan` itself. The repository registry uses `openTasksRefusal` for its open-task sentence when it keeps or removes; the removal's sentence now reads like the others ("api has 1 open task. Finish it first.") instead of "Repo still has 1 open task(s); finish them first". The handler refuses with that sentence first, but the registry's can still reach a person: when a task is opened between the check and the confirm of a removal of a folder of their own.
- Words in one place: `ROLE_WORDS` and the window's `trackerWords` in `projectPages.ts`; `fieldWords`, `repositoryPageStem` and `isBranchName` there too; one `NOT_FETCHABLE` sentence; `isUnderWay` for "waits or is fetching" in eight places.

## Existing helpers

- `withTimeout` and `mapLimit` from `src/main/async.ts`, `dayKey`, `plural`, `errorMessage`, `pathExists`, `lastPart`, `redact` from the scrub, and `headText` from the guard replace local copies.
- Page splitting is `split` from `projectPages.ts`, for the save and the merge.
- The join's two clones share one `signInEnv`.
- One `serial()` lock in `src/main/async.ts` for the fetch queue and the waiting clones, and one `andList` in `src/shared/text.ts`.

## Leftovers

- Unused re-exports and aliases are gone (`PROJECT_CHANGED` from the join, `ownName` from the Project view, `titleName`, the relate re-exports, `projectView()` used only by tests, two type re-exports).
- The fetch queue's `switchToManaged` and the project handlers' `keep` are required. Tests pass stubs.
- The join's `seen` is the hash alone. The brain's commit was in it but never compared, so the `rev-parse` that read it is gone too.
- The window no longer cleans error messages the preload already cleaned. The test helper's fake api cleans them as the preload does.

## Fewer git processes

Windows starts processes slowly, so each of these counts.

| Where | Before | After |
| --- | --- | --- |
| A launch with fetches of two projects waiting and three registered repositories | 6 remote reads | 3 |
| The Project view, the fetch queue, the join and "Let Shellie keep it" reading the same folder while its git settings file is unchanged | one `git remote` each | one, shared |
| The guard after a brain job that changed 7 pages | 9 (two statuses, one `git show` per page) | 2 (one status, one `cat-file --batch`) |
| What removing a repository with 6 branches would lose | 11 | 6, whatever the number of branches |
| A relate pass over two repository folders | 8 | 6 (the settings file is found once) |
| Five brain changes while the Project view is open but hidden | 5 view reads and 5 suggestion reads | 5 view reads (the header's "Describe the project" follows them; their remotes come from the cache), no suggestion read; one when it shows again |
| Fetch progress: three steps of one fetch in the Project view | 4 `project:fetchStates` asks | 1 (each event carries the states) |
| Get started with two connections and two fetch events | 6 asks | 2 |

Also: the Project view reads the bot pages alongside the remotes, not before them; the before and after fingerprints of a relate pass run eight at a time and stop at the first difference; the reads `workAtRisk` makes run at once.

The remote cache (`RemoteCache` in `remotes.ts`) is made once in `src/main.ts`. It keys by folder. With each kept read it stores the stamp (file, time written, size) of the folder's git settings file, where `origin` lives: `<folder>/.git/config`, or for a linked worktree the main clone's `config` its `.git` file's `gitdir:` and `commondir` name, found without starting git. Every hit stats that file; a changed stamp (a `git remote set-url`, an edit by hand) or a failed stat (a folder deleted or moved) reads again at once. A folder whose settings file cannot be found is never served from the cache. A kept read lasts at most 30 s, a failure is never kept, and `repos:changed` clears everything. A read under way is shared: the cache owns its git's abort, each reader keeps its own time limit and its own sentence, and the git is stopped only when every reader waiting for it has given up. The queue's reads of folders no record has (one it fetched, a clone to adopt) still go to git directly.

While the Project view is hidden its view is still read on every change of the brain, so the header's "Describe the project" follows a page that arrives by sync. The cards keep what they last showed, and the suggestions are read once when the view shows again.

The guard reads the changed pages' last commit with one `git cat-file --batch`, not the `git grep -l` the list suggested: a grep for the type would miss a type written with YAML escapes, and the batch gives the exact text, parsed as before. A path with a line break is read on its own. Only pages (`.md`) and the module are read: a changed file under `wiki/` that is not a page is no longer read from disk (it was read and then ignored).

Tests pin each count with a fake that records the commands.

## Skipped, and why

- `writeRepositoryPage` without its own null-role refusal (C3): the form's check then says "The repository page was not written because…", and a test pins "Role must be…".
- `identityOfPageText` in the merge (A2): it is exported beside `pageIdentities`, but the merge's own front matter reader drops a byte-order mark and the page reader does not, so a page with one would be told apart differently.
- `useLiveQuery` for `useProjectFetches` (B6): it gives null without a connection and after a failed first read, where the hook gives "no fetches", and it cannot take the states from the event.
- The other `andList` copies outside this code.

## Known gaps

- The remote cache trusts the settings file's stamp: a change that keeps the same file, time and size would be missed until the 30 s are up. git rewrites the file through a rename, so its own changes always show.
- A relate pass finds a folder's settings file once. A folder whose `.git` file is pointed elsewhere during the pass is still caught by its status, not by the settings hash.
- Not run in the real app.
