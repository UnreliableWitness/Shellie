# Bots: a claim never came off an item that had other tags (2026-12-05)

Found by the first real Triage run that got as far as posting (on Claude Code, see the engine-choice change): the comment and the tags `triaged; size-m; risk-medium` were on the item, and so were `triaging; triaging-e399a9`.

## Why

`AdoClient.updateWorkItemTags` wrote the tags with the json-patch operation `add`. On the real Azure DevOps, `add` on `System.Tags` only ever adds to the tags that are there. Checked on `unreliablewitness/Shellie`:

- `add "keep; triaged"` over `keep; triaging; triaging-aaaaaa` answered 200 and left `keep; triaged; triaging; triaging-aaaaaa`.
- `replace "keep; triaged"` answered 200 and left `keep; triaged`.
- `replace` on an item without any tags answered 200 and set them.
- Twelve races of two `replace` patches behind the same revision with different marks: one winner every time (losers 409 ten times, 412 twice).

So every write that had to take a tag off did not: a finished triage kept its claim, a failed or stopped run kept its claim, and `triage-failed` stayed after a later success. The first real run (#460) saw only the case of the last tag (an empty value changes nothing) and fixed that one case.

What a person would have seen: every triaged item listed as "…'s Shellie is triaging #n" on the Bots page, and after a failed run the item held for half an hour until another computer took the claim over.

## The fix

`updateWorkItemTags` always sends `replace`. The stand-in (`src/main/test-helpers/adoItems.ts`) now answers `add` on the tags the way the real service does, by adding; with that, eight engine tests failed before the fix and pass after.

`tools/ado/bot-claim-check.mjs` has the new fact as F6.

## Known gaps

- Items triaged by v1.163.0, if any, keep their stale `triaging` tags; nobody could switch bots on in that version (the screens came after it), so none are expected.
- The lesson of #460 again: the stand-in answered the way the code hoped. It was written from the facts checked, and "does a tag come off" had been checked only for the last tag.
