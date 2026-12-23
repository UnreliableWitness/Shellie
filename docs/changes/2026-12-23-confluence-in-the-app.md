# Confluence as a brain's wiki, in the app

Step 3 of 3 of `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`; plan `docs/superpowers/plans/2026-12-23-confluence-3-choice-and-screens.md`. After this a brain can follow a Confluence Cloud space, or one page and what is under it, the way it follows an Azure DevOps wiki.

## How it works

- **The choice.** `Brain.confluence` stands beside `Brain.wiki`; at most one is set. On a shared brain it travels in its own file, `brain/confluence.json`, so an older Shellie keeps working and shows "no wiki". `followsWiki` and `wikiLabel` (`src/shared/brainWiki.ts`) answer for both kinds.
- **Connecting.** Brain › Sources › Wiki, or New brain in Settings: site address, email, API token. The token is encrypted on the computer (`confluence-sites.json`) and never goes back to the screens. GitHub projects can follow Confluence too.
- **Refreshing.** Once a day and by hand, not when a task starts. Reading happens without the brain's lock; only writing takes it.
- **Shared brains.** Only the keeper's computer chooses and refreshes Confluence; main refuses others. A new keeper is asked to connect the site.
- **What the row says.** Pages left out (view-restricted ones and what is under them), a sign-in that no longer works, and, when many pages vanish at once, whether they may go.
- **Is the sign-in good?** Atlassian does not refuse a wrong or expired token: it answers as to an anonymous visitor, 404 or, on a site open to all, only what everyone may see. Taken at face value, pages would look deleted. So every connect, list and refresh first asks who is signed in (`ConfluenceClient.check`).
- A sign-in given after a failed refresh takes back what that refresh asked, on every brain of the site.
- Links to `*.atlassian.net` and `id.atlassian.com` may now open in the browser.
- The Read tree calls the copy "Copied wiki" (was "DevOps wiki").

## Seen for real

In the dev app on the test site: a wrong token refused; the whole space followed (10 pages, 2 left out); a refresh without changes makes no commit; a second brain that starts at one page (4 pages); a stored token made wrong, the row's question, and the repair; signing out and in. A brain shared through a local git repository with a second copy of the app: the member sees the row, and choosing and refreshing are refused; after a hand-over the new keeper is asked to connect, connects, and the wiki refreshes. v1.228.0 opens the same data, with no wiki shown; back in this version a shared brain has its choice again after a sync.

## Not seen

- Windows; a token with scopes; a second Atlassian account; a real 429; a space with thousands of pages; the question about many lost pages (tests only).
- A brain that is not shared may lose its choice when an older Shellie writes the list of brains; it has to be chosen again.

## Left

- Inline code that holds a backtick, inside a table cell, comes out broken.
- `brain/confluence.json` is not on the list of files agents may not write, as `brain/shared.json` is not: that needs a new skills version.
- The app offers no way to follow another wiki once one is chosen, as before.
- A brain deleted while its wiki is read, when that read then fails, can leave a folder with only `.mirror` in it.
- "Remove N pages" pressed while a refresh is already reading has to be pressed again.
- A brain that is busy is only noticed after the space is read.
- A chosen space or page beyond the first 50 of a list is not shown as chosen.
- Until the keeper's computer is connected, the run log gets a failed refresh every hour.
