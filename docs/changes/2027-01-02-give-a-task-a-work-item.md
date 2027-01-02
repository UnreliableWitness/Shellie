# A task that is there can get a work item

Parts 3 and 5 of `docs/superpowers/specs/2027-01-02-start-anything-design.md`. The owner, 2027-01-02: "Can we work on starting a task
when it isnt on a sprint yet? Maybe its not even on the backlog?" They chose to link the work item later and to move the earlier cost along.

## What changed

- **Give it a work item…** stands in the task list where the item's link stands otherwise, in the task menu, in "Go to or run" and on
  a finished task's page. With an item it is **Change work item…**. On GitHub every text says issue. A task of the Implementer and a
  task of no project do not have it.
- **Pick one** is New task's list, where a closed item can be picked by its number too. Shellie never reopens it.
- **Make one** is the form of the Security auditor's "Make work item…". An agent drafts title and text from the sessions, the notes and
  the commits. What the person typed is never written over. The item is assigned to the person in the call that makes it.
- The task's hours and cost move along to the item, also those of earlier months. The page says so, with the amount.
- The item can be taken off again.

## How it works

- `Task.itemPlace` is written when a person changes the item. `movedTo` in `src/main/ledger/attribute.ts` puts records of the task
  there. It is the only case in which a frozen record changes its item: see `docs/changes/2026-10-23-cost-ledger.md` for the rule.
  A changed record goes to the cost server again.
- `src/main/tasks/taskItem.ts` does the change. An item that cannot be read is not linked. "Work items on start" applies, not to a
  finished task and not to a closed item. `.shellie/task.md` gets the item's section; the notes stay.
- `src/main/trackers/makeItem.ts`, `useItemForm` and `ItemFormFields` are shared with the auditor.
- The draft's run carries the task's id, so its cost is the task's. No agent runs when there is nothing to draft from. The draft stops
  when the page is left.
- An item that was made but could not be given is remembered until the task has an item or Shellie stops: a second press gives that
  one. With another title or text it says so instead.
- Starting, or trying a setup again, leaves a closed item as it is. Before, one without a person was assigned.

## Verified

Unit tests, and the dev app on macOS at 960 × 600 and 1280 × 800 on both test projects: an item made from a task's real commit, seen
assigned and in progress in the tracker, closed, taken off and picked again by its number. The €0.015 of a real draft moved from no
item to that item in the ledger. The items made are closed.

## Known gaps

- Not run on Windows, nor against a real cost server.
- An export made before the change differs from the same one made after it.
- After a project is renamed, hours follow the new name and moved cost keeps the name of the moment of the change.
- A draft by OpenCode for a finished task whose folder is gone is not counted for the task.
- Finish does not ask for an item yet; that is the next step of the design.
