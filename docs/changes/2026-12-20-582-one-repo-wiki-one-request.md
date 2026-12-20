# The Wiki keeper asks GitHub about one repository's wiki once

Issue #582, branch `agent/issues/582-finding-one-github-repo-s-wiki-calls-the`. Found by the nightly simplify review. No change users can see, apart from fewer GitHub requests.

## What changed

On GitHub, `wikiOf(place, repo)` found one repository's wiki by calling `wikis(place)`, which asks `GET /repos/{owner}/{repo}` for every repository in the project, and then kept the one it wanted. `find()` did that before every run, and a look did it once for the pull requests it read.

`WikiPart` has an optional `wiki(place, wikiId)`: one wiki as `wikis` has it, or null. The GitHub part implements it with one `GET /repos/{owner}/{repo}`; the per-repository check (`has_wiki`, archived, push permission, and which errors fail and which make the wiki unusable) moved into one function that `wikis()` and `wiki()` share, so both give the same answer. `wikiOf` uses `wiki()` whenever it has a repository and the tracker has the method; otherwise it lists and filters as before. Azure DevOps has no `wiki()` and is unchanged.

The two `wikiPages` reads in a run (the check in `find()` and the one in `prepare`) are left as they are: the second reuses the fetch made seconds before (`FRESH_MS`).

## Tests

`wiki.test.ts`: for repositories with a usable wiki, no wiki, an archived one, one without push, one GitHub fails on and one that is gone, `wiki()` makes exactly one request and gives the same entry as `wikis()`; a refused sign-in throws. `github.test.ts` (the Wiki keeper on GitHub): a look and a run on one repository's pull request ask GitHub only about that repository.

## Not verified

Not run in the app against GitHub, and not run on Windows. No telemetry changes.
