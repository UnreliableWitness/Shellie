# The Ontology map and status hooks use useLiveQuery

Issue #528, branch `agent/issues/528-three-new-brain-hooks-copy-uselivequery`. Found by the nightly simplify review.

## What changed

`useOntologyMap` and `useOntologyStatus` each kept their own ask counter, brainId guard, `enabled` flag and `useBrainChanged` reload: about 50 lines that were the same. They now use a new `useBrainQuery(load, brainId)` in `src/renderer/hooks/useBrains.ts`. It is `useLiveQuery` with a `brain:changed` subscription for that brain, throttled with the same 200 ms as `useBrainChanged`. A null `load` asks nothing. `BrainLog` uses it too. The hooks keep their names and return shapes, so `BrainScreen` does not change.

The issue also named `useSystemMap`. That hook was already removed with the System screen (#532).

Behaviour differences:

- `useOntologyStatus` keeps its last status when an ask fails. Before, a failed ask set the status to null.
- Refetches after `brain:changed` are throttled (once, at the end of a 200 ms window), not debounced (200 ms after the last event). For a burst this is the same single refetch.
- `useOntologyMap` still keeps the last map while the tab is hidden. The Ontology view stays mounted while hidden, so a null map would show Loading and remount its editor each time the tab comes back. That is why it keeps the map; the issue had said this was not needed.

## Tests

`useBrains.test.tsx` covers `useBrainQuery`: it reads on mount and once for a burst on its brain, not for another brain, and nothing while disabled. These tests were red before the hook existed. `BrainOntology.test.tsx` covers `useOntologyMap`: a failed ask keeps the map with `failed`, nothing is asked while disabled, and the map is kept while hidden. It also covers `useOntologyStatus`: it asks on mount and on its brain's change, and nothing while disabled. These tests passed against the old hooks too, so they pin the behaviour.

## Not verified

Not run in the app, and not run on Windows.
