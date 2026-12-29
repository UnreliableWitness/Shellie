# Every first-run screen counts its steps the same way

Issue #745, branch `agent/issues/745-first-run-step-state-is-assembled-by-han`.

Each first-run screen built the input of `stepsFrom` itself from the store, and its 'go on' handler built it again from
`useStore.getState()`. Only Get started, Your first task, the Home band and the join's 'go on' passed whether a joined
project's repository is being fetched. So for such a project the repository step was done on Get started and Home, but
to-do in the step strip of Connect, This computer, Coding agents, Add repository and New brain, and their Continue went to
Add repository. Now every screen counts a repository being fetched as added, the way Get started does; nothing else a
person sees changes.

## How it works

- `useOnboardingSteps(only?)` in `src/renderer/hooks/useOnboardingSteps.ts` reads settings, connections, repositories and
  tasks from the store, the active brains and `useFetching(only)`, and returns `{ steps, fetching }`. It sits in its own
  file because `useFetching` imports `anyFetching` from `onboardingState.ts`.
- `stepsNow(over)` beside it is for handlers: the store's state and the window's active brains (`activeBrainsNow` in
  `useBrains.ts`), then the overrides (`brains: made`, `repos: [added]`, `fetching`).
- Replaced: the hook sites in Connect, Get started, Coding agents, This computer, Add repository, New brain, Your first
  task and the Home band; the handler sites in Connect, Coding agents, This computer, Add repository, New brain and
  `useAfterJoin`. `stepsFrom` and `onboardingSteps` are unchanged.

## Verified

New `src/renderer/hooks/useOnboardingSteps.test.tsx`: a repository under way counts as done; `stepsNow` takes `fetching`
and a brain just made. `npm test`, `npm run typecheck`, `npm run lint`.

## Known gaps

- `stepsNow` cannot read the fetching state (it lives in React state in `useFetching`): handlers pass the hook's
  `fetching`. `useAfterJoin` still asks `project:fetchStates` itself, for the project just joined.
- The screens that did not ask before now ask `project:fetchStates` once per connection while there is no repository.
- Not run in the app, and not on Windows.
