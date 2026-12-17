# Item keys by provider

Step 1 of the GitHub projects groundwork (`docs/superpowers/specs/2026-12-16-github-projects-design.md`, "Work item identity"). Where a connection and an id were the key, the key is now `itemKey(provider, project, id)` (`src/shared/itemKey.ts`). An Azure DevOps work item id is unique in an organization, a GitHub issue number only in its repository, so for GitHub the place (the repository) is part of the key. No GitHub code exists yet; only the provider is passed along.

## What changed

- `baselineKey(connectionId, key)` keeps its shape; callers pass the `itemKey` as `key`: `time:task`, `time:sprint`, `homeStats`, `workItemTasks` and `recordBaseline` in `handlers.ts`.
- `TimeDeps` gains `providerOf(connectionId)`. `homeStats` takes an optional `providerOf` (Azure DevOps when absent). `workItemTasks` reads `provider` from the connection it already gets.
- `time:sprint` returns its result keyed by `itemKey(provider, task.workItem.project, task.workItem.id)`. The Sprint page reads it the same way (`sprintTime` takes the provider).
- `taskForItem` (Home, Project band) and the Sprint page's `taskFor` take the item (`{ id, project }`) and the connection's provider and match with `sameItem`. `upNext` takes an optional `providerOf`.

## Nothing changes for Azure DevOps

- `itemKey` is the id for Azure DevOps, so stored baseline keys stay `${connectionId}:${id}` and `time:sprint` keys stay the id. No migration.
- Matching ignores the project for Azure DevOps, as before.

## Verified

- New tests: baseline key as stored, two GitHub issues with one number apart in `time:sprint`, and `taskForItem` not matching another repository.
- `npm run typecheck`, `npm run lint` (no new warnings) and the focused tests of `src/main/time`, `src/main/home`, `src/main/ledger`, `src/renderer` and `src/shared`.

## Known gaps

- `sprintTime` still keys its result cells and parent links by the bare item id, which is fine for Azure DevOps. A GitHub sprint with two issues of one number in two repositories needs those keyed too, when GitHub sprints exist.
