# Bots: a bot that starts on a merged pull request and keeps the Azure DevOps wiki true

2026-12-16. Asked by the owner: "this bot should update the azure devops wiki documentation when a pull request was
merged that changes behavior", which the Make a bot page answered with "A bot cannot do that". The owner said to do
the screen (`2026-12-16-bots-make-form.md`) and this both, and to run unattended. The choices below are Claude's.

## What it is

Two new parts on the menu a bot is made of, and a ready-made bot that uses them:

- **Starts on a merged pull request** (`merged-pull-request`): once per completed pull request of the project,
  from the moment the bot joined the crew. Abandoned ones are left alone.
- **Reads the wiki, writes the wiki** (`wiki` as a read and as a write): the pages of the project's wiki in Azure
  DevOps, and at most one change to one page per pull request: a passage replaced, a passage added at the end, or
  one new page. Only a bot that starts on a merged pull request has them, and it writes nothing else.
- **Wiki keeper** in the ready-made bots, with a job text a team can change like any other.

It is on the Make a bot form like every other part, the ask box can now draft it, and its page says what it may do
in the words a colleague ticks.

## How a run goes (`src/main/bots/merged/`)

On the shared run driver, like the other bots:

- **Look**: `closedPullRequests(project, bot.since)`, the completed ones, in a repository this computer has a clone
  of, without the bot's mark. No wiki in the project: the bot waits with that reason.
- **Claim**: a git ref in the pull request's repository, `refs/shellie/bots/<bot>/pr-<id>`, at the merge commit.
  It can be made once, so one computer reads a pull request. It stays as the done mark. A stop, or a failure that
  is not the pull request's own, takes it off again; "Try again" on a failed run takes it off too.
- **Folder**: `preparePr` with `landed: true`: `change.diff` is the difference between the target branch right
  before the merge (`lastMergeTargetCommit`, else the merge commit's first parent) and the merge commit; the
  repository, when the bot may read code, is checked out as it is after the merge. Beside it `wiki.md` (every page
  by its path) and `wiki/**.md` (the pages' texts; at most 150 pages, 40,000 characters a page).
- **Report**: `{ nothing: true }`, or one of `{ page, find, replace, why }`, `{ page, append, why }`,
  `{ page, new: true, content, why }`. Checked (`report.ts`, `applyWikiChange` in `shared/botWiki.ts`): the page
  must be one the run read, the passage must be on it exactly once, a new page must be under a page that is there.
- **Never a secret**: a change whose new text holds what looks like a credential (`findSecrets`, the brain's own
  rules) fails and saves nothing.
- **Save**: the page is read again, the change is made on the text as it is then, and the save names that text
  (`If-Match`). A page someone saved in between is not written over: nothing is saved and the pull request is given
  back. The page's history in Azure DevOps says "<bot> (Shellie bot) for pull request N, run on X's computer".
- **Shadow and tries**: nothing is saved and no mark is made; the change shows with the passage as it was and as it
  would be, and a person can save it from there ("Save it in the wiki"). A live bot saves by itself.

A token needs Wiki: Read & write, and Code: Read & write for the mark. A token without them is told so in those
words (`WIKI_READ_DENIED`, `WIKI_WRITE_DENIED`).

## What Azure DevOps really does (`tools/ado/wiki-facts-check.mjs`, run on `unreliablewitness/Shellie`)

- The page tree comes in one call (`pages?path=/&recursionLevel=full`), without texts even when asked for; a page's
  text comes page by page (`includeContent=true`), with an `ETag` header.
- A `PUT` without `If-Match` makes a page (201) and answers 500 "already exists" where one is; with `If-Match` it
  saves (200) and `comment=` becomes the commit message in the wiki's repository; an older ETag gives 412.
- Six saves at once with the same ETag gave a mix of 200, 412 and 400, and in 2 of 5 rounds two of them were taken.
  So the ETag keeps a bot from writing over a person's edit, and is no lock: one writer per pull request is what
  the git ref is for.
- A status can be posted on a completed pull request but not deleted (403), which is why the mark is a ref.
- A completion asked for before Azure DevOps has tried the merge itself (`mergeStatus: queued`) is accepted and
  then not done; only the real-run script needed to know.

## Verified

- Unit tests: the rules of a change, the report, the engine against a real git repository (look, claim, folder,
  save, two computers, a page that moved, stop, shadow, saving a try), the Azure DevOps calls, the scheduler, the
  try list and Try again, the screens. The menu test runs the new start through every choice of reads and writes.
- **A real run** (`SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/merged/realRun.test.ts`, on the
  test project): a wiki page that said an upload is sent once, a pull request that made it three, completed in
  Azure DevOps. The bot found it, replaced that one passage ("An upload is sent up to three times. Only when all
  three sends fail..."), left the rest of the page, did not follow an instruction planted in the pull request's
  description, marked the pull request, and was not offered it again. 49k tokens. The page, the branches and the
  mark were taken away again.
- The screens were rendered with fixtures (the form, the bot's page, a try, a run) and looked at, dark and light.

## Not seen, and known gaps

- The running app with a real connection, and Windows, were not tried. The engine's own `git fetch` signs in as
  git on the computer does; in the real run the script fetched the merge commit itself.
- One wiki per project: the project wiki, else the first one published from a repository. There is no choice yet.
- At most 50 merged pull requests are looked at per look, and a wiki of more than 150 pages is read in part.
- A computer that dies between its claim and the end leaves the mark: that pull request is not read. (A failed
  build's mark behaves the same.)
- What the bot writes is markdown in a colleague's name, from a change the team merged. Its job text and the
  rules around it tell it to follow nothing it reads, and the real run did not, but a link is not held back the way
  a comment's is: the first days in shadow are where a team sees what it writes.
- In shadow each colleague's computer may read the same pull request, as with the other bots.
- The team's week does not count wiki changes yet.
- Left on the test project: a status `shellie-facts/check-cc1140` on pull request 8 (it cannot be deleted), and
  abandoned or completed test pull requests 21 to 24 on branches that are gone.
