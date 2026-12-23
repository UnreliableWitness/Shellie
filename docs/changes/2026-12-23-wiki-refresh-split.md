# The wiki refresh in two parts (2026-12-23)

Step 1 of Confluence as a brain's wiki (design: `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`, plan: `docs/superpowers/plans/2026-12-23-confluence-1-split-refresh.md`). Nothing changes for users, and nothing about Confluence is in the app yet.

## How it works

- `src/main/brain/mirror.ts` knows Azure DevOps: it brings the wiki's git repository up to date in `.mirror`, reads the chosen pages, points their picture links at the copy, and returns a `WikiRead`.
- `src/main/brain/wikiCopy.ts` knows the brain: `writeWikiCopy` takes a `WikiRead` from any reader, writes and removes pages in `sources/wiki/`, copies pictures, warns about credentials and missing pictures, and commits.
- `refreshMirror` is the first followed by the second, with the same signature and the same answers.

A reader must give the whole chosen part of the wiki, or throw: a page it leaves out is removed from the copy.

## Verified

- The existing mirror tests pass without edits. Five were added against the old code first: a credential warning, missing pictures, the order of warnings, a failed read that leaves the copy alone, and a picture replaced under the same name.
- The old and the new version each refreshed a scratch brain twice from the Azure DevOps test project's wiki: same results, same files, nothing to do the second time.

## Known gaps

- That wiki has 5 pages and no pictures; pictures are covered by the tests only.
- The brain's lock is still held while the wiki is read. Reading outside it comes with Confluence, where reading can take minutes.

## To settle before the Confluence reader

From the final review:

- `picture` is called after pages are written and before the commit, so it must answer from files already fetched and not throw. The reader downloads first and gives its own warning for what failed.
- A reader needs the final file names, to spot two titles that end up the same and to link pages to each other: export `safeSegment`. Today two such pages overwrite each other silently, as before the split.
- `WikiPage` needs a title of its own once a file name can carry a page id, and `WikiRead` a count of pages left out.
