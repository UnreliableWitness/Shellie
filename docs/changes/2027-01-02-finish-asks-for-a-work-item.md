# Finish asks once for a work item

Part 4 of `docs/superpowers/specs/2027-01-02-start-anything-design.md`, after `docs/changes/2027-01-02-give-a-task-a-work-item.md`.

## What changed

- Finish of a task without a work item has a section **Work item**: pick one, make one, or none. Nothing is chosen at first, and the
  button waits. It is not asked for a task of no project, from a dream or of the Implementer. Discard does not ask.
- The item is given before the rest of Finish, so the pull request has its title and link. When the tracker refuses, nothing is
  removed.

## How it works

- `useFinishItem` in `src/renderer/components/FinishItem.tsx` calls `tasks:setWorkItem` or `tasks:makeWorkItem` and then lets the page
  call `tasks:finish`. Main's Finish did not change. Once the task has the item the section is gone, so Retry never gives or makes a
  second one.
- `src/renderer/components/GiveItem.tsx` holds what the section shares with the page "Give it a work item".
- "Work items on start" applies to the item as at any other moment: an open one goes to in progress and to the person.

- The draft starts when **Make one** has been chosen for a moment, so the arrow keys can pass it. Finish and Discard stop it and wait
  for its agent, which stands in the folder that they remove.
- What was chosen and typed is kept in the window's store (`newItems`) until the task has an item, so a look at a terminal or Escape
  loses nothing. The type, the repository and the project's own fields are chosen again.

## Verified

Unit tests. In the dev app on macOS at 960 × 600 and 1280 × 800 a task with a commit was finished with a closed item of the Azure DevOps
test project: the task is done, has the item, and its cost went along.

## Known gaps

- What is changed on the page while the item is being given, a few seconds, is not used by that Finish.
- Not run on Windows. A Finish that also makes a pull request was only tested with a stand-in.
- The description of the pull request is drafted when the page opens, before the item is chosen. Press **Write again** to use it.
