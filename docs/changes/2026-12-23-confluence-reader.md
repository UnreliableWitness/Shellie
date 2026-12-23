# A reader for Confluence (2026-12-23)

Step 2 of Confluence as a brain's wiki (design: `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`, plan: `docs/superpowers/plans/2026-12-23-confluence-2-reader.md`). **Nothing in the app uses it yet**: choosing Confluence, its screens and shared brains are step 3.

## How it works

All in `src/main/brain/confluence/`:

- `SiteStore.ts` keeps this computer's sign-ins, one per site, with the token encrypted. Only `https://<site>.atlassian.net` is accepted.
- `ConfluenceClient.ts` asks Confluence. `connectSite` tries the site, then Atlassian's gateway (the only way in for a token with scopes). Busy answers (429, 502, 503, 504) are tried again. Downloads redirect to another host, which does not get the sign-in.
- `convert.ts` turns storage format into Markdown. Tables, code and link addresses are set aside and put back after `htmlToMarkdown`.
- `read.ts` returns a `WikiRead` for `writeWikiCopy`. A page with a view restriction, or under one, is left out and counted (`leftOut`). When more than 10 pages and more than a fifth of the copy cannot be found, it throws `PagesLostError` and the caller has to ask.

Every refresh reads all pages again; only pictures are cached, in `.mirror/confluence`. Links name pages by title, and Confluence rewrites them after a rename without raising the linking page's version, so a cache by version would keep dead links.

A listing that leaves out a page Confluence still has fails the refresh.

**Also fixed in `wikiCopy.ts`, for Azure DevOps wikis too:** renaming a page only in capitals deleted its copy, and everything under it, on a disk that ignores capitals (Windows, macOS) until the next refresh. The old files are now taken away and committed first, because git refuses both spellings in one commit there. The copy's own git calls also allow paths over 260 characters on Windows.

## Verified

- On a real site (Confluence Cloud, test space of `tools/confluence/seed-test-space.mjs`, 12 pages): 10 copied, 2 left out, every relative link leads to a file, the picture is the same file, and a second refresh changes nothing.
- The Azure DevOps mirror's tests pass without edits.

## Known gaps

- Not tried: a token with scopes, so the design's list of scopes is unproven; a page the signed-in person cannot see (needs a second account); a real 429; a space with thousands of pages (one restriction check per page, 8 at a time).
- A page under something Atlassian has no restriction check for (an embedded link in the page tree) is left out and counted.
- An attachment of another page is linked to that page, not copied.
- With one page chosen, pages whose parents cannot be seen are left out but not counted: they may be anywhere in the space.

- Inline code that holds a backtick, inside a table cell, comes out broken.
- Long paths are only allowed in the copy's own git calls. Other git calls in a brain (its status, a sync, a colleague's clone) do not have it yet; not tried on Windows.

## For step 3

- The brain's lock should be taken for `writeWikiCopy` only: `readConfluence` changes nothing but the picture cache. Two refreshes of one brain at once must still be prevented.
- `RefreshResult.leftOut` is there for the "left out" figure; `PagesLostError.lost` for the question, answered by calling again with `acceptLost`.
