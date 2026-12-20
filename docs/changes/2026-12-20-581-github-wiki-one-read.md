# A GitHub wiki run reads its pages with one git call

Issue #581, branch `agent/issues/581-github-wiki-run-reads-each-page-with-its`. Found by the nightly simplify review. A Wiki keeper run on a GitHub project lays down its pages faster, and they all come from one state of the wiki; the pages are the same.

## What changed

`wikiPage` in `src/main/trackers/github/wiki.ts` read each page with its own `git cat-file blob`. Calls on one clone wait for each other, so a run of up to 150 pages started up to 150 git processes one after another, and placeWiki's batches of 6 did not help. A run that took longer than the 10 s a fetch counts as fresh fetched again partway, and could lay down pages from two fetches.

Now the fetched snapshot (`Fetched`) also holds `texts`, the page texts by blob. The first `wikiPage` after a fetch reads every page's text with one `git cat-file --batch` and keeps them there; the rest of the run reads from memory, from the same fetch. Texts are decoded as UTF-8 the way `cat-file blob` was before. A blob is its text, so the texts are right until the next fetch replaces the snapshot. A blob the clone does not have makes the read fail, and the clone is made again, as before.

Not changed: the `WikiPart` interface, placeWiki's batching, Azure DevOps (it still reads page by page), `FRESH_MS` and when a fetch's time is taken, `fresh` reads (they still fetch first, and then read the whole fetch once) and the save path. No telemetry event changed.

## Tests

`wiki.test.ts`: a run over a wiki of 13 pages, one of them non-ASCII and one with CRLF, starts one `cat-file` and gives each page's text and blob; once 10 s have passed a read fetches and reads again. A page whose blob was removed from the clone after a fetch is still read, by making the clone again. The first test failed on the old code (13 `cat-file` calls).

## Not verified

Not run in the app, and not run on Windows (CI only).
