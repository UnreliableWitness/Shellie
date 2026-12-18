# Ontology status no longer reads the whole brain history on every brain change

Issue #527, branch `agent/issues/527-ontology-status-scans-the-brain-s-full-g`. Found by the nightly review; the same kind of cost as #403.

## What changed

Wrong: for a brain that follows the ontology, every brain change made `brain:ontology:status` and `brain:ontology:map` each run an unbounded `git log --grep` over the brain's whole history to decide whether Take back is offered, and the map ran another `git log --since` for the pages added after the accept. A capture writes many files, so this ran many times.

Fix: both reads are kept per brain folder by the HEAD they were read at, the same pattern as `brainActivity` (`src/main/brain/activity.ts`).

- `acceptToTakeBack` (`src/main/brain/takeBack.ts`), behind `canTakeBackOntology` and Take back itself, keeps the accept it found (or none) with the HEAD. An unchanged HEAD costs one `git rev-parse HEAD`.
- `pagesAddedSince` (`src/main/brain/ontology/hooks.ts`) keeps its result by HEAD and the accept time (in whole seconds, which is all the read uses), and hands out a copy so a caller cannot change the kept set.
- With no HEAD (an empty repo, a missing folder) nothing is kept.

Both results depend only on the commits reachable from HEAD, so the same HEAD gives the same answer. What people see does not change: the same marks, Take back and back-fill state.

Not done: the optional renderer step (skip the separate status reload while the Ontology map is open). With the caches, that second read is one `rev-parse` per read, so it was left out to keep the change small.

## Tests

- `takeBack.test.ts`: `canTakeBackOntology` twice at the same HEAD reads the log once; after a new commit it reads it again and gives the new answer. Seen red.
- `ontology/hooks.test.ts`: `pagesAddedSince` at the same HEAD and time reads the log once; a different time or a new commit reads it again; changing the returned set does not change the next answer. Seen red.

## Not verified

Not run in the app or on Windows. No telemetry events changed.
