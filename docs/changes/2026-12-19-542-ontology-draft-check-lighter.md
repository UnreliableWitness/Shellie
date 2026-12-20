# Ontology draft check no longer runs git or rereads the brain on every pause

Issue #542, branch `agent/issues/542-ontology-draft-check-rereads-the-whole-b`. Found by the nightly review of #533 and #534.

## What changed

Wrong: while someone typed in the Ontology tab, every 400 ms pause sent `brain:ontology:check`. Each check ran two git processes (Take back and pages added after the accept; one `rev-parse` each since #527). It read every page twice, loaded the saved ontology and validated the brain three times. Most of that work was about the saved ontology, which does not change while typing.

Fix:

- `ontologyMapFrom` (`src/main/brain/ontology/map.ts`) builds the map from pages already read and a validation already made. `ontologyMapOf` keeps its signature and calls it.
- `checkDraft` (`src/main/brain/ontology/edit.ts`) reads the pages once and validates the draft once, and uses that one result both for the pages that would stop fitting and for the map. It takes an optional `known` object holding the pages that do not fit the saved ontology. When that set is missing, `checkDraft` works it out once and stores it there.
- The `brain:ontology:check` handler keeps a per-brain base: Take back, the pages added after the accept, and the saved ontology's unfit pages. Each `brain:ontology:map` read replaces it. The tab reads the map again whenever the brain changes, so the base follows the saved map the tab shows. A check before any map read computes the base once, with git. The proposal, the record and this machine's back-fill state are still read fresh; they are cheap file reads.

People see the same problems, draft map and "stop fitting" count.

## Tests

- `ontology/edit.test.ts`: with the work counted, a check reads the pages once and validates twice (draft and saved) when nothing is known. With the unfit set kept, it validates once, and the answer is the same. Seen red.
- `brainHandlers.test.ts`: after a map read, two checks run no git and answer exactly like a check from fresh handlers that read everything. Seen red.

## Not verified

Not run in the app or on Windows. If the brain changes and a check runs in the moment before the tab's map reload (debounced 200 ms), that check can use the base from before the change. The next pause corrects it. No telemetry events changed.
