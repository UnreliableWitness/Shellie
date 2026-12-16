# Changes: the Viewed marks and the review row on Finish are removed

2026-12-16. Asked by the owner: nobody used them.

## What is gone

- **Changes tab.** The Viewed checkbox on every file, the "Changed since viewed" tag, the viewed counter and its bar
  in the head, the `v` key, the viewed count on a repo's header and in the Repos menu, and a repo's group folding by
  itself once every file was viewed. A folder row shows how many files it holds (it showed viewed/total).
- **Finish.** The row "N files not viewed · N comments unresolved" with its Review changes button, and the row that
  said the review notes could not be read. Finish no longer asks main for anything about the review.

Comments, sending them to an agent, discarding a file, the repo filter and folding a repo by hand are as they were.

## How

- `ReviewState` has no `viewed` any more; `review:setViewed` and `review:summary`, `ReviewService.setViewed` and
  `summary`, and the type `ReviewSummary` are removed. A task's stored review file that still holds `viewed` is read
  as before: the field is dropped at the next write.
- `viewedKey` is now `reviewFileKey` (it still keys the open comments per file).
- `isFolded(repo, fold)` only knows a fold made by hand.
- Event `review.fileViewed` is no longer sent; `review.repoCollapsed` only with `how: manual`.

## Verified

- `npm test`, `npm run typecheck`, `npm run lint`.
- Not seen in the running app: the file row lost its last grid column, checked in the styles and by the component
  tests only.

## Known gaps

- Unresolved comments are no longer named at Finish. They are still counted in the Changes tab's head.
