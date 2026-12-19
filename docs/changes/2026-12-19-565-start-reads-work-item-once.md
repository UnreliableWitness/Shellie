# Start reads the work item and its states once

Issue #565, branch `agent/issues/565-start-reads-the-work-item-and-its-states`. Found by the nightly simplify review. Start is faster with a slow tracker; what users see is the same.

## What changed

Since #546, every new task's Start read the work item (`items.forStart`) and its type's states (`items.typeStates`) twice: once in `buildPlan` for the label of the work item step, then again in the update step to make the same plan. The label read was awaited after the item-details read, so a slow tracker added up to 3 s to Start on top of it.

Now, in `src/main/ipc/handlers.ts`:

- `startRead` (was `startUpdateDetail`) returns the item, its states, the label and when they were read, still within the 3 s budget; undefined on timeout, failure or nothing to do.
- `buildPlan` runs it in a `Promise.all` with `workItemDetails`, so Start waits for the slower of the two reads and not for both. A reopened task still skips it. It returns the read next to the plan.
- `runSetup` keeps the read in a local, and the update step uses it once when it is under 60 s old. A retry (`fromStep` set), a read older than that, or a label read that timed out or failed reads again as before. `planStartUpdate` always runs in the update step, with the fresh settings and the unique-name lookup.

Not changed: `planStartUpdate`, the label wording, the 3 s and 8 s budgets, the uncached `forStart` in `AdoClient`, the update itself, the `workitem.startUpdated` event and the task.md state line. The other Start slowness in #550 and #564 is left alone.

## Tests

`handlers.part3.test.ts`, under "work item on start": a Start reads `forStart` and `typeStates` once each and still moves, assigns and labels the item; the label read has started before a slow item-details read ends; a failed label read leads the update step to read again and update; a retry reads again in the update step. The existing tests there, including the hanging-states one, pass unchanged.

## Not verified

Not run in the app, and not run on Windows. The new tests were not run against the old code to watch them fail.
