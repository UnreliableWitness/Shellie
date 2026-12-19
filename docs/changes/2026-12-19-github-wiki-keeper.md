# The Wiki keeper for GitHub projects

The last bot of step 4 of GitHub projects (design `docs/superpowers/specs/2026-12-16-github-projects-design.md`, section "Bots: the Wiki keeper"; plan `docs/superpowers/plans/2026-12-19-github-wiki-keeper.md`). The other bots came in `docs/changes/2026-12-17-github-projects-bots.md`. With this change a merged pull request of a GitHub project updates the wiki of its own repository. On Azure DevOps the Wiki keeper works as before.

## How it works

The wiki part (`src/main/trackers/github/wiki.ts`):

- A GitHub wiki has no API. It is a git repository (`<repo>.wiki.git`). Shellie keeps a clone per repository in `<data folder>/github-wikis/<owner>/<repo>`.
- The clone has no checked out files. Pages are read from git's objects, and a save makes its commit from objects too.
- The token reaches git only through the environment. It is not in the arguments, the remote address or the clone's settings.
- `Folder/My-Page.md` is the page `/Folder/My Page`. A space and a hyphen, and upper and lower case, are the same page. An existing page is saved to the file it already has.
- A save fetches first, then commits and pushes, only onto the commit it was made on. A lost push is a conflict. A save changes exactly one page, or it is refused.
- A broken clone is deleted and cloned again. One queue per clone keeps a fetch and a save apart.
- A page that is not UTF-8 is read but never saved.

The bot (`src/main/bots/merged/merged.ts`):

- The wiki is the one of the pull request's repository. Two pull requests `#3` in two repositories each change their own wiki.
- A repository is left alone, with no claim, no agent run and no counted failure, when its wiki is switched off, has no pages or has none in Markdown, when the repository is archived, or when the sign-in may not change it. The other repositories carry on.
- The bot's card and page then say so per repository: "Not for web: this repository's wiki has no pages yet."
- One repository that GitHub fails on is left alone in the same way, and so is one whose wiki git cannot reach. A refused sign-in or a reached request limit fails the whole look, because it is the same for every repository. So does no network when Shellie asks GitHub about the repositories.
- Pull requests from forks are left out, also after the merge: an outsider's text must not reach the agent or the wiki. `closed()` and `forBot()` leave them out as `open()` does.
- The whole pull request is read, however it was merged (`github/landed.ts`). GitHub names only the last commit a merge left. A merge commit and a squash began at their first parent. A rebase merge is a copy of every commit, with the author, author date and message kept, so the copies are followed back to the first.
- When it cannot be told for certain how a pull request was merged, the run says that the bot may have read only a part of it. This is so for commits pushed by hand, commits a rebase left out, and more than 100 commits. It is also so for a pull request stacked on one that was rebased earlier: the copies that the earlier merge left are not read again.
- "No pages yet" is remembered for an hour, so that wiki is not cloned at every look.
- When another page was saved first, the save is tried up to three times. After that the pull request is given back for later.
- A save the wiki refuses is that pull request's own failure, so it is not run again every hour.
- Closed pull requests are read up to 50 per repository (`github/pulls.ts`), not 50 in all, so a busy repository does not hide the others.

The "comes in a later release" gate is gone. The Wiki keeper is offered, added, tried and run in a GitHub project like any bot.

## Bot fixes that came along

Found in the app walk. They were already there, on Azure DevOps too:

- "Try again" works at once. The scheduler kept a target it had given back on a list in memory for an hour, and "Try again" did not take it off. This goes for every kind of bot. A failed build is now looked at right away too.
- "Try again" on an old failed run does nothing when a newer run of the same bot on the same target waits, is going or posted. It says "A newer run already handled this." and leaves the mark, so one click never pays for a second read or adds a passage twice. The button is not shown where Shellie knows it. This goes by the runs of this computer: a colleague's run is not known here.
- "The team this week" shows the bots that start on a merged pull request: which pull request, and whose computer. The marks hold no time, so a row stands at the moment of the merge. A run that is still going or failed has its mark too and shows as well. The newest 50 merged pull requests are read, in at most 10 repositories.
- The strip names the bot that is working from the first moment, and on GitHub the repository. It said "Triaging" for every bot until the run was recorded, and always for the Brain keeper.
- The page of a run that added a passage or made a page no longer says that a passage was on the page. It says what the change is.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`.
- `wiki.test.ts` runs real git against a local bare repository: reading, saving, conflicts, broken clones, refused names.
- `merged/github.test.ts` runs the bot over that wiki part with two repositories: own wiki, no wiki, no pages, archived, no write access, GitHub failing for one or for all, saves that meet.
- `github/landed.ts` was tried, read-only, on 360 merged pull requests of nine public repositories: merge commits, squashes and rebases were told apart, and two whose commits could not all be followed were marked as not certain.
- App walk: see the pull request.

## Rulings

- No checked out files: Windows cannot hold some page names (`What-is-this?.md`), and a checkout would then fail for the whole wiki.
- The commit's author is the signed-in GitHub login. The commit message names the bot, the pull request and the person.
- Reads within 10 seconds of a fetch use what it brought, because a run reads up to 150 pages with a call each. The read right before a save and the save itself always fetch, so a colleague's edit to another line of the page stays.
- The wiki is the pull request's own repository's, not one for the project.
- A repository whose wiki is switched off says "this repository has no wiki".
- A project without unread merged pull requests shows no such sentence, also when it has no wiki.

## Known gaps

- Not run on Windows.
- Git's error messages are recognised by their wording.
- GitHub shows wiki pages by name only, so `/A/Setup` and `/B/Setup` get the same address.
- A wiki that gets its first page later: the bot then also reads the pull requests merged before, back to its start date.
