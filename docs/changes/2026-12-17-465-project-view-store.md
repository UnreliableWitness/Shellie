# Dreams and bots share one per-project view store

Issue #465, branch `agent/issues/465-usebots-copies-the-whole-per-project-vie`.

`useBots.ts` was a near copy of `useDreams.ts`: the same per-project entries, load ordering (gen/asked/shown), debounced refetch on change events, cleanup with the last consumer and `useSyncExternalStore` wrapper. A fix to the race handling or the cleanup had to be made twice.

Both now use `createProjectViewStore` in `src/renderer/hooks/createProjectViewStore.ts`. It takes the `get` channel, the change events that refetch every shown project (bots: `bot:changed` and `brain:changed`; dreams: `dream:changed`), and an optional extra listener installed with the first consumer and removed with the last (bots: `bot:progress`, which patches the running step). It returns a hook taking the project to show (null: nothing), so each feature keeps its own project choice (bots still ask nothing for a project without bots). `useDreams`, `useDreamsState`, `useBots` and `useBotsState` keep their names and signatures; behaviour is unchanged.

A new per-project feature should use the factory instead of copying a hook.

Tested with a new factory test (one get for consumers mounting together, one refetch per burst, an older answer ignored, listeners installed once and removed with the last consumer, patches) and the existing dreams and bot screen tests.

Not verified: the running app (no visible change expected).
