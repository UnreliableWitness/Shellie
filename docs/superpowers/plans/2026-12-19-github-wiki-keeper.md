# The Wiki keeper for GitHub projects, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Wiki keeper (a merged pull request updates the wiki) works for GitHub projects. It is the last bot of GitHub projects step 4.

**Architecture:** A GitHub wiki is a git repository (`https://github.com/<owner>/<repo>.wiki.git`) with no API. The GitHub `wiki` part keeps a clone per repository under Shellie's data folder, reads pages from it, and saves by commit and push; a rejected push is a conflict. The bot picks the wiki of the merged pull request's repository on GitHub (Azure DevOps keeps the project's wiki).

**Tech Stack:** Electron, TypeScript, Vitest; git through the existing `GitClient`/`Platform` spawn and `createGitAuth` (the project's token as an `http.extraHeader` for matching github.com https remotes). Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-16-github-projects-design.md`, section "Bots: the Wiki keeper"; step 4's short design `docs/superpowers/specs/2026-12-17-github-projects-step-4-bots-design.md` (last paragraph).

## Global Constraints

- Azure DevOps Wiki keeper behaviour unchanged: same requests, same pages, same notes.
- The token reaches git only through the environment header (as for task worktrees); never in a URL, a log, or a file. The clone's remote URL has no credentials.
- Clones live under the app's data folder (`app.getPath('userData')`/`SHELLIE_USER_DATA`), e.g. `<data>/github-wikis/<owner>/<repo>`; never inside a person's repository.
- UI text: plain short sentences, no em-dashes. Change note `docs/changes/2026-12-19-github-wiki-keeper.md`; nothing in CLAUDE.md except the GitHub bullet.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests (`npx vitest run <files>`); `src/main/test-helpers/trackerParts.ts` when part methods change. Git tests use real temporary repositories (see `src/main/test-helpers/gitRepo.ts`), a bare repo standing in for `<repo>.wiki.git`.

## Review Focus

- Two computers saving the same page at once: one push wins, the other gets `saved: false` (conflict) and the bot does what it does on Azure DevOps.
- A repository whose wiki is switched off, or switched on with no pages yet: a plain note, no retries every look, no blame on the sign-in.
- A stale or broken local clone (interrupted fetch, someone force-pushed the wiki): the part recovers by fetching and resetting to the remote, never by asking the person.
- Page names with spaces, slashes and non-ASCII: GitHub wiki file names (`My-Page.md`, `Folder/Page.md` is not a sub page on GitHub: pages are flat) map to page paths and back the same way every time.
- Issue `#3` merged PRs in two repositories: each updates its own repository's wiki.

---

### Task 1: The GitHub wiki part

**Files:** Create `src/main/trackers/github/wiki.ts` and its test; modify `src/main/trackers/GitHubTracker.ts`, `src/main/trackers/Tracker.ts` (only if the part's types need neutral names: `AdoWiki`/`AdoWikiPage` used as part types should become neutral aliases with the same fields), the tracker registry wiring for the data folder and git, `src/main/test-helpers/trackerParts.ts`.

- `wikis(place)`: the project's repositories (the scope's repos) whose wiki is switched on (`GET /repos/o/r` → `has_wiki`), each as a wiki `{ id: repo, name: '<repo> wiki', type: 'codeWiki', repositoryId: repo, ... }` (fill the other fields the neutral type needs sensibly).
- The clone: on first use `git clone --no-checkout`-free plain clone of `https://github.com/o/r.wiki.git` into `<data>/github-wikis/<owner>/<repo>` with the auth env; afterwards `git fetch` + `git reset --hard origin/<default>` before each read and before each save. A clone that fails with "Repository not found": ask the API whether `has_wiki` is on; on → a `TrackerError` whose message is "This repository's wiki has no pages yet." (kind `http`, a recognisable hint), off → "This repository's wiki is switched off."; else the git error as `unauthorized`/`unreachable` as fits.
- `wikiPages(place, wikiId)`: every `*.md` (and `.markdown`) file in the clone as a page path: `/<name with '-' shown as ' '>` with folders kept (GitHub pages are flat by name; keep the folder in the path so saving writes the same file). `Home.md` is `/Home`. Pick one mapping and keep it reversible; test it.
- `wikiPage(place, wikiId, path)`: the file's text and as ETag the file's blob id at the fetched head; null when there is no such file.
- `saveWikiPage(place, wikiId, path, content, {etag, comment})`: fetch + reset; if the file's blob id differs from `etag` (or exists when etag is null) → `{saved:false}`; else write, `git commit -m <comment>` with author = the person (`<person> <bot@shellie.invalid>`), push; a rejected (non-fast-forward) push → fetch + reset and `{saved:false}`; success → `{saved:true, url: https://github.com/o/r/wiki/<Page-Name>}`.
- One save per clone at a time (a per-repo promise queue in the process).

- [ ] Tests with a local bare repo as the wiki remote (inject the remote URL for tests): pages listed, read, save ok, save conflict by ETag, save conflict by a concurrent push, no-pages and switched-off messages, recovery from a broken clone (delete `.git/index`, or a remote force-push). Commit.

### Task 2: The Wiki keeper on GitHub

**Files:** `src/main/bots/merged/merged.ts`, `prepare.ts`, `prompt.ts` if it names the wiki, `src/shared/bots.ts` (the GitHub gate `WIKI_NOT_YET` or similar and its uses in main and renderer), `src/main/bots/scheduler.ts` (the `notYet` filter), bot screens that show the gate, tests.

- `wikiOf(d, place)` gains the merged pull request's repository: on GitHub (the wiki list's entries have `repositoryId` = repo) pick the wiki whose repository is the PR's; no such wiki → the PR is skipped with the part's note ("This repository's wiki has no pages yet." / "switched off" / "This repository has no wiki."). Azure DevOps keeps `projectWiki` or the first.
- `lookMerged` no longer bails out for the whole project when one repository has no wiki on GitHub; it notes per repository.
- Remove the GitHub gate for the Wiki keeper: the crew offers it, the scheduler runs it, the card loses "comes in a later release".
- The bot's prompt and notes say "wiki" neutrally; links go to the GitHub wiki page.

- [ ] Tests: a GitHub project with two repos, one with a wiki and one without, merged PRs in both: only the first updates its wiki, the second notes; Azure DevOps tests unchanged. Commit.

### Task 3: Change note and design

- [ ] `docs/changes/2026-12-19-github-wiki-keeper.md`; in the parent design add "What the Wiki keeper left" (if anything) and mark step 4 complete; CLAUDE.md GitHub bullet: all bots, Wiki keeper included. Commit.
