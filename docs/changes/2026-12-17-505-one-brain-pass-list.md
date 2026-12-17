# Background brain passes share one scheduler list

Issue #505, branch `agent/issues/505-each-automatic-brain-pass-is-copied-into`. A clean-up: nothing changes for the person using Shellie.

## What changed

Every automatic brain pass carried its own copy of the same plumbing: a block in the scheduler with its own in-flight Set, two scheduler deps (`xPass`, `xPassRunning`), and a local `anyPending` in its hooks.

- `src/main/brain/scheduler.ts`: the scheduler takes `passes: BrainPass[]` (`{ name, due?, run, running }`) and runs them in one loop with one in-flight Set keyed `${name}:${id}`. The launch check still starts no pass. A failure is still logged as `[brain] <name> pass failed` and asked again on the next check. `brainPasses()` builds the list of picture, book, reads, tidy and ontology passes, each with its `due`: the same conditions as before, including "nothing runs for the brain" for tidy and ontology. Refresh, digest and the Azure read stay as they were: they back off on their own results.
- `src/main/brain/bookPass.ts`: `anyPending(runner, id)`, `kindPending(runner, id, kind)` and `ENDED` sit next to `PENDING`. `tidyHooks.ts`, `readsHooks.ts` and `ontology/pass.ts` use them instead of their local copies.
- `src/main.ts` passes `brainPasses({ ... })` instead of ten deps.

## How to add a pass

Add one entry to `brainPasses` with a `name`, a `due(b)` and the hooks' `run` and `running`, then pass the hooks from `main.ts`.

## Departures from the spec

- The spec was written while the system map pass existed. It was removed in #507, and ontology and Azure passes were added since. Ontology joins the list. Azure stays its own block, because, like refresh, it backs off on its result (`ok: false`).
- `brain:map` no longer exists, so `brain:tidy` is the only "Run now" handler of this shape. It stays as it was, and there is no `enqueueOnce` helper with one caller. Its own tests cover it unchanged.
- The pictures and book `passRunning` filters (`background`, `isBookJob`) stay as they are.

## Tests

`scheduler.test.ts` runs its cases on the `passes` dep with the same assertions, plus one case for the loop itself: a pass with no `due`, two passes in flight on one brain, a failure logged by name and asked again. `bookPass.test.ts` tests `anyPending` and `kindPending`. Hooks tests pass unchanged.

## Not verified

The app was not run. Behaviour is covered by the unit tests only. Not run on Windows (no platform code is touched).
